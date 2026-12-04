import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import { apiRequest } from '../services/api';
import {
  CalculatedMetrics,
  MessageForwardingStep,
  NetworkEvent,
  ScenarioDefinition,
  SimulationConfig,
  SimulationState,
  TransactionRecord,
  VirtualDevice,
} from '../types/coopmesh';
import { clampBattery, computeNodeTickBatteryDrain } from '../utils/batterySimulation';
import { useAuth } from './AuthContext';

export function normalizeDeviceBattery(device: VirtualDevice): VirtualDevice {
  const raw = typeof device.battery === 'number' ? device.battery : device.batteryLevel;
  const normalized = clampBattery(raw ?? 100);
  return {
    ...device,
    battery: normalized,
    batteryLevel: normalized,
  };
}

export function normalizeSimulationState(simState: SimulationState): SimulationState {
  return {
    ...simState,
    devices: simState.devices.map(normalizeDeviceBattery),
  };
}

type LastDispatch = {
  transaction: TransactionRecord;
  steps: MessageForwardingStep[];
  duplicatePrevented: boolean;
  recovered: boolean;
};

function mergeForwardingSteps(
  existing: MessageForwardingStep[],
  incoming: MessageForwardingStep[]
): MessageForwardingStep[] {
  const byId = new Map<string, MessageForwardingStep>();

  for (const step of [...existing, ...incoming]) {
    if (step?.id) {
      byId.set(step.id, step);
    }
  }

  return [...byId.values()].sort((a, b) => {
    if (a.stepOrder !== b.stepOrder) {
      return a.stepOrder - b.stepOrder;
    }

    const timestampOrder = a.timestamp.localeCompare(b.timestamp);
    if (timestampOrder !== 0) return timestampOrder;

    return a.id.localeCompare(b.id);
  });
}

interface SimulationContextValue {
  state: SimulationState | null;
  metrics: CalculatedMetrics | null;
  events: NetworkEvent[];
  scenarios: ScenarioDefinition[];
  transactions: TransactionRecord[];
  lastDispatch: LastDispatch | null;
  lastDispatchVersion: number;
  socketConnected: boolean;
  refreshAll: () => Promise<void>;
  setLastDispatch: (d: LastDispatch | null) => void;
  updateConfig: (patch: Partial<SimulationConfig>) => Promise<void>;
  loadScenario: (scenarioId: string) => Promise<void>;
  rechargeBatteries: (deviceId?: string) => Promise<void>;
  stepActivityBatteryDrain: (burstNodeIds?: string[]) => void;
}

const SimulationContext = createContext<SimulationContextValue | null>(null);

