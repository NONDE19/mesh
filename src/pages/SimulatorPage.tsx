import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  BatteryCharging,
  Flame,
  Gauge,
  Mountain,
  Pause,
  Play,
  Radio,
  RefreshCw,
  RotateCcw,
  Send,
  SkipForward,
  Sparkles,
} from 'lucide-react';
import { CollisionAlertPanel } from '../components/CollisionAlertPanel';
import { MessageFlowPanel } from '../components/MessageFlowPanel';
import { MeshLinkGraphPanel } from '../components/MeshLinkGraphPanel';
import { MeshThroughputChart } from '../components/MeshThroughputChart';
import { NetworkCanvas } from '../components/NetworkCanvas';
import { ScenarioDropdownMenu } from '../components/ScenarioDropdownMenu';
import { SignalTransfersPanel } from '../components/SignalTransfersPanel';
import { HeatmapScope } from '../components/TransactionHeatmapOverlay';
import { CellularIndicator, DeviceAvailabilityIndicator } from '../components/StatusText';
import { useAuth } from '../context/AuthContext';
import { useSimulation } from '../context/SimulationContext';
import { apiRequest } from '../services/api';
import {
  classifyBatteryHealth,
  computeActivityIntensity,
  computeBatteryStats,
  getNodeBattery,
} from '../utils/batterySimulation';
import {
  computeOrthogonalChannelPlan,
  detectFrequencyCollisions,
  FrequencyChannelId,
} from '../utils/collisionDetection';
import {
  DEFAULT_TERRAIN_ZONES,
  summarizeTerrainLinks,
} from '../utils/topologicalTerrain';
import {
  buildActiveSignalFlows,
  evaluateSignalTransferFrames,
  summarizeSignalTransfers,
} from '../utils/signalTransfers';
import {
  MessageForwardingStep,
  RouteCalculationResult,
  SimulationSpeed,
  TransactionRecord,
  TransactionType,
} from '../types/coopmesh';

interface AccountSummary {
  id: string;
  fullName: string;
  phoneNumber: string;
  role: string;
}

