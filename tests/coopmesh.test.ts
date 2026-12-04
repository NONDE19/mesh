import { beforeEach, describe, expect, it } from 'vitest';
import { calculateMetrics, runComparisonExperiment } from '../server/analytics/analyticsService.ts';
import { createDatabase } from '../server/db/database.ts';
import { PREDEFINED_SCENARIOS, seedDatabase } from '../server/db/seed.ts';
import { processFinancialTransactionOnServer } from '../server/finance/transactionServer.ts';
import { deleteAccountTransaction } from '../server/finance/transactionDeletion.ts';
import { findDemoUser } from '../server/routes/authRoutes.ts';
import {
  dispatchTransactionThroughNetwork,
  recoverOrRetryTransaction,
} from '../server/network/forwardingEngine.ts';
import {
  findShortestHopRouteBFS,
  findWeightedRouteDijkstra,
} from '../server/network/routingEngine.ts';
import {
  calculateDistance,
  evaluateCellularCoverage,
  getAllDevices,
  getAllLinks,
  getTower,
  recomputeTopology,
} from '../server/network/topologyEngine.ts';
import { applyScenario } from '../server/simulation/scenarioEngine.ts';
import { simulationCoordinator } from '../server/simulation/simulationEngine.ts';
import {
  classifyLatencyRating,
  computeLinkTelemetrySummary,
  estimateSignalDbm,
  filterMeshLinksForGraph,
} from '../src/components/MeshLinkGraphPanel.tsx';
import {
  calculateAvailableMeshCapacityKbps,
  computeWindowThroughputMetrics,
} from '../src/components/MeshThroughputChart.tsx';
import { computeTransactionDensityPoints } from '../src/components/TransactionHeatmapOverlay.tsx';
import {
  classifyAnimationPhase,
  computePacketCoordinates,
  easeInOutCubic,
  formatHopExplanation,
} from '../src/utils/simulationAnimation.ts';
import {
  computeOrthogonalChannelPlan,
  detectFrequencyCollisions,
} from '../src/utils/collisionDetection.ts';
import {
  classifyBatteryHealth,
  computeActivityIntensity,
  computeNodeTickBatteryDrain,
} from '../src/utils/batterySimulation.ts';
import { normalizeDeviceBattery } from '../src/context/SimulationContext.tsx';
import {
  DEFAULT_TERRAIN_ZONES,
  evaluateLinkTerrainImpact,
} from '../src/utils/topologicalTerrain.ts';
import {
  buildActiveSignalFlows,
  evaluateSignalTransferFrames,
  summarizeSignalTransfers,
} from '../src/utils/signalTransfers.ts';
import type { MessageForwardingStep, TransactionRecord } from '../src/types/coopmesh.ts';

