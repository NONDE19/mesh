import Database from 'better-sqlite3';
import {
  CommunicationMode,
  RoutingMode,
  SimulationConfig,
  SimulationState,
} from '../../src/types/coopmesh.ts';
import { clampBattery, computeNodeTickBatteryDrain } from '../../src/utils/batterySimulation.ts';
import { calculateMetrics } from '../analytics/analyticsService.ts';
import { seedDatabase } from '../db/seed.ts';
import { logNetworkEvent, RealtimeEmitter } from '../network/forwardingEngine.ts';
import { getAllDevices, getAllLinks, getTower, recomputeTopology } from '../network/topologyEngine.ts';
import { applyScenario } from './scenarioEngine.ts';

class SimulationCoordinator {
  private timer: NodeJS.Timeout | null = null;
  private emitter: RealtimeEmitter | null = null;
  private db: Database.Database | null = null;

  attach(db: Database.Database, emitter: RealtimeEmitter): void {
    this.db = db;
    this.emitter = emitter;
    recomputeTopology(db, this.getConfig(db).congestionFactor);
  }

  getConfig(db: Database.Database): SimulationConfig {
    const row = db.prepare(`SELECT * FROM simulation_configs WHERE id = 'DEFAULT'`).get() as {
      speed: SimulationConfig['speed'];
      routing_mode: RoutingMode;
      communication_mode: CommunicationMode;
      hop_limit: number;
      message_retry_limit: number;
      message_expiry_ms: number;
      congestion_factor: number;
      seed: number;
      drop_next_response: number;
      topological_map_enabled?: number;
    };
    return {
      speed: row.speed,
      routingMode: row.routing_mode,
      communicationMode: row.communication_mode,
      hopLimit: row.hop_limit,
      messageRetryLimit: row.message_retry_limit,
      messageExpiryMs: row.message_expiry_ms,
      congestionFactor: row.congestion_factor,
      seed: row.seed,
      dropNextResponse: row.drop_next_response === 1,
      topologicalMapEnabled: row.topological_map_enabled === 1,
    };
  }

  getState(db: Database.Database): SimulationState {
    const session = db.prepare(`SELECT * FROM simulation_sessions WHERE id = 'MAIN'`).get() as {
      scenario_id: string | null;
      status: string;
      tick_count: number;
    };
    const config = this.getConfig(db);
    const tower = getTower(db);
    const devices = getAllDevices(db);
    const links = getAllLinks(db);

    const recentWindowIso = new Date(Date.now() - 45_000).toISOString();
    const recentRows = db
      .prepare(
        `SELECT id, status, route_path_json, response_path_json, updated_at, created_at
         FROM transactions
         WHERE status IN ('CREATED', 'QUEUED', 'FORWARDING', 'SUBMITTED', 'PROCESSING', 'PENDING')
            OR updated_at >= ?
         ORDER BY updated_at DESC
         LIMIT 8`
      )
      .all(recentWindowIso) as Array<{
      id: string;
      status: SimulationState['activeTransmissions'][number]['status'];
      route_path_json: string;
      response_path_json: string;
      updated_at: string;
      created_at: string;
    }>;

    const activeTransmissions: SimulationState['activeTransmissions'] = recentRows
      .map((row) => {
        let path: string[] = [];
        try {
          const parsed = JSON.parse(row.route_path_json || '[]') as string[];
          if (Array.isArray(parsed)) path = parsed;
        } catch {
          path = [];
        }
        const direction: 'REQUEST' | 'RESPONSE' =
          row.status === 'CONFIRMED' || row.status === 'DECLINED' ? 'RESPONSE' : 'REQUEST';
        const hopIndex =
          path.length > 1 ? session.tick_count % Math.max(1, path.length) : 0;
        return {
          transactionId: row.id,
          direction,
          path,
          currentIndex: hopIndex,
          status: row.status,
          startedAt: row.updated_at || row.created_at,
        };
      })
      .filter((t) => t.path.length > 0);

    return {
      running: session.status === 'RUNNING',
      paused: session.status !== 'RUNNING',
      tickCount: session.tick_count,
      activeScenarioId: session.scenario_id,
      config,
      tower,
      devices,
      links,
      activeTransmissions,
    };
  }