export function SimulatorPage() {
  const { user } = useAuth();
  const {
    state,
    scenarios,
    transactions,
    lastDispatch,
    lastDispatchVersion,
    setLastDispatch,
    updateConfig,
    loadScenario,
    refreshAll,
    rechargeBatteries,
    stepActivityBatteryDrain,
  } = useSimulation();

  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>('DEV-AGENT-A');
  const [selectedTower, setSelectedTower] = useState(false);
  const [routeInfo, setRouteInfo] = useState<{
    bfs: RouteCalculationResult;
    dijkstra: RouteCalculationResult;
    conventionalReachable: boolean;
  } | null>(null);

  const [accounts, setAccounts] = useState<AccountSummary[]>([]);
  const [txnOriginDevice, setTxnOriginDevice] = useState('DEV-AGENT-A');
  const [txnType, setTxnType] = useState<TransactionType>('CASH_WITHDRAWAL');
  const [txnCounterparty, setTxnCounterparty] = useState('USR-CUST-1');
  const [txnAmount, setTxnAmount] = useState('50');
  const [simulateLostResponse, setSimulateLostResponse] = useState(false);
  const [busy, setBusy] = useState(false);
  const [bannerMsg, setBannerMsg] = useState<string | null>(null);
  const [demoPanelOpen, setDemoPanelOpen] = useState(false);
  const [activeDemoStep, setActiveDemoStep] = useState<number | null>(null);
  const [heatmapVisible, setHeatmapVisible] = useState(false);
  const [heatmapScope, setHeatmapScope] = useState<HeatmapScope>('ALL_PATH');
  const [heatmapBandwidth, setHeatmapBandwidth] = useState(52);
  const [heatmapOpacity, setHeatmapOpacity] = useState(0.8);
  const [activeStepIndex, setActiveStepIndex] = useState<number>(-1);
  const [stepProgress, setStepProgress] = useState<number>(0);
  const [isPlayingFlow, setIsPlayingFlow] = useState<boolean>(false);
  const [loopFlow, setLoopFlow] = useState<boolean>(false);
  const completedStepCountRef = useRef<number | null>(null);
  const [collisionAlertsVisible, setCollisionAlertsVisible] = useState<boolean>(false);
  const [channelOverrides, setChannelOverrides] = useState<Record<string, FrequencyChannelId>>({});
  const [forcedBurstNodeIds, setForcedBurstNodeIds] = useState<string[]>([]);
  const [showSignalTransfers, setShowSignalTransfers] = useState<boolean>(true);
  const [signalStreamFrozen, setSignalStreamFrozen] = useState<boolean>(false);
  const [signalElapsedMs, setSignalElapsedMs] = useState<number>(0);
  const [autoHydrated, setAutoHydrated] = useState<boolean>(false);

  const canControlNetwork = user?.role === 'ADMIN' || user?.role === 'OPERATOR';
  const canPlaySim = user?.role === 'ADMIN' || user?.role === 'OPERATOR' || user?.role === 'AGENT';

  useEffect(() => {
    apiRequest<{ accounts: AccountSummary[] }>('/api/auth/directory')
      .then((res) => setAccounts(res.accounts))
      .catch(() => {});
  }, []);

  useEffect(() => {
    const targetId = selectedDeviceId || txnOriginDevice;
    if (!targetId || !state) return;
    apiRequest<{
      bfs: RouteCalculationResult;
      dijkstra: RouteCalculationResult;
      conventionalReachable: boolean;
    }>(`/api/network/routes/${targetId}`)
      .then(setRouteInfo)
      .catch(() => {});
  }, [selectedDeviceId, txnOriginDevice, state]);

  const dispatchSteps = lastDispatch?.steps ?? [];
  const playbackSpeed = state?.config.speed ?? 1;

  // Restart playback for a new dispatch, not for every live forwarding step.
  useEffect(() => {
    completedStepCountRef.current = null;
    if (!lastDispatch || lastDispatch.steps.length === 0) {
      setActiveStepIndex(-1);
      setStepProgress(0);
      setIsPlayingFlow(false);
      return;
    }

    setActiveStepIndex(0);
    setStepProgress(0);
    setIsPlayingFlow(true);
    // lastDispatchVersion changes only when a dispatch is explicitly set.
    // Live socket hops update the steps without restarting playback.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastDispatchVersion]);

  // Resume only when new hops arrive after natural completion.
  // Manual pause, replay, stepping, and selection clear this marker.
  useEffect(() => {
    const completedCount = completedStepCountRef.current;

    if (
      completedCount === null ||
      dispatchSteps.length <= completedCount
    ) {
      return;
    }

    completedStepCountRef.current = null;
    setActiveStepIndex(Math.min(completedCount, dispatchSteps.length - 1));
    setStepProgress(0);
    setIsPlayingFlow(true);
  }, [dispatchSteps.length]);

  // Synchronized RAF packet animation loop across Canvas, D3 Link Graph, and Message Flow Trace
  useEffect(() => {
    if (!isPlayingFlow || dispatchSteps.length === 0) return;

    const hopDurationMs = Math.max(220, Math.round(850 / Math.max(0.25, playbackSpeed)));
    const hopPauseMs = 500;
    let currentIdx = activeStepIndex >= 0 && activeStepIndex < dispatchSteps.length ? activeStepIndex : 0;
    let startTime = performance.now() - Math.min(0.99, Math.max(0, stepProgress)) * hopDurationMs;
    let pauseUntil: number | null = null;
    let rafId = 0;
    let cancelled = false;

    const tick = (now: number) => {
      if (cancelled) return;
      if (pauseUntil !== null) {
        if (now < pauseUntil) {
          setStepProgress(1);
          rafId = requestAnimationFrame(tick);
          return;
        }

        pauseUntil = null;
        if (currentIdx < dispatchSteps.length - 1) {
          currentIdx += 1;
          startTime = now;
          setActiveStepIndex(currentIdx);
          setStepProgress(0);
        } else if (loopFlow) {
          currentIdx = 0;
          startTime = now;
          setActiveStepIndex(0);
          setStepProgress(0);
        } else {
          completedStepCountRef.current = dispatchSteps.length;
          setIsPlayingFlow(false);
          return;
        }
        rafId = requestAnimationFrame(tick);
        return;
      }

      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / hopDurationMs);
      setStepProgress(t);

      if (t >= 1) {
        pauseUntil = now + hopPauseMs;
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
    };
    // Intentionally drive frame updates from playback controls & speed rather than stepProgress itself
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlayingFlow, dispatchSteps, playbackSpeed, loopFlow]);

  const activeStep =
    activeStepIndex >= 0 && activeStepIndex < dispatchSteps.length
      ? dispatchSteps[activeStepIndex]
      : null;

  const collisionAlerts = useMemo(
    () =>
      state
        ? detectFrequencyCollisions({
            devices: state.devices,
            links: state.links,
            transactions,
            activeStep,
            congestionFactor: state.config.congestionFactor,
            communicationMode: state.config.communicationMode,
            channelOverrides,
            forcedSimultaneousNodeIds: forcedBurstNodeIds,
          })
        : [],
    [
      state,
      transactions,
      activeStep,
      channelOverrides,
      forcedBurstNodeIds,
    ]
  );

  const recentTransactionCount = useMemo(() => {
    const cutoff = Date.now() - 60_000;
    return transactions.filter((t) => new Date(t.createdAt).getTime() >= cutoff).length;
  }, [transactions]);

  const activityIntensity = useMemo(
    () =>
      computeActivityIntensity({
        running: Boolean(state?.running),
        speed: playbackSpeed,
        congestionFactor: state?.config.congestionFactor ?? 0,
        recentTransactionCount,
        burstActive: forcedBurstNodeIds.length > 0,
      }),
    [state?.running, playbackSpeed, state?.config.congestionFactor, recentTransactionCount, forcedBurstNodeIds.length]
  );

  const batteryStats = useMemo(
    () => (state ? computeBatteryStats(state.devices, state.links) : { averagePct: 100, lowBatteryCount: 0, depletedCount: 0, activeLinksCount: 0 }),
    [state]
  );

  const terrainSummary = useMemo(
    () =>
      state
        ? summarizeTerrainLinks(state.devices, state.links, Boolean(state.config.topologicalMapEnabled))
        : { obstructedActiveLinks: 0, avgPenaltyMs: 0, maxRangeReductionPct: 0 },
    [state]
  );

  const activeRoute: RouteCalculationResult | null = useMemo(() => {
    if (!state || !routeInfo) return null;
    if (state.config.communicationMode === 'CONVENTIONAL') {
      return {
        originDeviceId: selectedDeviceId || txnOriginDevice,
        targetGatewayId: routeInfo.conventionalReachable ? (selectedDeviceId || txnOriginDevice) : null,
        path: routeInfo.conventionalReachable ? [selectedDeviceId || txnOriginDevice] : [],
        hopCount: 0,
        totalCost: routeInfo.conventionalReachable ? 1 : Infinity,
        estimatedLatencyMs: routeInfo.conventionalReachable ? 40 : 0,
        reachable: routeInfo.conventionalReachable,
        mode: state.config.routingMode,
        discoverySource: routeInfo.conventionalReachable ? 'DIRECT_CELLULAR' : 'UNREACHABLE',
      };
    }
    return state.config.routingMode === 'DIJKSTRA_WEIGHTED' ? routeInfo.dijkstra : routeInfo.bfs;
  }, [state, routeInfo, selectedDeviceId, txnOriginDevice]);

  // Auto-hydrate the most recent transaction steps once on initial load so replay & signal trace are ready immediately
  useEffect(() => {
    if (autoHydrated || lastDispatch || transactions.length === 0) return;
    setAutoHydrated(true);
    const latest = transactions[0];
    apiRequest<{ transaction: TransactionRecord; steps: MessageForwardingStep[] }>(`/api/transactions/${latest.id}`)
      .then((res) => {
        if (res.steps && res.steps.length > 0) {
          setLastDispatch({
            transaction: res.transaction,
            steps: res.steps,
            duplicatePrevented: res.transaction.duplicateAttempts > 0,
            recovered: false,
          });
        }
      })
      .catch(() => {});
  }, [autoHydrated, lastDispatch, transactions, setLastDispatch]);

  // Continuous signal transfer motion clock (30fps smooth SVG & telemetry progress updates)
  useEffect(() => {
    if (!state || !showSignalTransfers || signalStreamFrozen) return;
    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const frameInterval = reducedMotion ? 900 : 33;
    let lastTick = performance.now();
    let lastEmit = lastTick;
    let rafId = 0;
    let cancelled = false;

    const tick = (now: number) => {
      if (cancelled) return;
      const dt = Math.min(120, Math.max(0, now - lastTick));
      lastTick = now;
      if (now - lastEmit >= frameInterval) {
        lastEmit = now;
        setSignalElapsedMs((prev) => prev + Math.max(frameInterval, dt));
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
    };
  }, [state !== null, showSignalTransfers, signalStreamFrozen]);

  const signalFlows = useMemo(() => {
    if (!state) return [];
    return buildActiveSignalFlows({
      tower: state.tower,
      devices: state.devices,
      links: state.links,
      highlightedRoute: activeRoute,
      activeStep,
      communicationMode: state.config.communicationMode,
      congestionFactor: state.config.congestionFactor,
      topologicalMapEnabled: Boolean(state.config.topologicalMapEnabled),
      channelOverrides,
    });
  }, [state, activeRoute, activeStep, channelOverrides]);

  const signalFrames = useMemo(
    () =>
      evaluateSignalTransferFrames(
        signalFlows,
        signalElapsedMs,
        playbackSpeed,
        Boolean(state?.running),
        activeStep ? stepProgress : undefined
      ),
    [signalFlows, signalElapsedMs, playbackSpeed, state?.running, activeStep, stepProgress]
  );

  const signalSummary = useMemo(
    () => summarizeSignalTransfers(signalFlows, Boolean(state?.running), playbackSpeed),
    [signalFlows, state?.running, playbackSpeed]
  );

  // Smooth client-side battery drain during interactive high-activity RF broadcast bursts
  useEffect(() => {
    if (!state || forcedBurstNodeIds.length === 0) return;
    const intervalMs = Math.max(450, Math.round(1200 / Math.max(0.5, playbackSpeed)));
    const timer = window.setInterval(() => {
      stepActivityBatteryDrain(forcedBurstNodeIds);
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [state !== null, forcedBurstNodeIds, playbackSpeed, stepActivityBatteryDrain]);

  if (!state) {
    return <div className="text-sm text-slate-500 dark:text-slate-400">Connecting to simulation engine...</div>;
  }

  const handleTriggerCollisionBurst = () => {
    if (forcedBurstNodeIds.length > 0) {
      setForcedBurstNodeIds([]);
      return;
    }
    const activeMeshIds = state.devices
      .filter((d) => d.isActive && (d.role === 'AGENT' || d.role === 'CUSTOMER' || d.role === 'RELAY'))
      .slice(0, 3)
      .map((d) => d.id);
    setForcedBurstNodeIds(activeMeshIds);
  };

  const handleAutoResolveChannels = () => {
    const plan = computeOrthogonalChannelPlan(state.devices, state.links);
    setChannelOverrides(plan);
    setBannerMsg('Assigned orthogonal 2.4 GHz RF channels (Ch 1 / Ch 6 / Ch 11) across overlapping rural mesh nodes.');
  };

  const handleResetChannels = () => {
    setChannelOverrides({});
  };

  const handleRecharge = async (deviceId?: string) => {
    setBusy(true);
    try {
      await rechargeBatteries(deviceId);
      setBannerMsg(
        deviceId
          ? `Recharged ${deviceId} battery to 100%.`
          : 'Recharged all mesh node batteries to 100%.'
      );
    } catch (err) {
      setBannerMsg(err instanceof Error ? err.message : 'Recharge failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleReplayFlow = () => {
    if (dispatchSteps.length === 0) return;
    completedStepCountRef.current = null;
    setActiveStepIndex(0);
    setStepProgress(0);
    setIsPlayingFlow(true);
  };

  const handleTogglePlayFlow = () => {
    if (dispatchSteps.length === 0) return;
    completedStepCountRef.current = null;
    if (!isPlayingFlow && activeStepIndex >= dispatchSteps.length - 1 && stepProgress >= 0.99) {
      setActiveStepIndex(0);
      setStepProgress(0);
      setIsPlayingFlow(true);
      return;
    }
    if (activeStepIndex < 0) setActiveStepIndex(0);
    setIsPlayingFlow((prev) => !prev);
  };

  const handleStepFlow = () => {
    if (dispatchSteps.length === 0) return;
    completedStepCountRef.current = null;
    setIsPlayingFlow(false);
    setActiveStepIndex((prev) => (prev < 0 || prev >= dispatchSteps.length - 1 ? 0 : prev + 1));
    setStepProgress(0.76);
  };

  const handleSelectStep = (idx: number) => {
    if (idx < 0 || idx >= dispatchSteps.length) return;
    completedStepCountRef.current = null;
    setIsPlayingFlow(false);
    setActiveStepIndex(idx);
    setStepProgress(0.76);
  };

  const selectedDevice = state.devices.find((d) => d.id === selectedDeviceId) ?? null;

  const handleSimAction = async (action: 'start' | 'pause' | 'step' | 'reset') => {
    setBusy(true);
    setBannerMsg(null);
    try {
      await apiRequest(`/api/simulation/${action}`, {
        method: 'POST',
        body: action === 'reset' ? JSON.stringify({ fullReset: false }) : undefined,
      });
      await refreshAll();
    } catch (err) {
      setBannerMsg(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSelectScenario = async (scenarioId: string) => {
    setBusy(true);
    setBannerMsg(null);
    try {
      await loadScenario(scenarioId);
      const chosen = scenarios.find((s) => s.id === scenarioId);
      if (chosen) {
        setBannerMsg(`Loaded ${chosen.number}. ${chosen.title} — ${chosen.description}`);
      }
    } catch (err) {
      setBannerMsg(err instanceof Error ? err.message : 'Failed to load scenario.');
    } finally {
      setBusy(false);
    }
  };

  const handleMoveDevice = async (deviceId: string, x: number, y: number) => {
    try {
      await apiRequest(`/api/devices/${deviceId}`, {
        method: 'PATCH',
        body: JSON.stringify({ x, y }),
      });
    } catch (err) {
      setBannerMsg(err instanceof Error ? err.message : 'Unable to move device.');
    }
  };

  const handleMoveTower = async (x: number, y: number) => {
    try {
      await apiRequest('/api/tower', {
        method: 'PATCH',
        body: JSON.stringify({ x, y }),
      });
    } catch (err) {
      setBannerMsg(err instanceof Error ? err.message : 'Unable to move tower.');
    }
  };

  const handlePatchDevice = async (deviceId: string, patch: Record<string, unknown>) => {
    try {
      await apiRequest(`/api/devices/${deviceId}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
    } catch (err) {
      setBannerMsg(err instanceof Error ? err.message : 'Update failed.');
    }
  };

  const handlePatchTower = async (patch: Record<string, unknown>) => {
    try {
      await apiRequest('/api/tower', {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
    } catch (err) {
      setBannerMsg(err instanceof Error ? err.message : 'Tower update failed.');
    }
  };

  const handleToggleLink = async (linkId: string, manualDisabled: boolean) => {
    try {
      await apiRequest(`/api/network/links/${linkId}`, {
        method: 'PATCH',
        body: JSON.stringify({ manualDisabled }),
      });
      await refreshAll();
    } catch (err) {
      setBannerMsg(err instanceof Error ? err.message : 'Link update failed.');
    }
  };

  const handleInitiateTransaction = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setBusy(true);
    setBannerMsg(null);
    try {
      const originDev = state.devices.find((d) => d.id === txnOriginDevice);
      const res = await apiRequest<{
        transaction: TransactionRecord;
        steps: MessageForwardingStep[];
        duplicatePrevented: boolean;
        recovered: boolean;
      }>('/api/transactions/initiate', {
        method: 'POST',
        body: JSON.stringify({
          originDeviceId: txnOriginDevice,
          originUserId: originDev?.userId ?? user?.id,
          type: txnType,
          amount: Number(txnAmount) || 0,
          counterpartyUserId: txnCounterparty || null,
          mode: state.config.communicationMode,
          routingMode: state.config.routingMode,
          simulateLostResponse,
        }),
      });
      setLastDispatch(res);
      setSimulateLostResponse(false);
      await refreshAll();
    } catch (err) {
      setBannerMsg(err instanceof Error ? err.message : 'Transaction dispatch failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleRetryOrRecover = async (transactionId: string) => {
    setBusy(true);
    setBannerMsg(null);
    try {
      const res = await apiRequest<{
        transaction: TransactionRecord;
        steps: MessageForwardingStep[];
        duplicatePrevented: boolean;
        recovered: boolean;
      }>(`/api/transactions/${transactionId}/retry`, {
        method: 'POST',
        body: JSON.stringify({
          mode: state.config.communicationMode,
          routingMode: state.config.routingMode,
        }),
      });
      setLastDispatch(res);
      await refreshAll();
    } catch (err) {
      setBannerMsg(err instanceof Error ? err.message : 'Retry failed.');
    } finally {
      setBusy(false);
    }
  };

  const runDemoSequence = async (stepNum: number) => {
    setBusy(true);
    setActiveDemoStep(stepNum);
    setBannerMsg(null);
    try {
      const scenarioMap: Record<number, { scenarioId: string; mode: 'CONVENTIONAL' | 'COOPERATIVE'; routing: 'BFS_SHORTEST_HOP' | 'DIJKSTRA_WEIGHTED'; lostResp?: boolean; label: string }> = {
        1: { scenarioId: 'SCN-03', mode: 'CONVENTIONAL', routing: 'BFS_SHORTEST_HOP', label: 'Demo 1: Disconnected Agent A attempts a K50 cash deposit in Conventional Mode (not submitted).' },
        2: { scenarioId: 'SCN-04', mode: 'COOPERATIVE', routing: 'BFS_SHORTEST_HOP', label: 'Demo 2: Single-Hop Cooperative relay via Gateway E.' },
        3: { scenarioId: 'SCN-05', mode: 'COOPERATIVE', routing: 'BFS_SHORTEST_HOP', label: 'Demo 3: Multi-Hop Cooperative relay across Relay C → Gateway E.' },
        4: { scenarioId: 'SCN-07', mode: 'COOPERATIVE', routing: 'BFS_SHORTEST_HOP', label: 'Demo 4: Relay C is offline before the request — route selected via Relay D → Gateway F.' },
        5: { scenarioId: 'SCN-14', mode: 'COOPERATIVE', routing: 'BFS_SHORTEST_HOP', lostResp: true, label: 'Demo 5: Lost return confirmation leaves origin PENDING; click Recover Status / Retry to verify idempotency.' },
        6: { scenarioId: 'SCN-06', mode: 'COOPERATIVE', routing: 'DIJKSTRA_WEIGHTED', label: 'Demo 6: Multiple Gateways — Dijkstra weighted routing picks optimal Gateway E over congested Gateway F.' },
      };
      const cfg = scenarioMap[stepNum];
      const demoTransactionType: TransactionType = 'CASH_DEPOSIT';
      await loadScenario(cfg.scenarioId);
      await updateConfig({ communicationMode: cfg.mode, routingMode: cfg.routing });
      setSelectedDeviceId('DEV-AGENT-A');
      setTxnOriginDevice('DEV-AGENT-A');
      setTxnType(demoTransactionType);
      setTxnCounterparty('USR-CUST-1');
      setTxnAmount('50');

      const res = await apiRequest<{
        transaction: TransactionRecord;
        steps: MessageForwardingStep[];
        duplicatePrevented: boolean;
        recovered: boolean;
      }>('/api/transactions/initiate', {
        method: 'POST',
        body: JSON.stringify({
          originDeviceId: 'DEV-AGENT-A',
          originUserId: 'USR-AGENT-1',
          type: demoTransactionType,
          amount: 50,
          counterpartyUserId: 'USR-CUST-1',
          mode: cfg.mode,
          routingMode: cfg.routing,
          simulateLostResponse: Boolean(cfg.lostResp),
        }),
      });
      setLastDispatch(res);
      setBannerMsg(cfg.label);
      await refreshAll();
    } catch (err) {
      setBannerMsg(err instanceof Error ? err.message : 'Demo step failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5 max-w-[1440px] mx-auto">
      {/* Simulation Control Toolbar */}
      <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {canPlaySim && (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleSimAction(state.running ? 'pause' : 'start')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-cyan-600 hover:bg-cyan-500 text-white rounded-lg transition-colors whitespace-nowrap"
              >
                {state.running ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                <span>{state.running ? 'Pause' : 'Start'}</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleSimAction('step')}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <SkipForward className="w-3.5 h-3.5" />
                <span>Step</span>
              </button>
            </>
          )}
          {canControlNetwork && (
            <button
              type="button"
              disabled={busy}
              onClick={() => handleSimAction('reset')}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset Topology</span>
            </button>
          )}
          {canPlaySim && (batteryStats.lowBatteryCount > 0 || batteryStats.depletedCount > 0 || batteryStats.averagePct < 85) && (
            <button
              type="button"
              disabled={busy}
              onClick={() => handleRecharge()}
              title="Restore all mesh node batteries to 100%"
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-emerald-500/45 text-emerald-700 dark:text-emerald-300 rounded-lg hover:bg-emerald-500/10 transition-colors whitespace-nowrap shrink-0"
            >
              <BatteryCharging className="w-3.5 h-3.5 shrink-0" />
              <span>Recharge Fleet ({batteryStats.averagePct}%)</span>
            </button>
          )}

          {/* Segmented Simulation Speed Controller (0.5x, 1x, 2x, 5x) */}
          <div
            role="group"
            aria-label="Simulation Playback Speed"
            className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
          >
            <span className="inline-flex items-center gap-1 pl-2 pr-1 text-[11px] font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0">
              <Gauge className="w-3.5 h-3.5 shrink-0" />
              <span>Speed</span>
            </span>
            {([0.5, 1, 2, 5] as SimulationSpeed[]).map((s) => {
              const active = state.config.speed === s;
              return (
                <button
                  key={s}
                  type="button"
                  disabled={busy}
                  aria-pressed={active}
                  onClick={() => updateConfig({ speed: s })}
                  title={`Set playback speed to ${s}x (${Math.round(2000 / s)}ms tick interval)`}
                  className={`px-2 py-1.5 text-xs font-mono tabular-nums font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-cyan-600 text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-slate-800/70'
                  }`}
                >
                  {s}×
                </button>
              );
            })}
          </div>

          {/* Predefined Network Scenario Dropdown Menu */}
          <ScenarioDropdownMenu
            scenarios={scenarios}
            activeScenarioId={state.activeScenarioId}
            disabled={!canPlaySim || busy}
            onSelectScenario={handleSelectScenario}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Communication Mode Segmented Control */}
          <div className="flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => updateConfig({ communicationMode: 'CONVENTIONAL' })}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                state.config.communicationMode === 'CONVENTIONAL'
                  ? 'bg-amber-600 text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Conventional
            </button>
            <button
              type="button"
              onClick={() => updateConfig({ communicationMode: 'COOPERATIVE' })}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                state.config.communicationMode === 'COOPERATIVE'
                  ? 'bg-cyan-600 text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Cooperative Mesh
            </button>
          </div>

          {/* Routing Algorithm Switch */}
          <select
            aria-label="Routing Algorithm"
            value={state.config.routingMode}
            onChange={(e) =>
              updateConfig({ routingMode: e.target.value as 'BFS_SHORTEST_HOP' | 'DIJKSTRA_WEIGHTED' })
            }
            className="px-2.5 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700"
          >
            <option value="BFS_SHORTEST_HOP">BFS (Shortest-Hop)</option>
            <option value="DIJKSTRA_WEIGHTED">Dijkstra (Weighted)</option>
          </select>

          <button
            type="button"
            onClick={() => setHeatmapVisible((v) => !v)}
            aria-pressed={heatmapVisible}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
              heatmapVisible
                ? 'bg-amber-600/15 border-amber-500/50 text-amber-700 dark:text-amber-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Flame className="w-3.5 h-3.5 shrink-0" />
            <span>Density Heatmap</span>
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => updateConfig({ topologicalMapEnabled: !state.config.topologicalMapEnabled })}
            aria-pressed={state.config.topologicalMapEnabled}
            title="Toggle hills and dense vegetation signal obstructions affecting link range and latency"
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
              state.config.topologicalMapEnabled
                ? 'bg-emerald-600/15 border-emerald-500/55 text-emerald-700 dark:text-emerald-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Mountain className="w-3.5 h-3.5 shrink-0" />
            <span>Topological Map</span>
          </button>

          <button
            type="button"
            onClick={() => setShowSignalTransfers((v) => !v)}
            aria-pressed={showSignalTransfers}
            title="Show live signal transfer animations and real-time packet movement telemetry"
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
              showSignalTransfers
                ? 'bg-cyan-600/15 border-cyan-500/55 text-cyan-700 dark:text-cyan-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Radio className="w-3.5 h-3.5 shrink-0" />
            <span>Signal Transfers</span>
          </button>

          <button
            type="button"
            onClick={() => setCollisionAlertsVisible((v) => !v)}
            aria-pressed={collisionAlertsVisible}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
              collisionAlerts.some((a) => a.severity === 'COLLISION')
                ? 'bg-rose-600/15 border-rose-500/60 text-rose-700 dark:text-rose-300'
                : collisionAlertsVisible
                ? 'bg-amber-600/10 border-amber-500/45 text-amber-700 dark:text-amber-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span>
              RF Alerts{collisionAlerts.length > 0 ? ` (${collisionAlerts.length})` : ''}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setDemoPanelOpen((p) => !p)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-cyan-500/40 text-cyan-600 dark:text-cyan-400 hover:bg-cyan-500/10 whitespace-nowrap shrink-0"
          >
            <Sparkles className="w-3.5 h-3.5 shrink-0" />
            <span>{demoPanelOpen ? 'Hide Demo Guide' : 'Demo Mode'}</span>
          </button>
        </div>
      </div>

      {/* Guided 6-Step Demo Bar */}
      <AnimatePresence initial={false}>
        {demoPanelOpen && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-cyan-500/35 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Guided 6-Step Demo Sequence
              </h2>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Click any step to configure the topology and execute the live proof-of-concept transaction
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
              {[
                { id: 1, title: '1. Conventional Failure', sub: 'Out-of-coverage Agent A fails', accent: 'hover:border-amber-500/60' },
                { id: 2, title: '2. Single-Hop Success', sub: '1 hop via nearby gateway', accent: 'hover:border-emerald-500/60' },
                { id: 3, title: '3. Multi-Hop Success', sub: 'Agent → Relay C → GW E', accent: 'hover:border-cyan-500/60' },
                { id: 4, title: '4. Relay C Offline', sub: 'Alternate route via Relay D → Gateway F', accent: 'hover:border-amber-500/60' },
                { id: 5, title: '5. Duplicate Guard', sub: 'Lost response → idempotent recovery', accent: 'hover:border-indigo-500/60' },
                { id: 6, title: '6. Multi-Gateway', sub: 'Dijkstra picks optimal GW E', accent: 'hover:border-emerald-500/60' },
              ].map((step) => (
                <button
                  key={step.id}
                  type="button"
                  disabled={busy}
                  onClick={() => runDemoSequence(step.id)}
                  className={`text-left p-3 rounded-lg border transition-colors ${
                    activeDemoStep === step.id
                      ? 'bg-cyan-600/15 border-cyan-500 text-slate-900 dark:text-white'
                      : `bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 ${step.accent}`
                  }`}
                >
                  <div className="text-xs font-semibold text-slate-900 dark:text-white">{step.title}</div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{step.sub}</div>
                </button>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {bannerMsg && (
          <motion.div
            key={bannerMsg}
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            className="px-4 py-2.5 rounded-lg bg-cyan-500/10 border border-cyan-500/30 text-xs text-cyan-800 dark:text-cyan-200"
          >
            {bannerMsg}
          </motion.div>
        )}
      </AnimatePresence>

      {collisionAlertsVisible && (
        <CollisionAlertPanel
          alerts={collisionAlerts}
          hasChannelOverrides={Object.keys(channelOverrides).length > 0}
          burstActive={forcedBurstNodeIds.length > 0}
          onTriggerBurst={handleTriggerCollisionBurst}
          onAutoResolveChannels={handleAutoResolveChannels}
          onResetChannels={handleResetChannels}
          onFocusNode={(deviceId) => {
            setSelectedDeviceId(deviceId);
            setSelectedTower(false);
          }}
        />
      )}

      {/* Main Two-Zone Sandbox */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Stage: Interactive Canvas + Message Flow */}
        <div className="lg:col-span-8 space-y-5">
          {heatmapVisible && (
            <div className="px-4 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs font-medium text-slate-800 dark:text-slate-200">
                <Flame className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                <span>D3 Transaction Density Layer</span>
                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  ({transactions.length} txns)
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-4 text-xs">
                <label className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                  <span className="text-[11px] font-medium">Scope:</span>
                  <select
                    aria-label="Heatmap Scope"
                    value={heatmapScope}
                    onChange={(e) => setHeatmapScope(e.target.value as HeatmapScope)}
                    className="px-2 py-1 text-xs rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700"
                  >
                    <option value="ALL_PATH">All Route Nodes</option>
                    <option value="ORIGIN_ONLY">Origins Only</option>
                    <option value="RELAY_HOTSPOTS">Relay Hotspots</option>
                  </select>
                </label>

                <label className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
                  <span className="text-[11px] font-medium whitespace-nowrap">
                    Radius: <span className="font-mono tabular-nums">{heatmapBandwidth}px</span>
                  </span>
                  <input
                    type="range"
                    min={30}
                    max={90}
                    step={2}
                    value={heatmapBandwidth}
                    onChange={(e) => setHeatmapBandwidth(Number(e.target.value))}
                    className="w-20 accent-amber-500"
                  />
                </label>

                <label className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
                  <span className="text-[11px] font-medium whitespace-nowrap">
                    Opacity: <span className="font-mono tabular-nums">{Math.round(heatmapOpacity * 100)}%</span>
                  </span>
                  <input
                    type="range"
                    min={20}
                    max={95}
                    step={5}
                    value={Math.round(heatmapOpacity * 100)}
                    onChange={(e) => setHeatmapOpacity(Number(e.target.value) / 100)}
                    className="w-20 accent-amber-500"
                  />
                </label>
              </div>
            </div>
          )}

          {state.config.topologicalMapEnabled && (
            <div className="px-4 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-emerald-500/40 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2 font-medium text-slate-800 dark:text-slate-200">
                <Mountain className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <span>Topological Signal Obstruction Layer</span>
                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  ({DEFAULT_TERRAIN_ZONES.length} terrain zones)
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-300">
                <span>
                  Attenuated Links:{' '}
                  <strong className="text-amber-600 dark:text-amber-400">
                    {terrainSummary.obstructedActiveLinks}
                  </strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  Avg Terrain Delay:{' '}
                  <strong className="text-amber-600 dark:text-amber-400">
                    +{terrainSummary.avgPenaltyMs} ms
                  </strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  Max Range Loss:{' '}
                  <strong className="text-rose-600 dark:text-rose-400">
                    -{terrainSummary.maxRangeReductionPct}%
                  </strong>
                </span>
              </div>
            </div>
          )}

          <NetworkCanvas
            tower={state.tower}
            devices={state.devices}
            links={state.links}
            transactions={transactions}
            lastTransaction={lastDispatch?.transaction ?? null}
            heatmapVisible={heatmapVisible}
            heatmapBandwidth={heatmapBandwidth}
            heatmapOpacity={heatmapOpacity}
            heatmapScope={heatmapScope}
            selectedDeviceId={selectedDeviceId}
            selectedTower={selectedTower}
            highlightedRoute={activeRoute}
            animatingSteps={dispatchSteps}
            activeStepIndex={activeStepIndex}
            stepProgress={stepProgress}
            isPlayingFlow={isPlayingFlow}
            loopFlow={loopFlow}
            onReplayFlow={handleReplayFlow}
            onTogglePlayFlow={handleTogglePlayFlow}
            onStepFlow={handleStepFlow}
            onToggleLoopFlow={() => setLoopFlow((prev) => !prev)}
            communicationMode={state.config.communicationMode}
            simulationRunning={state.running}
            simulationSpeed={state.config.speed}
            collisionAlerts={collisionAlerts}
            showCollisionAlerts={collisionAlertsVisible}
            channelOverrides={channelOverrides}
            isHighActivity={activityIntensity.level === 'HIGH'}
            burstNodeIds={forcedBurstNodeIds}
            topologicalMapEnabled={state.config.topologicalMapEnabled}
            signalFrames={signalFrames}
            showSignalTransfers={showSignalTransfers}
            canDrag={canControlNetwork}
            onSelectDevice={(id) => {
              setSelectedDeviceId(id);
              setSelectedTower(false);
            }}
            onSelectTower={() => {
              setSelectedTower(true);
              setSelectedDeviceId(null);
            }}
            onMoveDevice={handleMoveDevice}
            onMoveTower={handleMoveTower}
          />

          {showSignalTransfers && (
            <SignalTransfersPanel
              frames={signalFrames}
              summary={signalSummary}
              simulationRunning={state.running}
              simulationSpeed={state.config.speed}
              streamFrozen={signalStreamFrozen}
              onToggleFreeze={() => setSignalStreamFrozen((f) => !f)}
              onFocusNode={(id) => {
                setSelectedDeviceId(id);
                setSelectedTower(false);
              }}
            />
          )}

          <MeshLinkGraphPanel
            devices={state.devices}
            links={state.links}
            selectedDeviceId={selectedDeviceId}
            highlightedRoute={activeRoute}
            activeStep={activeStep}
            stepProgress={stepProgress}
            simulationSpeed={state.config.speed}
            signalFrames={signalFrames}
            showSignalTransfers={showSignalTransfers}
            canControlLinks={canControlNetwork}
            onSelectDevice={(id) => {
              setSelectedDeviceId(id);
              setSelectedTower(false);
            }}
            onToggleLink={handleToggleLink}
          />

          <MeshThroughputChart
            transactions={transactions}
            links={state.links}
            tickCount={state.tickCount}
            running={state.running}
            congestionFactor={state.config.congestionFactor}
            simulationSpeed={state.config.speed}
            liveSignalKbps={signalSummary.aggregateKbps}
            livePacketsPerSec={signalSummary.packetsPerSec}
            showSignalTransfers={showSignalTransfers}
          />

          <MessageFlowPanel
            transaction={lastDispatch?.transaction ?? null}
            steps={dispatchSteps}
            activeStepId={activeStep?.id ?? null}
            onSelectStep={handleSelectStep}
            duplicatePrevented={lastDispatch?.duplicatePrevented}
            recovered={lastDispatch?.recovered}
            onRetryOrRecover={handleRetryOrRecover}
          />
        </div>

        {/* Right Control Deck: Inspector + Route Comparison + Transaction Launcher */}
        <div className="lg:col-span-4 space-y-5">
          {/* Quick Transaction Launcher */}
          <form
            onSubmit={handleInitiateTransaction}
            className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3"
          >
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Dispatch Simulated Transaction
            </h3>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Origin Device
                </label>
                <select
                  value={txnOriginDevice}
                  onChange={(e) => {
                    setTxnOriginDevice(e.target.value);
                    setSelectedDeviceId(e.target.value);
                  }}
                  className="w-full px-2.5 py-1.5 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700"
                >
                  {state.devices
                    .filter((d) => d.role === 'AGENT' || d.role === 'CUSTOMER')
                    .map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.displayName} ({d.cellularState})
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Transaction Type
                </label>
                <select
                  value={txnType}
                  onChange={(e) => setTxnType(e.target.value as TransactionType)}
                  className="w-full px-2.5 py-1.5 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700"
                >
                  <option value="CASH_WITHDRAWAL">Cash Withdrawal</option>
                  <option value="CASH_DEPOSIT">Cash Deposit</option>
                  <option value="C2C_TRANSFER">Customer Transfer</option>
                  <option value="BILL_PAYMENT">Bill Payment</option>
                  <option value="BALANCE_ENQUIRY">Balance Enquiry</option>
                  <option value="FLOAT_ENQUIRY">Agent Float Enquiry</option>
                </select>
              </div>
            </div>

            {txnType !== 'BALANCE_ENQUIRY' && txnType !== 'FLOAT_ENQUIRY' && (
              <div className="grid grid-cols-2 gap-2.5">
                {txnType !== 'BILL_PAYMENT' && (
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                      Counterparty
                    </label>
                    <select
                      value={txnCounterparty}
                      onChange={(e) => setTxnCounterparty(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700"
                    >
                      {accounts
                        .filter((a) => a.role === 'CUSTOMER' || a.role === 'AGENT')
                        .map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.fullName}
                          </option>
                        ))}
                    </select>
                  </div>
                )}
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                    Amount (ZMW / K)
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="25000"
                    step="1"
                    value={txnAmount}
                    onChange={(e) => setTxnAmount(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700"
                  />
                </div>
              </div>
            )}

            <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={simulateLostResponse}
                onChange={(e) => setSimulateLostResponse(e.target.checked)}
                className="rounded border-slate-300 dark:border-slate-700"
              />
              <span>Simulate lost return confirmation (Scenario 14)</span>
            </label>

            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={busy}
                className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white rounded-lg transition-colors"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Send via {state.config.communicationMode === 'CONVENTIONAL' ? 'Cellular' : 'CoopMesh'}</span>
              </button>
              {lastDispatch && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleRetryOrRecover(lastDispatch.transaction.id)}
                  title="Resubmit same transaction ID to test duplicate protection / recovery"
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Duplicate / Retry</span>
                </button>
              )}
            </div>
          </form>

          {/* Selected Node or Tower Inspector */}
          {selectedTower ? (
            <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">{state.tower.name}</h3>
                <DeviceAvailabilityIndicator active={state.tower.isActive} />
              </div>
              <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                Position: ({state.tower.x}, {state.tower.y}) · Radius: {state.tower.coverageRadius}px
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Coverage Radius: <span className="font-mono">{state.tower.coverageRadius}px</span>
                </label>
                <input
                  type="range"
                  min={100}
                  max={480}
                  value={state.tower.coverageRadius}
                  disabled={!canControlNetwork}
                  onChange={(e) => handlePatchTower({ coverageRadius: Number(e.target.value) })}
                  className="w-full"
                />
              </div>
              {canControlNetwork && (
                <button
                  type="button"
                  onClick={() => handlePatchTower({ isActive: !state.tower.isActive })}
                  className={`w-full py-2 px-3 text-xs font-medium rounded-lg text-white transition-colors ${
                    state.tower.isActive ? 'bg-rose-600 hover:bg-rose-500' : 'bg-emerald-600 hover:bg-emerald-500'
                  }`}
                >
                  {state.tower.isActive ? 'Trigger Tower Outage' : 'Restore Cellular Tower'}
                </button>
              )}
            </div>
          ) : selectedDevice ? (
            <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                    {selectedDevice.displayName}
                  </h3>
                  <div className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                    {selectedDevice.id} · {selectedDevice.role}
                  </div>
                </div>
                <DeviceAvailabilityIndicator active={selectedDevice.isActive} />
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs pt-2 border-t border-slate-100 dark:border-slate-800">
                <div>
                  <span className="text-slate-500 dark:text-slate-400">Cellular:</span>
                  <div className="mt-0.5">
                    <CellularIndicator state={selectedDevice.cellularState} strength={selectedDevice.cellularSignalStrength} />
                  </div>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400">Coordinates &amp; Range:</span>
                  <div className="font-mono mt-0.5 text-slate-900 dark:text-slate-100">
                    ({selectedDevice.x}, {selectedDevice.y}) · {selectedDevice.wirelessRange}px
                  </div>
                </div>
              </div>

              {(() => {
                const batPct = getNodeBattery(selectedDevice);
                const batHealth = classifyBatteryHealth(batPct);
                const barTone =
                  batHealth === 'HEALTHY'
                    ? 'bg-emerald-500'
                    : batHealth === 'MODERATE'
                    ? 'bg-amber-500'
                    : 'bg-rose-500';
                return (
                  <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500 dark:text-slate-400">Node Battery</span>
                      <div className="flex items-center gap-2">
                        <span
                          className={`font-mono tabular-nums font-semibold ${
                            batHealth === 'CRITICAL' || batHealth === 'DEPLETED'
                              ? 'text-rose-600 dark:text-rose-400'
                              : batHealth === 'MODERATE'
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-emerald-600 dark:text-emerald-400'
                          }`}
                        >
                          {Math.round(batPct)}% ({batHealth})
                        </span>
                        {canPlaySim && batPct < 99 && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleRecharge(selectedDevice.id)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded border border-emerald-500/45 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10 whitespace-nowrap shrink-0"
                          >
                            <BatteryCharging className="w-3 h-3 shrink-0" />
                            <span>Recharge</span>
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="w-full h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${barTone}`}
                        style={{ width: `${Math.max(0, Math.min(100, batPct))}%` }}
                      />
                    </div>
                    {activityIntensity.level === 'HIGH' && selectedDevice.isActive && (
                      <div className="text-[11px] text-amber-600 dark:text-amber-400 font-medium">
                        {activityIntensity.label} ({activityIntensity.multiplier}× load)
                      </div>
                    )}
                  </div>
                );
              })()}

              <div className="text-xs">
                <span className="text-slate-500 dark:text-slate-400">Discovered Local Neighbours ({selectedDevice.discoveredNeighbours.length}):</span>
                <div className="font-mono text-slate-900 dark:text-slate-100 mt-0.5">
                  {selectedDevice.discoveredNeighbours.length > 0
                    ? selectedDevice.discoveredNeighbours.join(', ')
                    : 'None within D2D range'}
                </div>
              </div>

              {routeInfo && (
                <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1.5 text-xs">
                  <div className="font-semibold text-slate-700 dark:text-slate-200">Calculated Paths to Server</div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500 dark:text-slate-400">Conventional:</span>
                    <span className="font-mono text-right">
                      {routeInfo.conventionalReachable ? 'Direct Cellular' : 'Blocked (No Signal)'}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500 dark:text-slate-400">BFS Shortest-Hop:</span>
                    <span className="font-mono text-right text-cyan-600 dark:text-cyan-400">
                      {routeInfo.bfs.reachable ? `${routeInfo.bfs.path.join(' → ')} (${routeInfo.bfs.hopCount}h)` : 'Unreachable'}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500 dark:text-slate-400">Dijkstra Weighted:</span>
                    <span className="font-mono text-right text-emerald-600 dark:text-emerald-400">
                      {routeInfo.dijkstra.reachable
                        ? `${routeInfo.dijkstra.path.join(' → ')} (cost ${routeInfo.dijkstra.totalCost})`
                        : 'Unreachable'}
                    </span>
                  </div>
                </div>
              )}

              {canControlNetwork && (
                <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                      Wireless Range: <span className="font-mono">{selectedDevice.wirelessRange}px</span>
                    </label>
                    <input
                      type="range"
                      min={60}
                      max={340}
                      value={selectedDevice.wirelessRange}
                      onChange={(e) => handlePatchDevice(selectedDevice.id, { wirelessRange: Number(e.target.value) })}
                      className="w-full"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => handlePatchDevice(selectedDevice.id, { isActive: !selectedDevice.isActive })}
                      className={`py-1.5 px-2.5 text-xs font-medium rounded-lg text-white ${
                        selectedDevice.isActive ? 'bg-rose-600 hover:bg-rose-500' : 'bg-emerald-600 hover:bg-emerald-500'
                      }`}
                    >
                      {selectedDevice.isActive ? 'Disable Device' : 'Enable Device'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handlePatchDevice(selectedDevice.id, { relayAvailable: !selectedDevice.relayAvailable })}
                      className="py-1.5 px-2.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      {selectedDevice.relayAvailable ? 'Disable Relay' : 'Enable Relay'}
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      aria-label="Cellular Override"
                      value={selectedDevice.manualCellularOverride}
                      onChange={(e) =>
                        handlePatchDevice(selectedDevice.id, { manualCellularOverride: e.target.value })
                      }
                      className="px-2 py-1.5 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700"
                    >
                      <option value="AUTO">Signal: Auto</option>
                      <option value="STRONG">Force Strong</option>
                      <option value="WEAK">Force Weak</option>
                      <option value="NONE">Force None</option>
                    </select>
                    {selectedDevice.gatewayCapable && (
                      <button
                        type="button"
                        onClick={() =>
                          handlePatchDevice(selectedDevice.id, { gatewayEnabled: !selectedDevice.gatewayEnabled })
                        }
                        className="py-1.5 px-2.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        {selectedDevice.gatewayEnabled ? 'Disable Gateway' : 'Enable Gateway'}
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}


