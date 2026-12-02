import crypto from 'crypto';
import Database from 'better-sqlite3';
import {
  CalculatedMetrics,
  CommunicationMode,
  ModeMetricsSummary,
  RoutingMode,
  TrialComparisonRow,
} from '../../src/types/coopmesh.ts';
import { SIMULATED_DATA_DISCLAIMER } from '../config/constants.ts';
import { PREDEFINED_SCENARIOS } from '../db/seed.ts';
import { SeededRandom } from '../network/prng.ts';
import { resolveCommunicationRoute } from '../network/routingEngine.ts';
import { getAllDevices, getAllLinks, getTower, recomputeTopology } from '../network/topologyEngine.ts';

function computeMedian(nums: number[]): number {
  if (nums.length === 0) return 0;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

function summarizeModeTransactions(
  rows: Array<{
    status: string;
    actual_latency_ms: number | null;
    hop_count: number;
  }>,
  totalMsgAttempts: number,
  deliveredMsgs: number
): ModeMetricsSummary {
  const initiated = rows.length;
  const confirmed = rows.filter((r) => r.status === 'CONFIRMED').length;
  const pending = rows.filter((r) => r.status === 'PENDING').length;
  const failedOrNotSubmitted = rows.filter((r) => r.status === 'FAILED' || r.status === 'NOT_SUBMITTED' || r.status === 'EXPIRED').length;
  const latencies = rows.map((r) => r.actual_latency_ms).filter((v): v is number => typeof v === 'number' && v > 0);
  const hops = rows.filter((r) => r.status === 'CONFIRMED').map((r) => r.hop_count);

  return {
    initiated,
    confirmed,
    pending,
    failedOrNotSubmitted,
    successRate: initiated > 0 ? Number(((confirmed / initiated) * 100).toFixed(1)) : 0,
    avgCompletionMs: latencies.length > 0 ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : 0,
    avgHopCount: hops.length > 0 ? Number((hops.reduce((a, b) => a + b, 0) / hops.length).toFixed(2)) : 0,
    messageDeliveryRatio: totalMsgAttempts > 0 ? Number(((deliveredMsgs / totalMsgAttempts) * 100).toFixed(1)) : 0,
  };
}

export function calculateMetrics(db: Database.Database): CalculatedMetrics {
  const cfg = db.prepare(`SELECT routing_mode, hop_limit, congestion_factor FROM simulation_configs WHERE id = 'DEFAULT'`).get() as {
    routing_mode: RoutingMode;
    hop_limit: number;
    congestion_factor: number;
  };

  const tower = getTower(db);
  const devices = getAllDevices(db);
  const links = getAllLinks(db);

  const txns = db
    .prepare('SELECT id, mode, status, actual_latency_ms, hop_count FROM transactions')
    .all() as Array<{ id: string; mode: CommunicationMode; status: string; actual_latency_ms: number | null; hop_count: number }>;

  const messages = db.prepare('SELECT status, transaction_id FROM messages').all() as Array<{ status: string; transaction_id: string }>;
  const events = db.prepare('SELECT event_type FROM network_events').all() as Array<{ event_type: string }>;
  const fwdRows = db
    .prepare(`SELECT to_node_id, COUNT(*) as cnt FROM message_forwarding_history WHERE direction = 'REQUEST' AND status IN ('DELIVERED', 'RETRIED') GROUP BY to_node_id`)
    .all() as Array<{ to_node_id: string; cnt: number }>;

  const fwdCountMap = new Map<string, number>();
  for (const r of fwdRows) {
    fwdCountMap.set(r.to_node_id, r.cnt);
  }

  // Transaction KPIs
  const totalInitiated = txns.length;
  const confirmed = txns.filter((t) => t.status === 'CONFIRMED').length;
  const declined = txns.filter((t) => t.status === 'DECLINED').length;
  const pending = txns.filter((t) => t.status === 'PENDING').length;
  const failed = txns.filter((t) => t.status === 'FAILED' || t.status === 'EXPIRED').length;
  const notSubmitted = txns.filter((t) => t.status === 'NOT_SUBMITTED').length;
  const latencies = txns.map((t) => t.actual_latency_ms).filter((v): v is number => typeof v === 'number' && v > 0);

  const deliveredMsgs = messages.filter((m) => m.status === 'DELIVERED' || m.status === 'ACKNOWLEDGED').length;
  const msgDeliveryRatio = messages.length > 0 ? Number(((deliveredMsgs / messages.length) * 100).toFixed(1)) : 0;

  // Network & Coverage extension metrics
  const activeDevices = devices.filter((d) => d.isActive);
  const connectedDirectly = activeDevices.filter((d) => d.cellularState !== 'NONE' && (tower.isActive || d.manualCellularOverride !== 'AUTO'));
  const disconnectedFromTower = activeDevices.filter((d) => !connectedDirectly.includes(d));

  let reachableCooperatively = 0;
  for (const d of disconnectedFromTower) {
    const r = resolveCommunicationRoute({
      originDeviceId: d.id,
      communicationMode: 'COOPERATIVE',
      routingMode: cfg.routing_mode,
      devices,
      links,
      tower,
      hopLimit: cfg.hop_limit,
      congestionFactor: cfg.congestion_factor,
    });
    if (r.reachable) {
      reachableCooperatively++;
    }
  }

  const activeGateways = activeDevices.filter(
    (d) => d.gatewayCapable && d.gatewayEnabled && d.cellularState !== 'NONE' && (tower.isActive || d.manualCellularOverride !== 'AUTO')
  );
  const activeLinks = links.filter((l) => l.available && !l.manualDisabled);
  const failedLinks = links.filter((l) => !l.available || l.manualDisabled);

  const hopValues = txns.filter((t) => t.status === 'CONFIRMED').map((t) => t.hop_count);
  const routeFailureCount = events.filter((e) => e.event_type === 'ROUTE_FAILED').length;
  const routeRecoverySuccessCount = events.filter(
    (e) => e.event_type === 'ALTERNATIVE_ROUTE_SELECTED' || e.event_type === 'TRANSACTION_RECOVERED'
  ).length;

  const txnModeMap = new Map<string, CommunicationMode>();
  for (const t of txns) txnModeMap.set(t.id, t.mode);
  const convMsgs = messages.filter((m) => txnModeMap.get(m.transaction_id) === 'CONVENTIONAL');
  const coopMsgs = messages.filter((m) => txnModeMap.get(m.transaction_id) === 'COOPERATIVE');

  return {
    simulatedNotice: SIMULATED_DATA_DISCLAIMER,
    transactions: {
      totalInitiated,
      confirmed,
      declined,
      pending,
      failed,
      notSubmitted,
      successRate: totalInitiated > 0 ? Number(((confirmed / totalInitiated) * 100).toFixed(1)) : 0,
      avgCompletionMs: latencies.length > 0 ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : 0,
      medianCompletionMs: computeMedian(latencies),
      deliveryRate: msgDeliveryRatio,
    },
    network: {
      totalDevices: devices.length,
      activeDevices: activeDevices.length,
      connectedDirectly: connectedDirectly.length,
      disconnectedFromTower: disconnectedFromTower.length,
      relayCapableDevices: activeDevices.filter((d) => d.relayCapable && d.relayAvailable).length,
      activeGateways: activeGateways.length,
      activeLinks: activeLinks.length,
      failedLinks: failedLinks.length,
      reachableCooperatively: connectedDirectly.length + reachableCooperatively,
      networkAvailabilityPct:
        devices.length > 0 ? Number(((activeDevices.length / devices.length) * 100).toFixed(1)) : 0,
      messageDeliveryRatio: msgDeliveryRatio,
    },
    routing: {
      avgHopCount: hopValues.length > 0 ? Number((hopValues.reduce((a, b) => a + b, 0) / hopValues.length).toFixed(2)) : 0,
      maxHopCount: hopValues.length > 0 ? Math.max(...hopValues) : 0,
      routeFailureCount,
      routeRecoverySuccessCount,
      routeRecoveryRate:
        routeFailureCount > 0 ? Number(((Math.min(routeFailureCount, routeRecoverySuccessCount) / routeFailureCount) * 100).toFixed(1)) : 100,
    },
    coverageExtension: {
      directReachableCount: connectedDirectly.length,
      beyondDirectCount: disconnectedFromTower.length,
      cooperativeReachableCount: reachableCooperatively,
      extensionGainPct:
        disconnectedFromTower.length > 0
          ? Number(((reachableCooperatively / disconnectedFromTower.length) * 100).toFixed(1))
          : 0,
    },
    relayLoad: devices.map((d) => ({
      deviceId: d.id,
      displayName: d.displayName,
      forwardedMessages: fwdCountMap.get(d.id) ?? 0,
      batteryLevel: d.batteryLevel,
      dependentDevices: d.discoveredNeighbours.length,
    })),
    modeComparison: {
      conventional: summarizeModeTransactions(
        txns.filter((t) => t.mode === 'CONVENTIONAL'),
        convMsgs.length,
        convMsgs.filter((m) => m.status === 'DELIVERED' || m.status === 'ACKNOWLEDGED').length
      ),
      cooperative: summarizeModeTransactions(
        txns.filter((t) => t.mode === 'COOPERATIVE'),
        coopMsgs.length,
        coopMsgs.filter((m) => m.status === 'DELIVERED' || m.status === 'ACKNOWLEDGED').length
      ),
    },
  };
}

/**
 * Repeatable seeded trial evaluation comparing Conventional vs Cooperative modes
 * across the currently active topology without inventing synthetic metrics.
 */
export function runComparisonExperiment(
  db: Database.Database,
  params: { scenarioId: string; trialsCount: number; seed: number; routingMode: RoutingMode }
): TrialComparisonRow {
  const scenario = PREDEFINED_SCENARIOS.find((s) => s.id === params.scenarioId) ?? PREDEFINED_SCENARIOS[4];
  const cfg = db.prepare(`SELECT hop_limit, congestion_factor FROM simulation_configs WHERE id = 'DEFAULT'`).get() as {
    hop_limit: number;
    congestion_factor: number;
  };
  recomputeTopology(db, cfg.congestion_factor);
  const tower = getTower(db);
  const devices = getAllDevices(db);
  const links = getAllLinks(db);

  const activeDevices = devices.filter((d) => d.isActive && d.role !== 'GATEWAY');
  const rngConv = new SeededRandom(params.seed);
  const rngCoop = new SeededRandom(params.seed);

  const runModeTrials = (mode: CommunicationMode, rng: SeededRandom) => {
    let confirmed = 0;
    let failed = 0;
    let totalLatency = 0;
    let totalHops = 0;
    let delivered = 0;
    let routeFailures = 0;
    let recoveries = 0;
    let reachableBeyondDirect = 0;
    const beyondDirectDevices = activeDevices.filter(
      (d) => d.cellularState === 'NONE' || (!tower.isActive && d.manualCellularOverride === 'AUTO')
    );

    if (mode === 'COOPERATIVE') {
      for (const dev of beyondDirectDevices) {
        const r = resolveCommunicationRoute({
          originDeviceId: dev.id,
          communicationMode: 'COOPERATIVE',
          routingMode: params.routingMode,
          devices,
          links,
          tower,
          hopLimit: cfg.hop_limit,
          congestionFactor: cfg.congestion_factor,
        });
        if (r.reachable) reachableBeyondDirect++;
      }
    }

    const totalRuns = params.trialsCount * Math.max(1, activeDevices.length);
    for (let t = 0; t < params.trialsCount; t++) {
      for (const dev of activeDevices) {
        const route = resolveCommunicationRoute({
          originDeviceId: dev.id,
          communicationMode: mode,
          routingMode: params.routingMode,
          devices,
          links,
          tower,
          hopLimit: cfg.hop_limit,
          congestionFactor: cfg.congestion_factor,
        });

        if (!route.reachable) {
          failed++;
          rng.next(); // consume aligned RNG step
          continue;
        }

        // Simulate packet loss probability across hops
        let pathSuccessProb = mode === 'CONVENTIONAL' && dev.cellularState === 'WEAK' ? 0.72 : 0.96;
        if (route.hopCount > 0) {
          pathSuccessProb = Math.pow(0.95 - cfg.congestion_factor * 0.2, route.hopCount);
        }

        const roll = rng.next();
        if (roll <= pathSuccessProb) {
          confirmed++;
          delivered++;
          totalLatency += route.estimatedLatencyMs * 2 + 12;
          totalHops += route.hopCount;
        } else {
          routeFailures++;
          // Attempt alternative route recovery in cooperative mode
          if (mode === 'COOPERATIVE' && route.path.length > 2) {
            const alt = resolveCommunicationRoute({
              originDeviceId: dev.id,
              communicationMode: 'COOPERATIVE',
              routingMode: params.routingMode,
              devices,
              links,
              tower,
              hopLimit: cfg.hop_limit,
              congestionFactor: cfg.congestion_factor,
              excludeDeviceIds: new Set([route.path[1]]),
            });
            if (alt.reachable) {
              recoveries++;
              confirmed++;
              delivered++;
              totalLatency += alt.estimatedLatencyMs * 2 + 45;
              totalHops += alt.hopCount;
              continue;
            }
          }
          failed++;
        }
      }
    }

    const coverageExtensionPct =
      beyondDirectDevices.length > 0 ? Number(((reachableBeyondDirect / beyondDirectDevices.length) * 100).toFixed(1)) : 0;
    const routeRecoveryRate =
      routeFailures > 0 ? Number(((recoveries / routeFailures) * 100).toFixed(1)) : 100;

    return {
      initiated: totalRuns,
      confirmed,
      pending: 0,
      failedOrNotSubmitted: failed,
      successRate: totalRuns > 0 ? Number(((confirmed / totalRuns) * 100).toFixed(1)) : 0,
      avgCompletionMs: confirmed > 0 ? Math.round(totalLatency / confirmed) : 0,
      avgHopCount: confirmed > 0 ? Number((totalHops / confirmed).toFixed(2)) : 0,
      messageDeliveryRatio: totalRuns > 0 ? Number(((delivered / totalRuns) * 100).toFixed(1)) : 0,
      coverageExtensionPct,
      routeRecoveryRate,
    };
  };

  const conv = runModeTrials('CONVENTIONAL', rngConv);
  const coop = runModeTrials('COOPERATIVE', rngCoop);
  const now = new Date().toISOString();
  const id = `CMP-${crypto.randomUUID().slice(0, 8)}`;

  db.prepare(`
    INSERT INTO performance_metrics (id, scenario_id, scenario_title, seed, trials_count, conventional_json, cooperative_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, scenario.id, scenario.title, params.seed, params.trialsCount, JSON.stringify(conv), JSON.stringify(coop), now);

  return {
    id,
    scenarioId: scenario.id,
    scenarioTitle: scenario.title,
    seed: params.seed,
    trialsCount: params.trialsCount,
    conventional: conv,
    cooperative: coop,
    createdAt: now,
  };
}