  private scheduleLoop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (!this.db) return;
    const config = this.getConfig(this.db);
    const intervalMs = Math.max(150, Math.round(2000 / config.speed));
    this.timer = setInterval(() => {
      if (!this.db) return;
      const session = this.db.prepare(`SELECT status FROM simulation_sessions WHERE id = 'MAIN'`).get() as { status: string };
      if (session.status !== 'RUNNING') return;
      this.step(this.db);
    }, intervalMs);
  }

  start(db: Database.Database): SimulationState {
    const now = new Date().toISOString();
    db.prepare(`UPDATE simulation_sessions SET status = 'RUNNING', updated_at = ? WHERE id = 'MAIN'`).run(now);
    this.scheduleLoop();
    const state = this.getState(db);
    this.emitter?.('simulation:started', state);
    logNetworkEvent(db, 'SIMULATION_STARTED', 'INFO', `Simulation started at ${state.config.speed}x speed.`, undefined, this.emitter ?? undefined);
    return state;
  }

  pause(db: Database.Database): SimulationState {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    const now = new Date().toISOString();
    db.prepare(`UPDATE simulation_sessions SET status = 'PAUSED', updated_at = ? WHERE id = 'MAIN'`).run(now);
    const state = this.getState(db);
    this.emitter?.('simulation:paused', state);
    return state;
  }

  resume(db: Database.Database): SimulationState {
    const now = new Date().toISOString();
    db.prepare(`UPDATE simulation_sessions SET status = 'RUNNING', updated_at = ? WHERE id = 'MAIN'`).run(now);
    this.scheduleLoop();
    const state = this.getState(db);
    this.emitter?.('simulation:resumed', state);
    return state;
  }

  step(db: Database.Database): SimulationState {
    const now = new Date().toISOString();
    db.prepare(`UPDATE simulation_sessions SET tick_count = tick_count + 1, updated_at = ? WHERE id = 'MAIN'`).run(now);

    const cfg = this.getConfig(db);
    const devices = getAllDevices(db);
    const links = getAllLinks(db);

    const cutoffIso = new Date(Date.now() - 90_000).toISOString();
    const recentTxns = db
      .prepare(`SELECT origin_device_id, gateway_id, route_path_json FROM transactions WHERE created_at >= ?`)
      .all(cutoffIso) as Array<{
      origin_device_id: string;
      gateway_id: string | null;
      route_path_json: string;
    }>;

    const txnTouchCounts = new Map<string, number>();
    for (const t of recentTxns) {
      txnTouchCounts.set(t.origin_device_id, (txnTouchCounts.get(t.origin_device_id) ?? 0) + 1);
      if (t.gateway_id) {
        txnTouchCounts.set(t.gateway_id, (txnTouchCounts.get(t.gateway_id) ?? 0) + 1);
      }
      try {
        const path = JSON.parse(t.route_path_json || '[]') as string[];
        for (const nodeId of path) {
          if (nodeId !== t.origin_device_id && nodeId !== t.gateway_id) {
            txnTouchCounts.set(nodeId, (txnTouchCounts.get(nodeId) ?? 0) + 1);
          }
        }
      } catch {
        // ignore malformed route json
      }
    }

    const activeLinksPerDevice = new Map<string, number>();
    for (const l of links) {
      if (!l.available || l.manualDisabled) continue;
      activeLinksPerDevice.set(l.sourceId, (activeLinksPerDevice.get(l.sourceId) ?? 0) + 1);
      activeLinksPerDevice.set(l.destinationId, (activeLinksPerDevice.get(l.destinationId) ?? 0) + 1);
    }

    const updateBatteryStmt = db.prepare(`UPDATE devices SET battery_level = ? WHERE id = ?`);
    const lowWarnings: Array<{ id: string; name: string; next: number; depleted: boolean }> = [];

    const drainTx = db.transaction(() => {
      for (const dev of devices) {
        if (!dev.isActive) continue;
        const drain = computeNodeTickBatteryDrain({
          device: dev,
          activeLinksCount: activeLinksPerDevice.get(dev.id) ?? 0,
          congestionFactor: cfg.congestionFactor,
          recentTxnsForNode: txnTouchCounts.get(dev.id) ?? 0,
          speed: cfg.speed,
        });
        if (drain <= 0) continue;

        const nextBattery = clampBattery(dev.battery - drain);
        updateBatteryStmt.run(nextBattery, dev.id);

        if (dev.battery >= 20 && nextBattery < 20 && nextBattery > 0) {
          lowWarnings.push({ id: dev.id, name: dev.displayName, next: nextBattery, depleted: false });
        } else if (dev.battery > 0 && nextBattery <= 0) {
          lowWarnings.push({ id: dev.id, name: dev.displayName, next: 0, depleted: true });
        }
      }
    });
    drainTx();

    for (const w of lowWarnings) {
      logNetworkEvent(
        db,
        w.depleted ? 'DEVICE_BATTERY_DEPLETED' : 'DEVICE_BATTERY_LOW',
        w.depleted ? 'ERROR' : 'WARNING',
        w.depleted
          ? `${w.name} (${w.id}) battery depleted (0%) — node moved offline.`
          : `${w.name} (${w.id}) battery critically low (${Math.round(w.next)}%).`,
        { deviceId: w.id },
        this.emitter ?? undefined
      );
    }

    recomputeTopology(db, cfg.congestionFactor);
    const state = this.getState(db);
    this.emitter?.('topology:updated', state);
    this.emitter?.('metrics:updated', calculateMetrics(db));
    return state;
  }

  rechargeBatteries(db: Database.Database, deviceId?: string): SimulationState {
    const now = new Date().toISOString();
    if (deviceId) {
      db.prepare(`UPDATE devices SET battery_level = 100, is_active = 1, last_seen_at = ? WHERE id = ?`).run(now, deviceId);
      logNetworkEvent(
        db,
        'DEVICE_BATTERY_RECHARGED',
        'SUCCESS',
        `Recharged battery on ${deviceId} to 100%.`,
        { deviceId },
        this.emitter ?? undefined
      );
    } else {
      db.prepare(`UPDATE devices SET battery_level = 100, is_active = 1, last_seen_at = ?`).run(now);
      logNetworkEvent(
        db,
        'FLEET_BATTERIES_RECHARGED',
        'SUCCESS',
        'Recharged all mesh node batteries to 100%.',
        undefined,
        this.emitter ?? undefined
      );
    }

    const cfg = this.getConfig(db);
    recomputeTopology(db, cfg.congestionFactor);
    const state = this.getState(db);
    this.emitter?.('topology:updated', state);
    this.emitter?.('metrics:updated', calculateMetrics(db));
    return state;
  }

  updateConfig(db: Database.Database, patch: Partial<SimulationConfig>): SimulationState {
    const current = this.getConfig(db);
    const next: SimulationConfig = { ...current, ...patch };
    const now = new Date().toISOString();

    db.prepare(`
      UPDATE simulation_configs
      SET speed = ?, routing_mode = ?, communication_mode = ?, hop_limit = ?,
          message_retry_limit = ?, message_expiry_ms = ?, congestion_factor = ?,
          seed = ?, drop_next_response = ?, topological_map_enabled = ?, updated_at = ?
      WHERE id = 'DEFAULT'
    `).run(
      next.speed,
      next.routingMode,
      next.communicationMode,
      next.hopLimit,
      next.messageRetryLimit,
      next.messageExpiryMs,
      next.congestionFactor,
      next.seed,
      next.dropNextResponse ? 1 : 0,
      next.topologicalMapEnabled ? 1 : 0,
      now
    );

    recomputeTopology(db, next.congestionFactor, next.topologicalMapEnabled);

    const sess = db.prepare(`SELECT status FROM simulation_sessions WHERE id = 'MAIN'`).get() as { status: string };
    if (sess.status === 'RUNNING' && patch.speed && patch.speed !== current.speed) {
      this.scheduleLoop();
    }

    if (patch.speed !== undefined && patch.speed !== current.speed) {
      logNetworkEvent(
        db,
        'SIMULATION_SPEED_CHANGED',
        'INFO',
        `Simulation playback speed set to ${next.speed}x.`,
        undefined,
        this.emitter ?? undefined
      );
    }

    if (patch.topologicalMapEnabled !== undefined && patch.topologicalMapEnabled !== current.topologicalMapEnabled) {
      logNetworkEvent(
        db,
        'TOPOLOGICAL_TERRAIN_TOGGLED',
        'INFO',
        `Topological map layer ${next.topologicalMapEnabled ? 'enabled (hills & vegetation attenuation active)' : 'disabled (clear line-of-sight RF)'}.`,
        undefined,
        this.emitter ?? undefined
      );
    }

    const state = this.getState(db);
    this.emitter?.('topology:updated', state);
    this.emitter?.('metrics:updated', calculateMetrics(db));
    return state;
  }

  loadScenario(db: Database.Database, scenarioId: string): SimulationState {
    applyScenario(db, scenarioId, this.emitter ?? undefined);
    const state = this.getState(db);
    this.emitter?.('topology:updated', state);
    this.emitter?.('metrics:updated', calculateMetrics(db));
    return state;
  }

  reset(db: Database.Database, fullReset = false): SimulationState {
    this.pause(db);
    if (fullReset) {
      seedDatabase(db, { forceReset: true });
    } else {
      applyScenario(db, 'SCN-05', this.emitter ?? undefined);
      db.prepare(`UPDATE simulation_sessions SET tick_count = 0, status = 'PAUSED', updated_at = ? WHERE id = 'MAIN'`).run(
        new Date().toISOString()
      );
    }
    const cfg = this.getConfig(db);
    recomputeTopology(db, cfg.congestionFactor);
    const state = this.getState(db);
    this.emitter?.('simulation:reset', state);
    this.emitter?.('metrics:updated', calculateMetrics(db));
    return state;
  }
}

export const simulationCoordinator = new SimulationCoordinator();