describe('CoopMesh Core Simulation, Routing & Financial Integrity Tests', () => {
  let db: ReturnType<typeof createDatabase>;

  beforeEach(() => {
    db = createDatabase(':memory:');
    seedDatabase(db);
    recomputeTopology(db, 0);
  });

  it('uses CoopMesh branding for the seeded administrator and migrates legacy branding', () => {
    const getAdminName = () =>
      (db.prepare("SELECT full_name FROM users WHERE id = 'USR-ADMIN'").get() as { full_name: string }).full_name;
    const getCustomerName = (id: string) =>
      (db.prepare('SELECT full_name FROM users WHERE id = ?').get(id) as { full_name: string }).full_name;

    expect(getAdminName()).toBe('CoopMesh Administrator');
    expect(getCustomerName('USR-CUST-1')).toBe('Chanda Mwenya');
    expect(getCustomerName('USR-CUST-2')).toBe('Mwansa Mwape');
    db.prepare("UPDATE users SET full_name = 'LinkForge' WHERE id = 'USR-ADMIN'").run();
    db.prepare("UPDATE users SET full_name = 'Chanda Tembo' WHERE id = 'USR-CUST-1'").run();
    db.prepare("UPDATE users SET full_name = 'Mwansa Zulu' WHERE id = 'USR-CUST-2'").run();

    seedDatabase(db);

    expect(getAdminName()).toBe('CoopMesh Administrator');
    expect(getCustomerName('USR-CUST-1')).toBe('Chanda Mwenya');
    expect(getCustomerName('USR-CUST-2')).toBe('Mwansa Mwape');
  });

  it("uses Chanda Mwenya's customer account as the default customer demo login", () => {
    expect(findDemoUser(db, 'CUSTOMER')).toMatchObject({
      id: 'USR-CUST-1',
      full_name: 'Chanda Mwenya',
    });
  });

  it('limits production demo login to the seeded customer and network operator accounts', () => {
    expect(findDemoUser(db, 'CUSTOMER', true)).toMatchObject({
      id: 'USR-CUST-1',
      full_name: 'Chanda Mwenya',
      role: 'CUSTOMER',
    });
    expect(findDemoUser(db, 'OPERATOR', true)).toMatchObject({
      id: 'USR-OP-1',
      full_name: 'Thandiwe Banda (Analyst)',
      role: 'OPERATOR',
    });
    expect(findDemoUser(db, 'ADMIN', true)).toBeUndefined();
    expect(findDemoUser(db, 'AGENT', true)).toBeUndefined();
  });

  it('1. Calculates Euclidean cellular coverage zones accurately (Strong, Weak, None, Outage)', () => {
    const tower = { x: 650, y: 320, coverageRadius: 260, isActive: true };
    expect(calculateDistance(0, 0, 3, 4)).toBe(5);

    const strong = evaluateCellularCoverage({ x: 700, y: 320, isActive: true, manualCellularOverride: 'AUTO' }, tower);
    expect(strong.state).toBe('STRONG');

    const weak = evaluateCellularCoverage({ x: 850, y: 320, isActive: true, manualCellularOverride: 'AUTO' }, tower);
    expect(weak.state).toBe('WEAK');

    const none = evaluateCellularCoverage({ x: 170, y: 320, isActive: true, manualCellularOverride: 'AUTO' }, tower);
    expect(none.state).toBe('NONE');

    const outage = evaluateCellularCoverage(
      { x: 650, y: 320, isActive: true, manualCellularOverride: 'AUTO' },
      { ...tower, isActive: false }
    );
    expect(outage.state).toBe('NONE');
  });

  it('2. Discovers D2D neighbours for active devices within range and excludes offline devices', () => {
    const devices = getAllDevices(db);
    const agent = devices.find((d) => d.id === 'DEV-AGENT-A')!;
    expect(agent.cellularState).toBe('NONE');
    expect(agent.discoveredNeighbours).toContain('DEV-RELAY-C');

    // Disable Relay C and verify links exclude it
    db.prepare(`UPDATE devices SET is_active = 0 WHERE id = 'DEV-RELAY-C'`).run();
    recomputeTopology(db);
    const linksAfter = getAllLinks(db);
    expect(linksAfter.some((l) => l.sourceId === 'DEV-RELAY-C' || l.destinationId === 'DEV-RELAY-C')).toBe(false);
  });

  it('3. Computes BFS shortest-hop and Dijkstra weighted routes accurately', () => {
    const tower = getTower(db);
    const devices = getAllDevices(db);
    const links = getAllLinks(db);

    const bfs = findShortestHopRouteBFS('DEV-AGENT-A', devices, links, tower, 6);
    expect(bfs.reachable).toBe(true);
    expect(bfs.hopCount).toBeGreaterThanOrEqual(2);
    expect(['DEV-GW-E', 'DEV-GW-F']).toContain(bfs.targetGatewayId);

    const dijkstra = findWeightedRouteDijkstra('DEV-AGENT-A', devices, links, tower, 6, 0);
    expect(dijkstra.reachable).toBe(true);
    expect(dijkstra.totalCost).toBeLessThan(Infinity);
  });

  it('4. Conventional mode fails truthfully when Agent A is outside cellular coverage', () => {
    const result = dispatchTransactionThroughNetwork(db, {
      idempotencyKey: 'KEY-CONV-FAIL-1',
      originDeviceId: 'DEV-AGENT-A',
      originUserId: 'USR-AGENT-1',
      type: 'CASH_DEPOSIT',
      amount: 50,
      counterpartyUserId: 'USR-CUST-1',
      mode: 'CONVENTIONAL',
    });

    expect(result.transaction.status).toBe('NOT_SUBMITTED');
    const wallet = db.prepare(`SELECT balance FROM wallets WHERE user_id = 'USR-CUST-1'`).get() as { balance: number };
    const agentFloat = db.prepare(`SELECT float_balance FROM agent_floats WHERE user_id = 'USR-AGENT-1'`).get() as { float_balance: number };
    expect(wallet.balance).toBe(500);
    expect(agentFloat.float_balance).toBe(5000);
  });

  it('5. Cooperative mode completes multi-hop withdrawal and updates wallet & float atomically', () => {
    const result = dispatchTransactionThroughNetwork(db, {
      idempotencyKey: 'KEY-COOP-WD-1',
      originDeviceId: 'DEV-AGENT-A',
      originUserId: 'USR-CUST-1',
      type: 'CASH_WITHDRAWAL',
      amount: 100,
      counterpartyUserId: 'USR-AGENT-1',
      mode: 'COOPERATIVE',
    });

    expect(result.transaction.status).toBe('CONFIRMED');
    expect(result.transaction.hopCount).toBeGreaterThanOrEqual(2);
    expect(result.steps.some((s) => s.direction === 'REQUEST')).toBe(true);
    expect(result.steps.some((s) => s.direction === 'RESPONSE')).toBe(true);

    const custWallet = db.prepare(`SELECT balance FROM wallets WHERE user_id = 'USR-CUST-1'`).get() as { balance: number };
    const agentFloat = db.prepare(`SELECT float_balance FROM agent_floats WHERE user_id = 'USR-AGENT-1'`).get() as { float_balance: number };
    expect(custWallet.balance).toBe(400);
    expect(agentFloat.float_balance).toBe(5100);
  });

  it('6. Single-hop relay and alternate route selection on relay & gateway failures', () => {
    // Scenario 4: Single-hop
    applyScenario(db, 'SCN-04');
    const singleHop = dispatchTransactionThroughNetwork(db, {
      idempotencyKey: 'KEY-SH-1',
      originDeviceId: 'DEV-AGENT-A',
      originUserId: 'USR-AGENT-1',
      type: 'CASH_DEPOSIT',
      amount: 50,
      counterpartyUserId: 'USR-CUST-1',
      mode: 'COOPERATIVE',
    });
    expect(singleHop.transaction.status).toBe('CONFIRMED');
    expect(singleHop.transaction.hopCount).toBe(1);

    // Scenario 7: Relay C is offline before dispatch; route via Relay D -> Gateway F
    applyScenario(db, 'SCN-07');
    const relayRecovery = dispatchTransactionThroughNetwork(db, {
      idempotencyKey: 'KEY-RF-1',
      originDeviceId: 'DEV-AGENT-A',
      originUserId: 'USR-CUST-1',
      type: 'CASH_WITHDRAWAL',
      amount: 25,
      counterpartyUserId: 'USR-AGENT-1',
      mode: 'COOPERATIVE',
    });
    expect(relayRecovery.transaction.status).toBe('CONFIRMED');
    expect(relayRecovery.transaction.routePath).not.toContain('DEV-RELAY-C');

    // Scenario 8: Gateway E failure -> fails over to Gateway F
    applyScenario(db, 'SCN-08');
    db.prepare("UPDATE simulation_configs SET seed = 23 WHERE id = 'DEFAULT'").run();
    expect(getAllDevices(db).find((device) => device.id === 'DEV-GW-F')?.cellularState).toBe('WEAK');
    const gwRecovery = dispatchTransactionThroughNetwork(db, {
      idempotencyKey: 'KEY-GF-1',
      originDeviceId: 'DEV-AGENT-A',
      originUserId: 'USR-CUST-1',
      type: 'CASH_WITHDRAWAL',
      amount: 25,
      counterpartyUserId: 'USR-AGENT-1',
      mode: 'COOPERATIVE',
    });
    expect(gwRecovery.transaction.status).toBe('CONFIRMED');
    expect(gwRecovery.transaction.gatewayId).toBe('DEV-GW-F');
    expect(gwRecovery.transaction.routePath).not.toContain('DEV-GW-E');
    expect(gwRecovery.steps.some((step) => step.note.includes('retransmission'))).toBe(true);
  });

  it('uses valid agent cash deposits for the guided multi-hop and alternate-route demos', () => {
    applyScenario(db, 'SCN-05');
    const multiHop = dispatchTransactionThroughNetwork(db, {
      idempotencyKey: 'KEY-DEMO-MULTI-HOP-DEPOSIT',
      originDeviceId: 'DEV-AGENT-A',
      originUserId: 'USR-AGENT-1',
      type: 'CASH_DEPOSIT',
      amount: 50,
      counterpartyUserId: 'USR-CUST-1',
      mode: 'COOPERATIVE',
    });

    expect(multiHop.transaction.status).toBe('CONFIRMED');
    expect(multiHop.transaction.routePath).toEqual(['DEV-AGENT-A', 'DEV-RELAY-C', 'DEV-GW-E']);
    expect(multiHop.transaction.gatewayId).toBe('DEV-GW-E');

    applyScenario(db, 'SCN-07');
    const recoveredRoute = dispatchTransactionThroughNetwork(db, {
      idempotencyKey: 'KEY-DEMO-RECOVERY-DEPOSIT',
      originDeviceId: 'DEV-AGENT-A',
      originUserId: 'USR-AGENT-1',
      type: 'CASH_DEPOSIT',
      amount: 50,
      counterpartyUserId: 'USR-CUST-1',
      mode: 'COOPERATIVE',
    });

    expect(recoveredRoute.transaction.status).toBe('CONFIRMED');
    expect(recoveredRoute.transaction.routePath).not.toContain('DEV-RELAY-C');
    expect(recoveredRoute.transaction.routePath).toContain('DEV-RELAY-D');
    expect(recoveredRoute.transaction.gatewayId).toBe('DEV-GW-F');
  });

  it('7. Prevents duplicate processing and recovers lost response (PENDING -> CONFIRMED) idempotently', () => {
    const pendingRes = dispatchTransactionThroughNetwork(db, {
      idempotencyKey: 'KEY-LOST-RESP-1',
      originDeviceId: 'DEV-AGENT-A',
      originUserId: 'USR-AGENT-1',
      type: 'CASH_DEPOSIT',
      amount: 100,
      counterpartyUserId: 'USR-CUST-1',
      mode: 'COOPERATIVE',
      simulateLostResponse: true,
    });

    expect(pendingRes.transaction.status).toBe('PENDING');

    // Capture every live forwarding event emitted during recovery.
    const emittedRecoverySteps: MessageForwardingStep[] = [];

    // Recover status via retry using same transaction ID.
    const recovered = recoverOrRetryTransaction(
      db,
      pendingRes.transaction.id,
      { mode: 'COOPERATIVE' },
      (event, payload) => {
        if (event === 'message:forwarded') {
          emittedRecoverySteps.push(payload as MessageForwardingStep);
        }
      }
    );

    expect(recovered.transaction.status).toBe('CONFIRMED');
    expect(recovered.recovered).toBe(true);
    // Verify the recovered RESPONSE follows the complete server-to-agent route.
    const recoverySteps = recovered.steps
      .filter((step) => step.direction === 'RESPONSE' && step.messageId.startsWith('MSG-REC-'))
      .sort((a, b) => a.stepOrder - b.stepOrder);

    expect(recoverySteps.length).toBeGreaterThanOrEqual(3);

    // Every persisted recovery hop must also be emitted exactly once and in order.
    expect(emittedRecoverySteps).toHaveLength(recoverySteps.length);
    expect(emittedRecoverySteps.map((step) => step.id)).toEqual(
      recoverySteps.map((step) => step.id)
    );

    const recoveryMessageIds = new Set(recoverySteps.map((step) => step.messageId));
    expect(recoveryMessageIds.size).toBe(1);

    expect(recoverySteps[0].fromNodeId).toBe('SRV-TXN');
    expect(recoverySteps[0].toNodeId).toBe(recovered.transaction.gatewayId);
    expect(recoverySteps[recoverySteps.length - 1].toNodeId).toBe('DEV-AGENT-A');

    // Confirm that at least one relay participates in the return journey.
    const recoveryIntermediateNodes = recoverySteps
      .slice(0, -1)
      .map((step) => step.toNodeId);

    expect(
      recoveryIntermediateNodes.some((nodeId) => nodeId.startsWith('DEV-RELAY-'))
    ).toBe(true);

    // Verify delivery status and continuity between consecutive hops.
    for (let i = 0; i < recoverySteps.length; i++) {
      expect(recoverySteps[i].status).toBe('DELIVERED');

      if (i < recoverySteps.length - 1) {
        expect(recoverySteps[i].toNodeId).toBe(recoverySteps[i + 1].fromNodeId);
        expect(recoverySteps[i + 1].stepOrder).toBe(recoverySteps[i].stepOrder + 1);
      }
    }

    // Submit identical idempotency key again -> must NOT debit/credit a second time
    const duplicate = dispatchTransactionThroughNetwork(db, {
      idempotencyKey: 'KEY-LOST-RESP-1',
      originDeviceId: 'DEV-AGENT-A',
      originUserId: 'USR-AGENT-1',
      type: 'CASH_DEPOSIT',
      amount: 100,
      counterpartyUserId: 'USR-CUST-1',
      mode: 'COOPERATIVE',
    });
    expect(duplicate.duplicatePrevented).toBe(true);
    expect(duplicate.transaction.duplicateAttempts).toBeGreaterThanOrEqual(1);

    const custWallet = db.prepare(`SELECT balance FROM wallets WHERE user_id = 'USR-CUST-1'`).get() as { balance: number };
    const agentFloat = db.prepare(`SELECT float_balance FROM agent_floats WHERE user_id = 'USR-AGENT-1'`).get() as { float_balance: number };
    expect(custWallet.balance).toBe(600); // 500 + 100 once
    expect(agentFloat.float_balance).toBe(4900); // 5000 - 100 once
  });

  it('8. Rejects insufficient funds, insufficient float, and invalid/negative amounts', () => {
    const lowBalance = dispatchTransactionThroughNetwork(db, {
      idempotencyKey: 'KEY-LOW-BAL',
      originDeviceId: 'DEV-CUST-G',
      originUserId: 'USR-CUST-2',
      type: 'C2C_TRANSFER',
      amount: 9999,
      counterpartyUserId: 'USR-CUST-1',
      mode: 'COOPERATIVE',
    });
    expect(lowBalance.transaction.status).toBe('DECLINED');

    const lowFloat = dispatchTransactionThroughNetwork(db, {
      idempotencyKey: 'KEY-LOW-FLT',
      originDeviceId: 'DEV-AGENT-A',
      originUserId: 'USR-AGENT-1',
      type: 'CASH_DEPOSIT',
      amount: 12000,
      counterpartyUserId: 'USR-CUST-1',
      mode: 'COOPERATIVE',
    });
    expect(lowFloat.transaction.status).toBe('DECLINED');

    expect(() =>
      dispatchTransactionThroughNetwork(db, {
        idempotencyKey: 'KEY-NEG-AMT',
        originDeviceId: 'DEV-CUST-G',
        originUserId: 'USR-CUST-2',
        type: 'C2C_TRANSFER',
        amount: -50,
        counterpartyUserId: 'USR-CUST-1',
        mode: 'COOPERATIVE',
      })
    ).toThrow();

    const zeroAmt = dispatchTransactionThroughNetwork(db, {
      idempotencyKey: 'KEY-ZERO-AMT',
      originDeviceId: 'DEV-CUST-G',
      originUserId: 'USR-CUST-2',
      type: 'C2C_TRANSFER',
      amount: 0,
      counterpartyUserId: 'USR-CUST-1',
      mode: 'COOPERATIVE',
    });
    expect(zeroAmt.transaction.status).toBe('DECLINED');
  });

  it('9. Applies all 14 scenarios and calculates repeatable comparison analytics', () => {
    for (const s of PREDEFINED_SCENARIOS) {
      const applied = applyScenario(db, s.id);
      expect(applied.scenarioId).toBe(s.id);
    }

    applyScenario(db, 'SCN-05');
    const trial1 = runComparisonExperiment(db, {
      scenarioId: 'SCN-05',
      trialsCount: 10,
      seed: 2026,
      routingMode: 'BFS_SHORTEST_HOP',
    });
    const trial2 = runComparisonExperiment(db, {
      scenarioId: 'SCN-05',
      trialsCount: 10,
      seed: 2026,
      routingMode: 'BFS_SHORTEST_HOP',
    });

    expect(trial1.cooperative.successRate).toBeGreaterThan(trial1.conventional.successRate);
    expect(trial1.cooperative.successRate).toBe(trial2.cooperative.successRate);

    const overview = calculateMetrics(db);
    expect(overview.network.totalDevices).toBe(8);
    expect(overview.coverageExtension.cooperativeReachableCount).toBeGreaterThan(0);
  });

  it('10. Computes D3 transaction density points and identifies relay/origin hotspots accurately', () => {
    const devices = getAllDevices(db);
    const now = new Date().toISOString();
    const txns: TransactionRecord[] = [
      {
        id: 'TXN-H1',
        idempotencyKey: 'KEY-H1',
        originDeviceId: 'DEV-AGENT-A',
        originUserId: 'USR-AGENT-1',
        type: 'CASH_WITHDRAWAL',
        amount: 50,
        counterpartyUserId: 'USR-CUST-1',
        counterpartyAccount: null,
        mode: 'COOPERATIVE',
        routingMode: 'BFS_SHORTEST_HOP',
        status: 'CONFIRMED',
        routePath: ['DEV-AGENT-A', 'DEV-RELAY-C', 'DEV-GW-E'],
        responsePath: ['DEV-GW-E', 'DEV-RELAY-C', 'DEV-AGENT-A'],
        hopCount: 2,
        gatewayId: 'DEV-GW-E',
        estimatedLatencyMs: 60,
        actualLatencyMs: 64,
        serverProcessingMs: 12,
        retryCount: 0,
        failureReason: null,
        duplicateAttempts: 0,
        responseInterrupted: false,
        createdAt: now,
        updatedAt: now,
        completedAt: now,
      },
      {
        id: 'TXN-H2',
        idempotencyKey: 'KEY-H2',
        originDeviceId: 'DEV-CUST-B',
        originUserId: 'USR-CUST-1',
        type: 'C2C_TRANSFER',
        amount: 30,
        counterpartyUserId: 'USR-CUST-2',
        counterpartyAccount: null,
        mode: 'COOPERATIVE',
        routingMode: 'BFS_SHORTEST_HOP',
        status: 'CONFIRMED',
        routePath: ['DEV-CUST-B', 'DEV-RELAY-C', 'DEV-GW-E'],
        responsePath: ['DEV-GW-E', 'DEV-RELAY-C', 'DEV-CUST-B'],
        hopCount: 2,
        gatewayId: 'DEV-GW-E',
        estimatedLatencyMs: 60,
        actualLatencyMs: 62,
        serverProcessingMs: 10,
        retryCount: 0,
        failureReason: null,
        duplicateAttempts: 0,
        responseInterrupted: false,
        createdAt: now,
        updatedAt: now,
        completedAt: now,
      },
    ];

    const allPath = computeTransactionDensityPoints(txns, devices, 'ALL_PATH');
    expect(allPath.totalSamples).toBe(6);
    expect(allPath.hotspotHits).toBe(2);

    const originOnly = computeTransactionDensityPoints(txns, devices, 'ORIGIN_ONLY');
    expect(originOnly.totalSamples).toBe(2);
    expect(originOnly.points.every((p) => p.weight === 1.25)).toBe(true);

    const relayHotspots = computeTransactionDensityPoints(txns, devices, 'RELAY_HOTSPOTS');
    expect(relayHotspots.totalSamples).toBe(4);
    expect(relayHotspots.hotspotHits).toBe(2);
  });

  it('11. Computes mesh throughput kbps, hop-packets, and available link capacity over time windows', () => {
    const links = getAllLinks(db);
    const baselineCapacity = calculateAvailableMeshCapacityKbps(links, 0);
    const congestedCapacity = calculateAvailableMeshCapacityKbps(links, 0.8);
    expect(baselineCapacity).toBeGreaterThan(0);
    expect(congestedCapacity).toBeLessThan(baselineCapacity);

    const nowMs = Date.now();
    const recentIso = new Date(nowMs - 2000).toISOString();
    const staleIso = new Date(nowMs - 30_000).toISOString();

    const sampleTxns: TransactionRecord[] = [
      {
        id: 'TXN-TP-1',
        idempotencyKey: 'KEY-TP-1',
        originDeviceId: 'DEV-AGENT-A',
        originUserId: 'USR-AGENT-1',
        type: 'CASH_WITHDRAWAL',
        amount: 50,
        counterpartyUserId: 'USR-CUST-1',
        counterpartyAccount: null,
        mode: 'COOPERATIVE',
        routingMode: 'BFS_SHORTEST_HOP',
        status: 'CONFIRMED',
        routePath: ['DEV-AGENT-A', 'DEV-RELAY-C', 'DEV-GW-E'],
        responsePath: ['DEV-GW-E', 'DEV-RELAY-C', 'DEV-AGENT-A'],
        hopCount: 2,
        gatewayId: 'DEV-GW-E',
        estimatedLatencyMs: 60,
        actualLatencyMs: 62,
        serverProcessingMs: 10,
        retryCount: 0,
        failureReason: null,
        duplicateAttempts: 0,
        responseInterrupted: false,
        createdAt: recentIso,
        updatedAt: recentIso,
        completedAt: recentIso,
      },
      {
        id: 'TXN-TP-OLD',
        idempotencyKey: 'KEY-TP-OLD',
        originDeviceId: 'DEV-AGENT-A',
        originUserId: 'USR-AGENT-1',
        type: 'CASH_DEPOSIT',
        amount: 20,
        counterpartyUserId: 'USR-CUST-1',
        counterpartyAccount: null,
        mode: 'COOPERATIVE',
        routingMode: 'BFS_SHORTEST_HOP',
        status: 'CONFIRMED',
        routePath: ['DEV-AGENT-A', 'DEV-RELAY-C', 'DEV-GW-E'],
        responsePath: ['DEV-GW-E', 'DEV-RELAY-C', 'DEV-AGENT-A'],
        hopCount: 2,
        gatewayId: 'DEV-GW-E',
        estimatedLatencyMs: 60,
        actualLatencyMs: 60,
        serverProcessingMs: 10,
        retryCount: 0,
        failureReason: null,
        duplicateAttempts: 0,
        responseInterrupted: false,
        createdAt: staleIso,
        updatedAt: staleIso,
        completedAt: staleIso,
      },
    ];

    const metrics = computeWindowThroughputMetrics(sampleTxns, links, 0, nowMs);
    expect(metrics.txnsInWindow).toBe(1);
    expect(metrics.hopPackets).toBe(4); // 2 hops * 2 (request + response)
    expect(metrics.actualKbps).toBeGreaterThan(0);
    expect(metrics.capacityKbps).toBe(baselineCapacity);
  });

  it('12. Supports fractional 0.5x and accelerated 1x, 2x, 5x simulation playback speeds', () => {
    for (const speed of [0.5, 1, 2, 5] as const) {
      const updated = simulationCoordinator.updateConfig(db, { speed });
      expect(updated.config.speed).toBe(speed);
      const reread = simulationCoordinator.getState(db);
      expect(reread.config.speed).toBe(speed);
    }

    const speedEvents = db
      .prepare(`SELECT description FROM network_events WHERE event_type = 'SIMULATION_SPEED_CHANGED' ORDER BY created_at DESC`)
      .all() as Array<{ description: string }>;
    expect(speedEvents.length).toBe(4);
    expect(speedEvents.some((e) => e.description.includes('0.5x'))).toBe(true);
    expect(speedEvents.some((e) => e.description.includes('5x'))).toBe(true);
  });

  it('13. Populates grid presets for High Traffic Market Day, Sparse Village Morning, and Network Outage Simulation', () => {
    expect(PREDEFINED_SCENARIOS.length).toBeGreaterThanOrEqual(17);

    // SCN-15: High Traffic Market Day
    const market = applyScenario(db, 'SCN-15');
    expect(market.title).toBe('High Traffic Market Day');
    const marketCfg = db.prepare(`SELECT congestion_factor, routing_mode FROM simulation_configs WHERE id = 'DEFAULT'`).get() as {
      congestion_factor: number;
      routing_mode: string;
    };
    expect(marketCfg.congestion_factor).toBeCloseTo(0.35);
    expect(marketCfg.routing_mode).toBe('DIJKSTRA_WEIGHTED');
    expect(getAllDevices(db).every((d) => d.isActive)).toBe(true);

    // SCN-16: Sparse Village Morning
    const village = applyScenario(db, 'SCN-16');
    expect(village.title).toBe('Sparse Village Morning');
    const relayH = getAllDevices(db).find((d) => d.id === 'DEV-RELAY-H')!;
    expect(relayH.isActive).toBe(false);

    // SCN-17: Network Outage Simulation
    const outage = applyScenario(db, 'SCN-17');
    expect(outage.title).toBe('Network Outage Simulation');
    expect(getTower(db).isActive).toBe(false);
    const devicesOutage = getAllDevices(db);
    expect(devicesOutage.find((d) => d.id === 'DEV-RELAY-C')!.isActive).toBe(false);
    expect(devicesOutage.find((d) => d.id === 'DEV-GW-E')!.isActive).toBe(false);
  });

  it('14. Filters mesh graph links and calculates latency ratings and RSSI signal metrics accurately', () => {
    const devices = getAllDevices(db);
    const links = getAllLinks(db);

    const activeLinks = filterMeshLinksForGraph(links, devices, 'ALL_ACTIVE');
    const agentLinks = filterMeshLinksForGraph(links, devices, 'AGENT_LINKS');
    expect(activeLinks.length).toBeGreaterThan(0);
    expect(agentLinks.length).toBeGreaterThan(0);
    expect(agentLinks.length).toBeLessThanOrEqual(activeLinks.length);

    const summary = computeLinkTelemetrySummary(links);
    expect(summary.activeCount).toBe(activeLinks.length);
    expect(summary.avgLatencyMs).toBeGreaterThan(0);
    expect(summary.avgSignalPct).toBeGreaterThan(0);

    expect(classifyLatencyRating(25)).toBe('Low');
    expect(classifyLatencyRating(55)).toBe('Moderate');
    expect(classifyLatencyRating(95)).toBe('Elevated');
    expect(estimateSignalDbm(100)).toBe(-48);
    expect(estimateSignalDbm(0)).toBe(-96);
  });

  it('15. Computes eased packet animation coordinates, phases, and clear hop narratives', () => {
    const devices = getAllDevices(db);
    expect(easeInOutCubic(0)).toBe(0);
    expect(easeInOutCubic(0.5)).toBe(0.5);
    expect(easeInOutCubic(1)).toBe(1);

    const coords = computePacketCoordinates({ x: 100, y: 200 }, { x: 300, y: 200 }, 0.5);
    expect(coords.x).toBe(200);
    expect(coords.y).toBe(200);
    expect(coords.trailX).toBeLessThan(coords.x);

    const relayStep: MessageForwardingStep = {
      id: 'STEP-1',
      messageId: 'MSG-1',
      transactionId: 'TXN-ANIM-1',
      direction: 'REQUEST',
      stepOrder: 1,
      fromNodeId: 'DEV-AGENT-A',
      toNodeId: 'DEV-RELAY-C',
      status: 'DELIVERED',
      latencyMs: 24,
      note: 'D2D hop',
      timestamp: new Date().toISOString(),
    };
    const serverStep: MessageForwardingStep = {
      ...relayStep,
      id: 'STEP-2',
      stepOrder: 2,
      fromNodeId: 'DEV-GW-E',
      toNodeId: 'SRV-TXN',
      latencyMs: 36,
    };
    const failedStep: MessageForwardingStep = {
      ...relayStep,
      id: 'STEP-3',
      direction: 'RESPONSE',
      stepOrder: 3,
      fromNodeId: 'DEV-RELAY-C',
      toNodeId: 'DEV-AGENT-A',
      status: 'FAILED',
      note: 'Link dropped',
    };

    expect(classifyAnimationPhase(relayStep, null)).toBe('TRANSMITTING_REQUEST');
    expect(classifyAnimationPhase(serverStep, null)).toBe('SERVER_SETTLING');
    expect(classifyAnimationPhase(failedStep, null)).toBe('HOP_FAILED');

    const msg = formatHopExplanation(relayStep, 0, 3, devices, null);
    expect(msg).toContain('Hop 1/3 Relaying Request');
    expect(msg).toContain('24 ms');

    const failMsg = formatHopExplanation(failedStep, 2, 3, devices, null);
    expect(failMsg).toContain('Hop 3/3 Blocked');
  });

  it('16. Flags simultaneous same-frequency mesh broadcasts as collisions and resolves them via orthogonal channels', () => {
    const devices = getAllDevices(db);
    const links = getAllLinks(db);

    // Force simultaneous broadcast on nearby overlapping nodes (Agent A, Customer B, Relay C)
    const collisions = detectFrequencyCollisions({
      devices,
      links,
      transactions: [],
      congestionFactor: 0.35,
      communicationMode: 'COOPERATIVE',
      forcedSimultaneousNodeIds: ['DEV-AGENT-A', 'DEV-CUST-B', 'DEV-RELAY-C'],
    });

    expect(collisions.length).toBeGreaterThan(0);
    expect(collisions[0].severity).toBe('COLLISION');
    expect(collisions[0].nodeIds.length).toBeGreaterThanOrEqual(2);
    expect(collisions[0].estimatedPacketLossPct).toBeGreaterThan(20);

    // Applying orthogonal channel plan should eliminate same-frequency collisions among those neighbors
    const plan = computeOrthogonalChannelPlan(devices, links);
    const resolved = detectFrequencyCollisions({
      devices,
      links,
      transactions: [],
      congestionFactor: 0.35,
      communicationMode: 'COOPERATIVE',
      channelOverrides: plan,
      forcedSimultaneousNodeIds: ['DEV-AGENT-A', 'DEV-CUST-B', 'DEV-RELAY-C'],
    });

    expect(resolved.filter((c) => c.severity === 'COLLISION').length).toBe(0);
  });

  it('17. Exposes battery property on nodes and drains battery faster during high-activity simulations', () => {
    const initialState = simulationCoordinator.getState(db);
    const agentBefore = initialState.devices.find((d) => d.id === 'DEV-AGENT-A')!;
    expect(agentBefore.battery).toBe(agentBefore.batteryLevel);
    expect(agentBefore.battery).toBeGreaterThan(50);

    // Verify SimulationContext normalizer syncs battery & batteryLevel
    const normalized = normalizeDeviceBattery({ ...agentBefore, battery: 42.5 });
    expect(normalized.battery).toBe(42.5);
    expect(normalized.batteryLevel).toBe(42.5);

    // Health classification tiers
    expect(classifyBatteryHealth(75)).toBe('HEALTHY');
    expect(classifyBatteryHealth(35)).toBe('MODERATE');
    expect(classifyBatteryHealth(12)).toBe('CRITICAL');
    expect(classifyBatteryHealth(0)).toBe('DEPLETED');

    // High-activity simulation (High Traffic Market Day + 5x speed + forwarding load)
    applyScenario(db, 'SCN-15');
    simulationCoordinator.updateConfig(db, { speed: 5 });
    const marketBefore = simulationCoordinator.getState(db).devices.find((d) => d.id === 'DEV-RELAY-C')!;

    dispatchTransactionThroughNetwork(db, {
      idempotencyKey: 'KEY-BAT-LOAD-1',
      originDeviceId: 'DEV-AGENT-A',
      originUserId: 'USR-AGENT-1',
      type: 'CASH_WITHDRAWAL',
      amount: 40,
      counterpartyUserId: 'USR-CUST-1',
      mode: 'COOPERATIVE',
    });

    for (let i = 0; i < 6; i++) {
      simulationCoordinator.step(db);
    }

    const marketAfter = simulationCoordinator.getState(db).devices.find((d) => d.id === 'DEV-RELAY-C')!;
    expect(marketAfter.battery).toBeLessThan(marketBefore.battery - 2);
    expect(marketAfter.battery).toBe(marketAfter.batteryLevel);

    const lowIntensity = computeActivityIntensity({
      running: false,
      speed: 1,
      congestionFactor: 0,
      recentTransactionCount: 0,
    });
    const highIntensity = computeActivityIntensity({
      running: true,
      speed: 5,
      congestionFactor: 0.35,
      recentTransactionCount: 4,
      burstActive: true,
    });
    expect(highIntensity.level).toBe('HIGH');
    expect(highIntensity.multiplier).toBeGreaterThan(lowIntensity.multiplier);

    const burstDrain = computeNodeTickBatteryDrain({
      device: marketAfter,
      activeLinksCount: 4,
      congestionFactor: 0.35,
      recentTxnsForNode: 2,
      speed: 5,
      isBursting: true,
    });
    expect(burstDrain).toBeGreaterThan(1.5);

    // Recharge restores all nodes to 100%
    const recharged = simulationCoordinator.rechargeBatteries(db);
    expect(recharged.devices.every((d) => d.battery === 100 && d.batteryLevel === 100)).toBe(true);
  });

  it('18. Topological map layer simulates hill and vegetation obstructions affecting link effective range and latency', () => {
    const impact = evaluateLinkTerrainImpact(
      { x: 170, y: 320 },
      { x: 320, y: 270 },
      DEFAULT_TERRAIN_ZONES,
      true
    );
    expect(impact.obstructed).toBe(true);
    expect(impact.rangeMultiplier).toBeLessThan(1);
    expect(impact.addedLatencyMs).toBeGreaterThan(0);

    const clearState = simulationCoordinator.updateConfig(db, { topologicalMapEnabled: false });
    expect(clearState.config.topologicalMapEnabled).toBe(false);
    const clearAgentToRelayC = clearState.links.find(
      (l) =>
        (l.sourceId === 'DEV-AGENT-A' && l.destinationId === 'DEV-RELAY-C') ||
        (l.sourceId === 'DEV-RELAY-C' && l.destinationId === 'DEV-AGENT-A')
    )!;
    expect(clearAgentToRelayC).toBeDefined();

    const terrainState = simulationCoordinator.updateConfig(db, { topologicalMapEnabled: true });
    expect(terrainState.config.topologicalMapEnabled).toBe(true);
    const terrainAgentToRelayC = terrainState.links.find(
      (l) =>
        (l.sourceId === 'DEV-AGENT-A' && l.destinationId === 'DEV-RELAY-C') ||
        (l.sourceId === 'DEV-RELAY-C' && l.destinationId === 'DEV-AGENT-A')
    );

    // Either the hill attenuated effectiveRange enough to drop the link, or it survived with reduced range & higher latency
    if (terrainAgentToRelayC) {
      expect(terrainAgentToRelayC.effectiveRange).toBeLessThan(clearAgentToRelayC.effectiveRange);
      expect(terrainAgentToRelayC.latencyMs).toBeGreaterThan(clearAgentToRelayC.latencyMs);
    } else {
      expect(terrainState.links.length).toBeLessThan(clearState.links.length);
    }
  });

  it('19. Generates live signal transfer animations, throughput/latency data, and activeTransmissions telemetry', () => {
    const dispatched = dispatchTransactionThroughNetwork(db, {
      idempotencyKey: 'KEY-SIG-FLOW-1',
      originDeviceId: 'DEV-AGENT-A',
      originUserId: 'USR-AGENT-1',
      type: 'CASH_WITHDRAWAL',
      amount: 60,
      counterpartyUserId: 'USR-CUST-1',
      mode: 'COOPERATIVE',
    });

    const simState = simulationCoordinator.getState(db);
    expect(simState.activeTransmissions.length).toBeGreaterThan(0);
    expect(simState.activeTransmissions[0].transactionId).toBe(dispatched.transaction.id);

    const route = findShortestHopRouteBFS(
      'DEV-AGENT-A',
      simState.devices,
      simState.links,
      simState.tower,
      simState.config.hopLimit
    );

    const flows = buildActiveSignalFlows({
      tower: simState.tower,
      devices: simState.devices,
      links: simState.links,
      highlightedRoute: route,
      activeStep: dispatched.steps[0],
      communicationMode: 'COOPERATIVE',
      congestionFactor: 0.15,
      topologicalMapEnabled: true,
    });

    expect(flows.some((f) => f.kind === 'TXN_PAYLOAD')).toBe(true);
    expect(flows.some((f) => f.kind === 'ROUTE_PROBE')).toBe(true);
    expect(flows.some((f) => f.kind === 'MESH_BEACON')).toBe(true);
    expect(flows.some((f) => f.kind === 'CELLULAR_UPLINK')).toBe(true);

    const framesT0 = evaluateSignalTransferFrames(flows, 100, 2, true, 0.25);
    const framesT1 = evaluateSignalTransferFrames(flows, 450, 2, true, 0.75);
    expect(framesT0[0].x).not.toBe(framesT1[0].x);
    expect(framesT0.every((f) => f.progress >= 0 && f.progress <= 1)).toBe(true);

    const summary = summarizeSignalTransfers(flows, true, 2);
    expect(summary.activeStreams).toBeGreaterThan(0);
    expect(summary.aggregateKbps).toBeGreaterThan(0);
    expect(summary.packetsPerSec).toBeGreaterThan(0);
  });


  function executeWithdrawalAuthorizationTest(
    transactionId: string,
    originUserId: string,
    counterpartyUserId: string
  ) {
    const now = new Date().toISOString();
    const idempotencyKey = `KEY-${transactionId}`;

    db.prepare(`
      INSERT INTO transactions (
        id, idempotency_key, type, mode, routing_mode,
        origin_device_id, origin_user_id, counterparty_user_id,
        counterparty_account, amount, status, created_at, updated_at
      )
      VALUES (?, ?, 'CASH_WITHDRAWAL', 'COOPERATIVE', 'BFS_SHORTEST_HOP',
              'DEV-AGENT-A', ?, ?, NULL, 50, 'PROCESSING', ?, ?)
    `).run(
      transactionId,
      idempotencyKey,
      originUserId,
      counterpartyUserId,
      now,
      now
    );

    return processFinancialTransactionOnServer(db, {
      transactionId,
      idempotencyKey,
      originUserId,
      originDeviceId: 'DEV-AGENT-A',
      type: 'CASH_WITHDRAWAL',
      amount: 50,
      counterpartyUserId,
    });
  }

  it('20. Rejects Admin-initiated cash withdrawals without changing financial balances', () => {
    const customerBefore = db.prepare(
      'SELECT balance FROM wallets WHERE user_id = ?'
    ).get('USR-CUST-1') as { balance: number };

    const agentFloatBefore = db.prepare(
      'SELECT float_balance FROM agent_floats WHERE user_id = ?'
    ).get('USR-AGENT-1') as { float_balance: number };

    const result = executeWithdrawalAuthorizationTest(
      'TXN-RBAC-ADMIN-WITHDRAWAL',
      'USR-ADMIN',
      'USR-AGENT-1'
    );

    const customerAfter = db.prepare(
      'SELECT balance FROM wallets WHERE user_id = ?'
    ).get('USR-CUST-1') as { balance: number };

    const agentFloatAfter = db.prepare(
      'SELECT float_balance FROM agent_floats WHERE user_id = ?'
    ).get('USR-AGENT-1') as { float_balance: number };

    expect(result.status).toBe('DECLINED');
    expect(result.message).toContain('Only Customer or Agent accounts');
    expect(customerAfter.balance).toBe(customerBefore.balance);
    expect(agentFloatAfter.float_balance).toBe(agentFloatBefore.float_balance);
    expect(db.prepare(
      'SELECT COUNT(*) AS count FROM ledger_entries WHERE transaction_id = ?'
    ).get('TXN-RBAC-ADMIN-WITHDRAWAL')).toMatchObject({ count: 0 });
  });

  it('21. Rejects Operator-initiated cash withdrawals without changing financial balances', () => {
    const customerBefore = db.prepare(
      'SELECT balance FROM wallets WHERE user_id = ?'
    ).get('USR-CUST-1') as { balance: number };

    const agentFloatBefore = db.prepare(
      'SELECT float_balance FROM agent_floats WHERE user_id = ?'
    ).get('USR-AGENT-1') as { float_balance: number };

    const result = executeWithdrawalAuthorizationTest(
      'TXN-RBAC-OPERATOR-WITHDRAWAL',
      'USR-OP-1',
      'USR-AGENT-1'
    );

    const customerAfter = db.prepare(
      'SELECT balance FROM wallets WHERE user_id = ?'
    ).get('USR-CUST-1') as { balance: number };

    const agentFloatAfter = db.prepare(
      'SELECT float_balance FROM agent_floats WHERE user_id = ?'
    ).get('USR-AGENT-1') as { float_balance: number };

    expect(result.status).toBe('DECLINED');
    expect(result.message).toContain('Only Customer or Agent accounts');
    expect(customerAfter.balance).toBe(customerBefore.balance);
    expect(agentFloatAfter.float_balance).toBe(agentFloatBefore.float_balance);
    expect(db.prepare(
      'SELECT COUNT(*) AS count FROM ledger_entries WHERE transaction_id = ?'
    ).get('TXN-RBAC-OPERATOR-WITHDRAWAL')).toMatchObject({ count: 0 });
  });

  it('22. Rejects Customer withdrawals when the counterparty is not an Agent', () => {
    const customerBefore = db.prepare(
      'SELECT balance FROM wallets WHERE user_id = ?'
    ).get('USR-CUST-1') as { balance: number };

    const result = executeWithdrawalAuthorizationTest(
      'TXN-RBAC-CUSTOMER-INVALID-AGENT',
      'USR-CUST-1',
      'USR-ADMIN'
    );

    const customerAfter = db.prepare(
      'SELECT balance FROM wallets WHERE user_id = ?'
    ).get('USR-CUST-1') as { balance: number };

    expect(result.status).toBe('DECLINED');
    expect(result.message).toContain('Valid Mobile Money Agent required');
    expect(customerAfter.balance).toBe(customerBefore.balance);
    expect(db.prepare(
      'SELECT COUNT(*) AS count FROM ledger_entries WHERE transaction_id = ?'
    ).get('TXN-RBAC-CUSTOMER-INVALID-AGENT')).toMatchObject({ count: 0 });
  });

  it('23. Rejects Agent withdrawals when the counterparty is not a Customer', () => {
    const agentFloatBefore = db.prepare(
      'SELECT float_balance FROM agent_floats WHERE user_id = ?'
    ).get('USR-AGENT-1') as { float_balance: number };

    const result = executeWithdrawalAuthorizationTest(
      'TXN-RBAC-AGENT-INVALID-CUSTOMER',
      'USR-AGENT-1',
      'USR-OP-1'
    );

    const agentFloatAfter = db.prepare(
      'SELECT float_balance FROM agent_floats WHERE user_id = ?'
    ).get('USR-AGENT-1') as { float_balance: number };

    expect(result.status).toBe('DECLINED');
    expect(result.message).toContain('Agent-initiated cash withdrawals are not allowed');
    expect(agentFloatAfter.float_balance).toBe(agentFloatBefore.float_balance);
    expect(db.prepare(
      'SELECT COUNT(*) AS count FROM ledger_entries WHERE transaction_id = ?'
    ).get('TXN-RBAC-AGENT-INVALID-CUSTOMER')).toMatchObject({ count: 0 });
  });

  it('25. Rejects a valid Agent-initiated withdrawal without customer-originated authorization', () => {
    const customerBefore = db.prepare(
      'SELECT balance FROM wallets WHERE user_id = ?'
    ).get('USR-CUST-1') as { balance: number };

    const agentFloatBefore = db.prepare(
      'SELECT float_balance FROM agent_floats WHERE user_id = ?'
    ).get('USR-AGENT-1') as { float_balance: number };

    const result = executeWithdrawalAuthorizationTest(
      'TXN-RBAC-AGENT-VALID-CUSTOMER',
      'USR-AGENT-1',
      'USR-CUST-1'
    );

    const customerAfter = db.prepare(
      'SELECT balance FROM wallets WHERE user_id = ?'
    ).get('USR-CUST-1') as { balance: number };

    const agentFloatAfter = db.prepare(
      'SELECT float_balance FROM agent_floats WHERE user_id = ?'
    ).get('USR-AGENT-1') as { float_balance: number };

    expect(result.status).toBe('DECLINED');
    expect(result.message).toContain('Agent-initiated cash withdrawals are not allowed');
    expect(customerAfter.balance).toBe(customerBefore.balance);
    expect(agentFloatAfter.float_balance).toBe(agentFloatBefore.float_balance);
    expect(db.prepare(
      'SELECT COUNT(*) AS count FROM ledger_entries WHERE transaction_id = ?'
    ).get('TXN-RBAC-AGENT-VALID-CUSTOMER')).toMatchObject({ count: 0 });
  });

  it('24. Allows a valid Customer withdrawal through an active Agent', () => {
    const customerBefore = db.prepare(
      'SELECT balance FROM wallets WHERE user_id = ?'
    ).get('USR-CUST-1') as { balance: number };

    const agentFloatBefore = db.prepare(
      'SELECT float_balance FROM agent_floats WHERE user_id = ?'
    ).get('USR-AGENT-1') as { float_balance: number };

    const result = executeWithdrawalAuthorizationTest(
      'TXN-RBAC-VALID-CUSTOMER-WITHDRAWAL',
      'USR-CUST-1',
      'USR-AGENT-1'
    );

    const customerAfter = db.prepare(
      'SELECT balance FROM wallets WHERE user_id = ?'
    ).get('USR-CUST-1') as { balance: number };

    const agentFloatAfter = db.prepare(
      'SELECT float_balance FROM agent_floats WHERE user_id = ?'
    ).get('USR-AGENT-1') as { float_balance: number };

    expect(result.status).toBe('CONFIRMED');
    expect(customerAfter.balance).toBe(customerBefore.balance - 50);
    expect(agentFloatAfter.float_balance).toBe(agentFloatBefore.float_balance + 50);
    expect(db.prepare(
      'SELECT COUNT(*) AS count FROM ledger_entries WHERE transaction_id = ?'
    ).get('TXN-RBAC-VALID-CUSTOMER-WITHDRAWAL')).toMatchObject({ count: 2 });
  });

  it('26. Allows transaction participants to permanently delete a transaction after seven days', () => {
    const dispatched = dispatchTransactionThroughNetwork(db, {
      idempotencyKey: 'KEY-DELETE-OLD-TXN',
      originDeviceId: 'DEV-AGENT-A',
      originUserId: 'USR-AGENT-1',
      type: 'CASH_DEPOSIT',
      amount: 50,
      counterpartyUserId: 'USR-CUST-1',
      mode: 'COOPERATIVE',
    });
    const transactionId = dispatched.transaction.id;
    const createdAt = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
    db.prepare('UPDATE transactions SET created_at = ? WHERE id = ?').run(createdAt, transactionId);

    const walletBefore = db.prepare(
      'SELECT balance FROM wallets WHERE user_id = ?'
    ).get('USR-CUST-1') as { balance: number };
    const agentFloatBefore = db.prepare(
      'SELECT float_balance FROM agent_floats WHERE user_id = ?'
    ).get('USR-AGENT-1') as { float_balance: number };

    expect(deleteAccountTransaction(db, transactionId, 'USR-CUST-1', 'CUSTOMER')).toEqual({
      status: 'deleted',
    });

    expect(db.prepare('SELECT COUNT(*) AS count FROM transactions WHERE id = ?').get(transactionId))
      .toMatchObject({ count: 0 });
    for (const table of [
      'ledger_entries',
      'transaction_status_history',
      'idempotency_records',
      'messages',
      'message_forwarding_history',
      'network_events',
    ]) {
      expect(db.prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE transaction_id = ?`).get(transactionId))
        .toMatchObject({ count: 0 });
    }

    expect(db.prepare(`
      SELECT COUNT(*) AS count FROM audit_logs
      WHERE action = 'TRANSACTION_DELETED' AND resource_id = ?
    `).get(transactionId)).toMatchObject({ count: 1 });
    expect(db.prepare(`
      SELECT COUNT(*) AS count FROM deleted_transaction_idempotency_keys
      WHERE idempotency_key = ?
    `).get('KEY-DELETE-OLD-TXN')).toMatchObject({ count: 1 });
    expect(db.prepare('SELECT balance FROM wallets WHERE user_id = ?').get('USR-CUST-1'))
      .toEqual(walletBefore);
    expect(db.prepare('SELECT float_balance FROM agent_floats WHERE user_id = ?').get('USR-AGENT-1'))
      .toEqual(agentFloatBefore);
    expect(() => dispatchTransactionThroughNetwork(db, {
      idempotencyKey: 'KEY-DELETE-OLD-TXN',
      originDeviceId: 'DEV-AGENT-A',
      originUserId: 'USR-AGENT-1',
      type: 'CASH_DEPOSIT',
      amount: 50,
      counterpartyUserId: 'USR-CUST-1',
      mode: 'COOPERATIVE',
    })).toThrow('This idempotency key belongs to a deleted transaction and cannot be reused.');
  });

  it('27. Blocks transaction deletion before seven days and for non-participants or staff', () => {
    const dispatched = dispatchTransactionThroughNetwork(db, {
      idempotencyKey: 'KEY-DELETE-RECENT-TXN',
      originDeviceId: 'DEV-AGENT-A',
      originUserId: 'USR-AGENT-1',
      type: 'CASH_DEPOSIT',
      amount: 50,
      counterpartyUserId: 'USR-CUST-1',
      mode: 'COOPERATIVE',
    });
    const transactionId = dispatched.transaction.id;
    const createdAtMs = Date.parse(dispatched.transaction.createdAt);
    const availableAtMs = createdAtMs + 7 * 24 * 60 * 60 * 1000;

    expect(deleteAccountTransaction(db, transactionId, 'USR-CUST-1', 'CUSTOMER', availableAtMs - 1))
      .toMatchObject({ status: 'too_recent', availableAt: new Date(availableAtMs).toISOString() });
    expect(deleteAccountTransaction(db, transactionId, 'USR-CUST-2', 'CUSTOMER', availableAtMs).status)
      .toBe('forbidden');
    expect(deleteAccountTransaction(db, transactionId, 'USR-ADMIN', 'ADMIN', availableAtMs).status)
      .toBe('forbidden');
    expect(db.prepare('SELECT COUNT(*) AS count FROM transactions WHERE id = ?').get(transactionId))
      .toMatchObject({ count: 1 });
    expect(deleteAccountTransaction(db, transactionId, 'USR-CUST-1', 'CUSTOMER', availableAtMs).status)
      .toBe('deleted');
  });
});