export function SimulationProvider({ children }: { children: React.ReactNode }) {
  const { token, refreshProfile } = useAuth();
  const [state, setState] = useState<SimulationState | null>(null);
  const [metrics, setMetrics] = useState<CalculatedMetrics | null>(null);
  const [events, setEvents] = useState<NetworkEvent[]>([]);
  const [scenarios, setScenarios] = useState<ScenarioDefinition[]>([]);
  const [transactions, setTransactions] = useState<TransactionRecord[]>([]);
  const [lastDispatch, setLastDispatchState] = useState<LastDispatch | null>(null);
  const [lastDispatchVersion, setLastDispatchVersion] = useState(0);
  const [socketConnected, setSocketConnected] = useState(false);

  const lastDispatchRef = useRef<LastDispatch | null>(null);
  const pendingForwardingStepsRef = useRef<Map<string, MessageForwardingStep[]>>(new Map());

  const setLastDispatch = useCallback((dispatch: LastDispatch | null) => {
    if (!dispatch) {
      lastDispatchRef.current = null;
      pendingForwardingStepsRef.current.clear();
      setLastDispatchState(null);
      setLastDispatchVersion((version) => version + 1);
      return;
    }

    const current =
      lastDispatchRef.current?.transaction.id === dispatch.transaction.id
        ? lastDispatchRef.current.steps
        : [];

    const pending =
      pendingForwardingStepsRef.current.get(dispatch.transaction.id) ?? [];

    const mergedDispatch: LastDispatch = {
      ...dispatch,
      steps: mergeForwardingSteps(current, [
        ...dispatch.steps,
        ...pending,
      ]),
    };

    pendingForwardingStepsRef.current.delete(dispatch.transaction.id);
    lastDispatchRef.current = mergedDispatch;
    setLastDispatchState(mergedDispatch);
    setLastDispatchVersion((version) => version + 1);
  }, []);

  const refreshAll = useCallback(async () => {
    if (!token) return;
    const [simRes, metricsRes, eventsRes, scnRes, txnRes] = await Promise.all([
      apiRequest<{ state: SimulationState }>('/api/simulation/state'),
      apiRequest<{ metrics: CalculatedMetrics }>('/api/analytics/overview'),
      apiRequest<{ events: NetworkEvent[] }>('/api/network/events?limit=80'),
      apiRequest<{ scenarios: ScenarioDefinition[] }>('/api/simulation/scenarios'),
      apiRequest<{ transactions: TransactionRecord[] }>('/api/transactions'),
    ]);
    setState(normalizeSimulationState(simRes.state));
    setMetrics(metricsRes.metrics);
    setEvents(eventsRes.events);
    setScenarios(scnRes.scenarios);
    setTransactions(txnRes.transactions);
  }, [token]);

  useEffect(() => {
    if (!token) {
      setState(null);
      setMetrics(null);
      setEvents([]);
      setTransactions([]);
      lastDispatchRef.current = null;
      pendingForwardingStepsRef.current.clear();
      setLastDispatchState(null);
      setLastDispatchVersion(0);
      setSocketConnected(false);
      return;
    }

    refreshAll().catch(() => {});

    const socket: Socket = io({
      auth: { token },
      transports: ['websocket', 'polling'],
    });

    socket.on('connect', () => setSocketConnected(true));
    socket.on('disconnect', () => setSocketConnected(false));

    socket.on('topology:updated', (nextState: SimulationState) => setState(normalizeSimulationState(nextState)));
    socket.on('simulation:started', (nextState: SimulationState) => setState(normalizeSimulationState(nextState)));
    socket.on('simulation:paused', (nextState: SimulationState) => setState(normalizeSimulationState(nextState)));
    socket.on('simulation:resumed', (nextState: SimulationState) => setState(normalizeSimulationState(nextState)));
    socket.on('simulation:reset', (nextState: SimulationState) => {
      setState(normalizeSimulationState(nextState));
      refreshAll().catch(() => {});
      refreshProfile().catch(() => {});
    });
    socket.on('metrics:updated', (nextMetrics: CalculatedMetrics) => setMetrics(nextMetrics));

    socket.on('message:forwarded', (step: MessageForwardingStep) => {
      if (
        !step ||
        typeof step.id !== 'string' ||
        typeof step.transactionId !== 'string' ||
        !Number.isFinite(step.stepOrder)
      ) {
        return;
      }

      const current = lastDispatchRef.current;

      if (current?.transaction.id === step.transactionId) {
        const mergedSteps = mergeForwardingSteps(current.steps, [step]);

        if (mergedSteps.length === current.steps.length) {
          const existing = current.steps.find((item) => item.id === step.id);
          if (existing && existing.timestamp === step.timestamp &&
              existing.status === step.status) {
            return;
          }
        }

        const updatedDispatch: LastDispatch = {
          ...current,
          steps: mergedSteps,
        };

        lastDispatchRef.current = updatedDispatch;
        setLastDispatchState(updatedDispatch);
        return;
      }

      const pending = pendingForwardingStepsRef.current;
      const existingSteps = pending.get(step.transactionId) ?? [];
      pending.set(
        step.transactionId,
        mergeForwardingSteps(existingSteps, [step])
      );

      // Bound the buffer so unrelated old transactions cannot accumulate indefinitely.
      while (pending.size > 20) {
        const oldestTransactionId = pending.keys().next().value;
        if (!oldestTransactionId) break;
        pending.delete(oldestTransactionId);
      }
    });

    socket.on('network:event', (evt: NetworkEvent) => {
      setEvents((prev) => {
        if (prev.some((e) => e.id === evt.id)) return prev;
        return [evt, ...prev].slice(0, 120);
      });
    });

    const upsertTxn = (txn: TransactionRecord) => {
      setTransactions((prev) => {
        const idx = prev.findIndex((t) => t.id === txn.id);
        if (idx >= 0) {
          const copy = [...prev];
          copy[idx] = txn;
          return copy;
        }
        return [txn, ...prev];
      });
      refreshProfile().catch(() => {});
    };

    socket.on('transaction:initiated', upsertTxn);
    socket.on('transaction:updated', upsertTxn);
    socket.on('transaction:confirmed', upsertTxn);
    socket.on('transaction:pending', upsertTxn);
    socket.on('transaction:deleted', ({ transactionId }: { transactionId: string }) => {
      setTransactions((prev) => prev.filter((txn) => txn.id !== transactionId));
      setEvents((prev) => prev.filter((event) => event.transactionId !== transactionId));
      pendingForwardingStepsRef.current.delete(transactionId);
      if (lastDispatchRef.current?.transaction.id === transactionId) {
        setLastDispatch(null);
      }
    });

    return () => {
      socket.disconnect();
    };
  }, [token, refreshAll, refreshProfile, setLastDispatch]);

  const updateConfig = useCallback(async (patch: Partial<SimulationConfig>) => {
    const res = await apiRequest<{ state: SimulationState }>('/api/simulation/config', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    setState(normalizeSimulationState(res.state));
  }, []);

  const loadScenario = useCallback(
    async (scenarioId: string) => {
      const res = await apiRequest<{ state: SimulationState }>(`/api/simulation/scenarios/${scenarioId}`, {
        method: 'POST',
      });
      setState(normalizeSimulationState(res.state));
      await refreshAll();
    },
    [refreshAll]
  );

  const rechargeBatteries = useCallback(async (deviceId?: string) => {
    const res = await apiRequest<{ state: SimulationState }>('/api/simulation/recharge', {
      method: 'POST',
      body: JSON.stringify(deviceId ? { deviceId } : {}),
    });
    setState(normalizeSimulationState(res.state));
  }, []);

  const stepActivityBatteryDrain = useCallback(
    (burstNodeIds: string[] = []) => {
      const burstSet = new Set(burstNodeIds);
      setState((prev) => {
        if (!prev) return prev;
        const activeLinkCounts = new Map<string, number>();
        for (const l of prev.links) {
          if (!l.available || l.manualDisabled) continue;
          activeLinkCounts.set(l.sourceId, (activeLinkCounts.get(l.sourceId) ?? 0) + 1);
          activeLinkCounts.set(l.destinationId, (activeLinkCounts.get(l.destinationId) ?? 0) + 1);
        }

        const nextDevices = prev.devices.map((dev) => {
          if (!dev.isActive) return dev;
          const isBursting = burstSet.has(dev.id);
          const drain = computeNodeTickBatteryDrain({
            device: dev,
            activeLinksCount: activeLinkCounts.get(dev.id) ?? 0,
            congestionFactor: prev.config.congestionFactor,
            recentTxnsForNode: isBursting ? 2 : 0,
            speed: prev.config.speed,
            isBursting,
          });
          if (drain <= 0) return dev;
          const nextBattery = clampBattery(Math.max(1, dev.battery - drain));
          return {
            ...dev,
            battery: nextBattery,
            batteryLevel: nextBattery,
            status: nextBattery < 20 ? ('DEGRADED' as const) : dev.status,
          };
        });

        return {
          ...prev,
          devices: nextDevices,
        };
      });
    },
    []
  );

  return (
    <SimulationContext.Provider
      value={{
        state,
        metrics,
        events,
        scenarios,
        transactions,
        lastDispatch,
        lastDispatchVersion,
        socketConnected,
        refreshAll,
        setLastDispatch,
        updateConfig,
        loadScenario,
        rechargeBatteries,
        stepActivityBatteryDrain,
      }}
    >
      {children}
    </SimulationContext.Provider>
  );
}

export function useSimulation(): SimulationContextValue {
  const ctx = useContext(SimulationContext);
  if (!ctx) throw new Error('useSimulation must be used inside SimulationProvider');
  return ctx;
}


