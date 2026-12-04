import crypto from 'crypto';
import Database from 'better-sqlite3';
import {
  CommunicationMode,
  EventSeverity,
  MessageForwardingStep,
  RoutingMode,
  SimulationConfig,
  TransactionRecord,
  TransactionStatus,
  TransactionType,
} from '../../src/types/coopmesh.ts';
import {
  FinancialExecutionResult,
  mapTransactionRow,
  processFinancialTransactionOnServer,
  resolveCounterpartyUser,
} from '../finance/transactionServer.ts';
import { SERVER_NODES } from '../config/constants.ts';
import { SeededRandom } from './prng.ts';
import { resolveCommunicationRoute } from './routingEngine.ts';
import { getAllDevices, getAllLinks, getTower, recomputeTopology } from './topologyEngine.ts';

export interface InitiateTransactionInput {
  transactionId?: string;
  idempotencyKey: string;
  originDeviceId: string;
  originUserId: string;
  type: TransactionType;
  amount: number;
  counterpartyUserId?: string | null;
  counterpartyAccount?: string | null;
  mode?: CommunicationMode;
  routingMode?: RoutingMode;
  simulateLostResponse?: boolean;
}

export interface TransactionDispatchResult {
  transaction: TransactionRecord;
  steps: MessageForwardingStep[];
  serverResult: FinancialExecutionResult | null;
  duplicatePrevented: boolean;
  recovered: boolean;
}

export type RealtimeEmitter = (event: string, payload: unknown) => void;

export function logNetworkEvent(
  db: Database.Database,
  eventType: string,
  severity: EventSeverity,
  description: string,
  opts?: { deviceId?: string | null; transactionId?: string | null; metadata?: Record<string, unknown> },
  emit?: RealtimeEmitter
): void {
  const id = `EVT-${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO network_events (id, event_type, severity, device_id, transaction_id, description, metadata_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    eventType,
    severity,
    opts?.deviceId ?? null,
    opts?.transactionId ?? null,
    description,
    JSON.stringify(opts?.metadata ?? {}),
    now
  );

  emit?.('network:event', {
    id,
    eventType,
    severity,
    deviceId: opts?.deviceId ?? null,
    transactionId: opts?.transactionId ?? null,
    description,
    metadata: opts?.metadata ?? {},
    createdAt: now,
  });
}

function addTransactionStatus(
  db: Database.Database,
  transactionId: string,
  status: TransactionStatus,
  note: string
): void {
  const now = new Date().toISOString();
  db.prepare(`
    UPDATE transactions SET status = ?, updated_at = ? WHERE id = ?
  `).run(status, now, transactionId);
  db.prepare(`
    INSERT INTO transaction_status_history (id, transaction_id, status, note, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(`TSH-${crypto.randomUUID().slice(0, 8)}`, transactionId, status, note, now);
}

function getSimulationConfig(db: Database.Database): SimulationConfig {
  const row = db.prepare('SELECT * FROM simulation_configs WHERE id = ?').get('DEFAULT') as {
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

function insertForwardStep(
  db: Database.Database,
  step: Omit<MessageForwardingStep, 'id' | 'timestamp'>
): MessageForwardingStep {
  const id = `FWD-${crypto.randomUUID().slice(0, 8)}`;
  const timestamp = new Date().toISOString();
  db.prepare(`
    INSERT INTO message_forwarding_history (
      id, message_id, transaction_id, direction, step_order, from_node_id, to_node_id, status, latency_ms, note, timestamp
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    step.messageId,
    step.transactionId,
    step.direction,
    step.stepOrder,
    step.fromNodeId,
    step.toNodeId,
    step.status,
    step.latencyMs,
    step.note,
    timestamp
  );
  return { id, timestamp, ...step };
}

export function getTransactionForwardingSteps(
  db: Database.Database,
  transactionId: string
): MessageForwardingStep[] {
  const rows = db
    .prepare('SELECT * FROM message_forwarding_history WHERE transaction_id = ? ORDER BY timestamp ASC, step_order ASC')
    .all(transactionId) as Array<{
    id: string;
    message_id: string;
    transaction_id: string;
    direction: 'REQUEST' | 'RESPONSE';
    step_order: number;
    from_node_id: string;
    to_node_id: string;
    status: 'SENT' | 'DELIVERED' | 'FAILED' | 'RETRIED';
    latency_ms: number;
    note: string;
    timestamp: string;
  }>;
  return rows.map((r) => ({
    id: r.id,
    messageId: r.message_id,
    transactionId: r.transaction_id,
    direction: r.direction,
    stepOrder: r.step_order,
    fromNodeId: r.from_node_id,
    toNodeId: r.to_node_id,
    status: r.status,
    latencyMs: r.latency_ms,
    note: r.note,
    timestamp: r.timestamp,
  }));
}

export function getTransactionById(db: Database.Database, transactionId: string): TransactionRecord | null {
  const row = db.prepare('SELECT * FROM transactions WHERE id = ?').get(transactionId) as any;
  return row ? mapTransactionRow(row) : null;
}

export function dispatchTransactionThroughNetwork(
  db: Database.Database,
  input: InitiateTransactionInput,
  emit?: RealtimeEmitter
): TransactionDispatchResult {
  const config = getSimulationConfig(db);
  const mode = input.mode ?? config.communicationMode;
  const routingMode = input.routingMode ?? config.routingMode;
  const now = new Date().toISOString();

  if (!Number.isFinite(input.amount) || input.amount < 0) {
    throw new Error('Transaction amount must be a valid non-negative number.');
  }

  const transactionId = input.transactionId ?? `TXN-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  const counterparty = resolveCounterpartyUser(db, input.counterpartyUserId, input.counterpartyAccount);
  const requestedCounterpartyUserId =
    counterparty?.id ?? input.counterpartyUserId ?? null;
  const requestedCounterpartyAccount = input.counterpartyAccount ?? null;

  const deletedIdempotencyKey = db
    .prepare('SELECT 1 FROM deleted_transaction_idempotency_keys WHERE idempotency_key = ?')
    .get(input.idempotencyKey);
  if (deletedIdempotencyKey) {
    throw new Error('This idempotency key belongs to a deleted transaction and cannot be reused.');
  }

  // Check idempotency identity before attempting transaction recovery.
  const existingByIdem = db
    .prepare('SELECT * FROM transactions WHERE idempotency_key = ?')
    .get(input.idempotencyKey) as any;

  if (existingByIdem) {
    const identityMismatch =
      existingByIdem.id !== transactionId &&
        input.transactionId !== undefined ||
      existingByIdem.origin_user_id !== input.originUserId ||
      existingByIdem.origin_device_id !== input.originDeviceId ||
      existingByIdem.type !== input.type ||
      Number(existingByIdem.amount) !== input.amount ||
      (existingByIdem.counterparty_user_id ?? null) !== requestedCounterpartyUserId ||
      (existingByIdem.counterparty_account ?? null) !== requestedCounterpartyAccount;

    if (identityMismatch) {
      throw new Error(
        'Idempotency key is already associated with a different transaction request.'
      );
    }

    return recoverOrRetryTransaction(db, existingByIdem.id, { mode, routingMode }, emit, true);
  }

  db.prepare(`
    INSERT INTO transactions (
      id, idempotency_key, type, mode, routing_mode, origin_device_id, origin_user_id,
      counterparty_user_id, counterparty_account, amount, status, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'CREATED', ?, ?)
  `).run(
    transactionId,
    input.idempotencyKey,
    input.type,
    mode,
    routingMode,
    input.originDeviceId,
    input.originUserId,
    counterparty?.id ?? input.counterpartyUserId ?? null,
    input.counterpartyAccount ?? null,
    input.amount,
    now,
    now
  );

  addTransactionStatus(db, transactionId, 'CREATED', `Transaction ${transactionId} created on ${input.originDeviceId}.`);
  logNetworkEvent(
    db,
    'TRANSACTION_INITIATED',
    'INFO',
    `${input.type} of K${input.amount.toFixed(2)} initiated on ${input.originDeviceId} (${mode} / ${routingMode}).`,
    { deviceId: input.originDeviceId, transactionId },
    emit
  );

  emit?.('transaction:initiated', getTransactionById(db, transactionId));

  return executeForwardingForTransaction(
    db,
    transactionId,
    {
      mode,
      routingMode,
      simulateLostResponse: Boolean(input.simulateLostResponse || config.dropNextResponse),
    },
    emit
  );
}

function executeForwardingForTransaction(
  db: Database.Database,
  transactionId: string,
  opts: { mode: CommunicationMode; routingMode: RoutingMode; simulateLostResponse: boolean },
  emit?: RealtimeEmitter
): TransactionDispatchResult {
  const txnRow = db.prepare('SELECT * FROM transactions WHERE id = ?').get(transactionId) as any;
  if (!txnRow) {
    throw new Error(`Transaction ${transactionId} not found.`);
  }

  const config = getSimulationConfig(db);
  const rng = new SeededRandom(config.seed + transactionId.length * 37 + txnRow.retry_count * 13);

  // Recompute topology authoritatively before forwarding
  recomputeTopology(db, config.congestionFactor);
  const tower = getTower(db);
  const devices = getAllDevices(db);
  const links = getAllLinks(db);

  addTransactionStatus(db, transactionId, 'QUEUED', `Queued for ${opts.mode} transport.`);

  const excludeDeviceIds = new Set<string>();
  const excludeLinkIds = new Set<string>();
  const steps: MessageForwardingStep[] = [];

  let attempts = 0;
  let route = resolveCommunicationRoute({
    originDeviceId: txnRow.origin_device_id,
    communicationMode: opts.mode,
    routingMode: opts.routingMode,
    devices,
    links,
    tower,
    hopLimit: config.hopLimit,
    congestionFactor: config.congestionFactor,
  });

  if (!route.reachable) {
    const reason = route.reason ?? 'No viable route to transaction server.';
    db.prepare(`
      UPDATE transactions
      SET status = 'NOT_SUBMITTED', failure_reason = ?, updated_at = ?
      WHERE id = ?
    `).run(reason, new Date().toISOString(), transactionId);
    addTransactionStatus(db, transactionId, 'NOT_SUBMITTED', reason);
    logNetworkEvent(
      db,
      'MESSAGE_FAILED',
      'ERROR',
      `Transaction ${transactionId} not submitted: ${reason}`,
      { deviceId: txnRow.origin_device_id, transactionId },
      emit
    );
    const updatedTxn = getTransactionById(db, transactionId)!;
    emit?.('transaction:updated', updatedTxn);
    return {
      transaction: updatedTxn,
      steps,
      serverResult: null,
      duplicatePrevented: false,
      recovered: false,
    };
  }

  // Record route selection
  db.prepare(`
    INSERT INTO routing_records (id, origin_device_id, target_gateway_id, routing_mode, path_json, hop_count, total_cost, estimated_latency_ms, discovery_source, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    `RTE-${crypto.randomUUID().slice(0, 8)}`,
    txnRow.origin_device_id,
    route.targetGatewayId,
    route.mode,
    JSON.stringify(route.path),
    route.hopCount,
    route.totalCost,
    route.estimatedLatencyMs,
    route.discoverySource,
    new Date().toISOString()
  );

  logNetworkEvent(
    db,
    'ROUTE_SELECTED',
    'INFO',
    `Selected ${route.discoverySource} path [${route.path.join(' → ')}] (${route.hopCount} hops, est. ${route.estimatedLatencyMs}ms).`,
    { deviceId: txnRow.origin_device_id, transactionId },
    emit
  );
  emit?.('route:selected', route);

  const reqMessageId = `MSG-REQ-${crypto.randomUUID().slice(0, 8)}`;
  const payloadHash = crypto
    .createHash('sha256')
    .update(`${transactionId}:${txnRow.origin_user_id}:${txnRow.amount}`)
    .digest('hex');
  const createdAt = new Date().toISOString();
  const expiresAt = new Date(Date.now() + config.messageExpiryMs).toISOString();

  db.prepare(`
    INSERT INTO messages (
      id, transaction_id, origin_device_id, destination_id, message_type, direction,
      payload_hash, hop_limit, current_hop, route_path_json, visited_nodes_json,
      status, retry_count, created_at, expires_at
    ) VALUES (?, ?, ?, ?, 'TRANSACTION_REQUEST', 'REQUEST', ?, ?, 0, ?, ?, 'FORWARDING', 0, ?, ?)
  `).run(
    reqMessageId,
    transactionId,
    txnRow.origin_device_id,
    SERVER_NODES.TRANSACTION_SERVER.id,
    payloadHash,
    config.hopLimit,
    JSON.stringify(route.path),
    JSON.stringify([txnRow.origin_device_id]),
    createdAt,
    expiresAt
  );

  addTransactionStatus(db, transactionId, 'FORWARDING', `Forwarding along ${route.path.join(' → ')}.`);
  db.prepare(`
    UPDATE transactions
    SET route_path_json = ?, hop_count = ?, gateway_id = ?, estimated_latency_ms = ?, updated_at = ?
    WHERE id = ?
  `).run(JSON.stringify(route.path), route.hopCount, route.targetGatewayId, route.estimatedLatencyMs, createdAt, transactionId);

  let deliveredToServer = false;
  let totalForwardLatencyMs = 0;
  let stepOrder = 1;
  let activePath = [...route.path];
  let gatewayId = route.targetGatewayId!;

  // Forward hop-by-hop with dynamic route recovery on link/node packet drop
  while (attempts <= config.messageRetryLimit && !deliveredToServer) {
    let failedInAttempt = false;
    const linkMap = new Map<string, typeof links[number]>();
    for (const l of links) {
      linkMap.set(`${l.sourceId}::${l.destinationId}`, l);
      linkMap.set(`${l.destinationId}::${l.sourceId}`, l);
    }

    for (let i = 0; i < activePath.length - 1; i++) {
      const fromId = activePath[i];
      const toId = activePath[i + 1];
      const link = linkMap.get(`${fromId}::${toId}`);
      const toDevice = devices.find((d) => d.id === toId);

      // Check expiry & hop limit
      if (Date.now() > new Date(expiresAt).getTime()) {
        db.prepare(`UPDATE messages SET status = 'EXPIRED' WHERE id = ?`).run(reqMessageId);
        addTransactionStatus(db, transactionId, 'EXPIRED', 'Message TTL expired prior to gateway arrival.');
        const updatedTxn = getTransactionById(db, transactionId)!;
        return { transaction: updatedTxn, steps, serverResult: null, duplicatePrevented: false, recovered: false };
      }

      const linkExistsAndValid = Boolean(link && link.available && toDevice && toDevice.isActive);
      const deliveryThreshold = linkExistsAndValid
        ? link!.deliveryProbability - config.congestionFactor * 0.12
        : 0;
      const maxTransmissionAttempts = linkExistsAndValid
        ? Math.max(1, config.messageRetryLimit + 1)
        : 1;
      let transmissionAttempts = 0;
      let packetDelivered = false;
      while (transmissionAttempts < maxTransmissionAttempts) {
        transmissionAttempts++;
        if (linkExistsAndValid && rng.next() <= deliveryThreshold) {
          packetDelivered = true;
          break;
        }
        if (!linkExistsAndValid) rng.next();
      }

      if (!packetDelivered) {
        const failStep = insertForwardStep(db, {
          messageId: reqMessageId,
          transactionId,
          direction: 'REQUEST',
          stepOrder: stepOrder++,
          fromNodeId: fromId,
          toNodeId: toId,
          status: 'FAILED',
          latencyMs: link?.latencyMs ?? 0,
          note: linkExistsAndValid ? 'Wireless packet loss due to interference/congestion' : 'Relay or link unavailable',
        });
        steps.push(failStep);
        if (link) excludeLinkIds.add(link.id);
        if (toDevice && !toDevice.isActive) excludeDeviceIds.add(toDevice.id);

        logNetworkEvent(
          db,
          'ROUTE_FAILED',
          'WARNING',
          `Link ${fromId} → ${toId} failed during forwarding; attempting route recovery.`,
          { deviceId: toId, transactionId },
          emit
        );
        emit?.('route:failed', { transactionId, fromId, toId });

        attempts++;
        const altRoute = resolveCommunicationRoute({
          originDeviceId: txnRow.origin_device_id,
          communicationMode: opts.mode,
          routingMode: opts.routingMode,
          devices,
          links,
          tower,
          hopLimit: config.hopLimit,
          congestionFactor: config.congestionFactor,
          excludeDeviceIds,
          excludeLinkIds,
        });

        if (altRoute.reachable && attempts <= config.messageRetryLimit) {
          activePath = [...altRoute.path];
          gatewayId = altRoute.targetGatewayId!;
          db.prepare(`
            UPDATE transactions
            SET route_path_json = ?, hop_count = ?, gateway_id = ?, retry_count = retry_count + 1, updated_at = ?
            WHERE id = ?
          `).run(JSON.stringify(activePath), altRoute.hopCount, gatewayId, new Date().toISOString(), transactionId);
          logNetworkEvent(
            db,
            'ALTERNATIVE_ROUTE_SELECTED',
            'INFO',
            `Recovered route for ${transactionId}: [${activePath.join(' → ')}].`,
            { deviceId: txnRow.origin_device_id, transactionId },
            emit
          );
          failedInAttempt = true;
          break;
        } else {
          db.prepare(`
            UPDATE transactions SET status = 'FAILED', failure_reason = ?, updated_at = ? WHERE id = ?
          `).run('Forwarding failed and no alternative recovery path succeeded.', new Date().toISOString(), transactionId);
          addTransactionStatus(db, transactionId, 'FAILED', 'All forwarding retries exhausted.');
          const updatedTxn = getTransactionById(db, transactionId)!;
          emit?.('transaction:updated', updatedTxn);
          return { transaction: updatedTxn, steps, serverResult: null, duplicatePrevented: false, recovered: false };
        }
      }

      const hopLatency =
        Math.round((link!.latencyMs + config.congestionFactor * 25) * transmissionAttempts * 10) / 10;
      totalForwardLatencyMs += hopLatency;

      // Activity-driven RF battery drain on transmitting sender & receiving relay
      const activityScale = 1 + config.congestionFactor * 1.4;
      const senderDrain = Number((0.45 * activityScale * transmissionAttempts).toFixed(2));
      const relayDrain = Number((0.75 * activityScale * transmissionAttempts).toFixed(2));
      db.prepare('UPDATE devices SET battery_level = MAX(2, ROUND(battery_level - ?, 2)) WHERE id = ?').run(senderDrain, fromId);
      if (toDevice && toDevice.id !== gatewayId) {
        db.prepare('UPDATE devices SET battery_level = MAX(2, ROUND(battery_level - ?, 2)) WHERE id = ?').run(relayDrain, toDevice.id);
      }

      const fwdStep = insertForwardStep(db, {
        messageId: reqMessageId,
        transactionId,
        direction: 'REQUEST',
        stepOrder: stepOrder++,
        fromNodeId: fromId,
        toNodeId: toId,
        status: attempts > 0 || transmissionAttempts > 1 ? 'RETRIED' : 'DELIVERED',
        latencyMs: hopLatency,
        note: `Hop ${i + 1} delivered${transmissionAttempts > 1 ? ` after ${transmissionAttempts - 1} retransmission(s)` : ''} via ${link!.linkType} (${link!.linkQuality}% quality)`,
      });
      steps.push(fwdStep);
      emit?.('message:forwarded', fwdStep);
    }

    if (!failedInAttempt) {
      // Final upstream leg: Gateway -> Transaction Server
      const gwDevice = devices.find((d) => d.id === gatewayId)!;
      const gwDrain = Number((0.55 * (1 + config.congestionFactor * 1.4)).toFixed(2));
      db.prepare('UPDATE devices SET battery_level = MAX(2, ROUND(battery_level - ?, 2)) WHERE id = ?').run(gwDrain, gatewayId);
      const upstreamMs = Math.round(gwDevice.gatewayLatencyMs + config.congestionFactor * 45);
      totalForwardLatencyMs += upstreamMs;
      const gwStep = insertForwardStep(db, {
        messageId: reqMessageId,
        transactionId,
        direction: 'REQUEST',
        stepOrder: stepOrder++,
        fromNodeId: gatewayId,
        toNodeId: SERVER_NODES.TRANSACTION_SERVER.id,
        status: 'DELIVERED',
        latencyMs: upstreamMs,
        note: `Upstream cellular submission via ${gwDevice.displayName} (${gwDevice.cellularState})`,
      });
      steps.push(gwStep);
      emit?.('message:delivered', gwStep);
      deliveredToServer = true;
    }
  }

  db.prepare(`UPDATE messages SET status = 'DELIVERED', current_hop = ? WHERE id = ?`).run(activePath.length - 1, reqMessageId);
  addTransactionStatus(db, transactionId, 'SUBMITTED', `Submitted to Transaction Server via ${gatewayId}.`);
  addTransactionStatus(db, transactionId, 'PROCESSING', 'Validating account, balances, float, and idempotency.');

  // Authoritative financial execution
  const serverResult = processFinancialTransactionOnServer(db, {
    transactionId,
    idempotencyKey: txnRow.idempotency_key,
    originUserId: txnRow.origin_user_id,
    originDeviceId: txnRow.origin_device_id,
    type: txnRow.type,
    amount: txnRow.amount,
    counterpartyUserId: txnRow.counterparty_user_id,
    counterpartyAccount: txnRow.counterparty_account,
  });

  // Reset single-shot drop_next_response toggle if armed
  if (config.dropNextResponse) {
    db.prepare(`UPDATE simulation_configs SET drop_next_response = 0 WHERE id = 'DEFAULT'`).run();
  }

  // Response return routing: Server -> Gateway -> ... -> Origin
  const returnPath = [...activePath].reverse();
  const respMessageId = `MSG-RESP-${crypto.randomUUID().slice(0, 8)}`;
  db.prepare(`
    INSERT INTO messages (
      id, transaction_id, origin_device_id, destination_id, message_type, direction,
      payload_hash, hop_limit, current_hop, route_path_json, visited_nodes_json,
      status, retry_count, created_at, expires_at
    ) VALUES (?, ?, ?, ?, 'TRANSACTION_RESPONSE', 'RESPONSE', ?, ?, 0, ?, ?, 'FORWARDING', 0, ?, ?)
  `).run(
    respMessageId,
    transactionId,
    SERVER_NODES.TRANSACTION_SERVER.id,
    txnRow.origin_device_id,
    payloadHash,
    config.hopLimit,
    JSON.stringify(returnPath),
    JSON.stringify([SERVER_NODES.TRANSACTION_SERVER.id]),
    new Date().toISOString(),
    expiresAt
  );

  // Check if return confirmation is interrupted (Scenario 14 / Demo 5)
  if (opts.simulateLostResponse) {
    const failedRespStep = insertForwardStep(db, {
      messageId: respMessageId,
      transactionId,
      direction: 'RESPONSE',
      stepOrder: stepOrder++,
      fromNodeId: SERVER_NODES.TRANSACTION_SERVER.id,
      toNodeId: gatewayId,
      status: 'FAILED',
      latencyMs: 0,
      note: 'Return confirmation path interrupted before reaching origin device.',
    });
    steps.push(failedRespStep);

    db.prepare(`UPDATE messages SET status = 'FAILED' WHERE id = ?`).run(respMessageId);
    db.prepare(`
      UPDATE transactions
      SET status = 'PENDING', response_interrupted = 1, response_path_json = ?, actual_latency_ms = ?,
          failure_reason = 'Server committed transaction, but confirmation was lost in transit. Retry status lookup with same ID.',
          updated_at = ?
      WHERE id = ?
    `).run(JSON.stringify(returnPath), Math.round(totalForwardLatencyMs), new Date().toISOString(), transactionId);
    addTransactionStatus(
      db,
      transactionId,
      'PENDING',
      'Response interrupted. Origin outcome uncertain until idempotent recovery completes.'
    );
    logNetworkEvent(
      db,
      'TRANSACTION_PENDING',
      'WARNING',
      `Transaction ${transactionId} committed on server (${serverResult.status}), but return confirmation was lost -> origin status PENDING.`,
      { deviceId: txnRow.origin_device_id, transactionId },
      emit
    );

    const pendingTxn = getTransactionById(db, transactionId)!;
    emit?.('transaction:pending', pendingTxn);
    return {
      transaction: pendingTxn,
      steps,
      serverResult,
      duplicatePrevented: false,
      recovered: false,
    };
  }

  // Forward return confirmation along reverse path
  let totalReturnMs = 0;
  const gwDev = devices.find((d) => d.id === gatewayId)!;
  const respUpstreamStep = insertForwardStep(db, {
    messageId: respMessageId,
    transactionId,
    direction: 'RESPONSE',
    stepOrder: stepOrder++,
    fromNodeId: SERVER_NODES.TRANSACTION_SERVER.id,
    toNodeId: gatewayId,
    status: 'DELIVERED',
    latencyMs: gwDev.gatewayLatencyMs,
    note: `Server ${serverResult.status} confirmation delivered to ${gwDev.displayName}`,
  });
  steps.push(respUpstreamStep);
  totalReturnMs += gwDev.gatewayLatencyMs;

  for (let i = 0; i < returnPath.length - 1; i++) {
    const fromId = returnPath[i];
    const toId = returnPath[i + 1];
    const link = links.find(
      (l) => (l.sourceId === fromId && l.destinationId === toId) || (l.sourceId === toId && l.destinationId === fromId)
    );
    const legMs = link ? link.latencyMs : 25;
    totalReturnMs += legMs;
    const step = insertForwardStep(db, {
      messageId: respMessageId,
      transactionId,
      direction: 'RESPONSE',
      stepOrder: stepOrder++,
      fromNodeId: fromId,
      toNodeId: toId,
      status: 'DELIVERED',
      latencyMs: legMs,
      note: `Response hop ${i + 1} returned toward ${txnRow.origin_device_id}`,
    });
    steps.push(step);
    emit?.('message:forwarded', step);
  }

  const totalActualLatency = Math.round(totalForwardLatencyMs + serverResult.serverProcessingMs + totalReturnMs);
  db.prepare(`UPDATE messages SET status = 'ACKNOWLEDGED', current_hop = ? WHERE id = ?`).run(returnPath.length - 1, respMessageId);
  db.prepare(`
    UPDATE transactions
    SET response_path_json = ?, actual_latency_ms = ?, updated_at = ?
    WHERE id = ?
  `).run(JSON.stringify(returnPath), totalActualLatency, new Date().toISOString(), transactionId);

  logNetworkEvent(
    db,
    serverResult.status === 'CONFIRMED' ? 'TRANSACTION_CONFIRMED' : 'TRANSACTION_DECLINED',
    serverResult.status === 'CONFIRMED' ? 'SUCCESS' : 'WARNING',
    `Transaction ${transactionId} ${serverResult.status} in ${totalActualLatency}ms (${activePath.length - 1} wireless hops).`,
    { deviceId: txnRow.origin_device_id, transactionId },
    emit
  );

  const finalTxn = getTransactionById(db, transactionId)!;
  emit?.('transaction:confirmed', finalTxn);

  return {
    transaction: finalTxn,
    steps,
    serverResult,
    duplicatePrevented: serverResult.duplicatePrevented,
    recovered: false,
  };
}

export function recoverOrRetryTransaction(
  db: Database.Database,
  transactionId: string,
  opts?: { mode?: CommunicationMode; routingMode?: RoutingMode },
  emit?: RealtimeEmitter,
  isDuplicateAttempt = false
): TransactionDispatchResult {
  const txnRow = db.prepare('SELECT * FROM transactions WHERE id = ?').get(transactionId) as any;
  if (!txnRow) {
    throw new Error(`Transaction ${transactionId} not found.`);
  }

  const config = getSimulationConfig(db);
  const mode = opts?.mode ?? txnRow.mode ?? config.communicationMode;
  const routingMode = opts?.routingMode ?? txnRow.routing_mode ?? config.routingMode;

  // Case 1: Already definitively confirmed or declined -> idempotent duplicate protection
  const existingIdem = db
    .prepare('SELECT * FROM idempotency_records WHERE idempotency_key = ?')
    .get(txnRow.idempotency_key) as { response_json: string | null } | undefined;

  if ((txnRow.status === 'CONFIRMED' || txnRow.status === 'DECLINED') && existingIdem?.response_json) {
    db.prepare('UPDATE transactions SET duplicate_attempts = duplicate_attempts + 1, updated_at = ? WHERE id = ?').run(
      new Date().toISOString(),
      transactionId
    );
    const cached = JSON.parse(existingIdem.response_json) as FinancialExecutionResult;
    logNetworkEvent(
      db,
      'DUPLICATE_REQUEST_SUPPRESSED',
      'INFO',
      `Duplicate submission for ${transactionId} (key ${txnRow.idempotency_key}) suppressed; returned original ${cached.status} outcome without re-debiting.`,
      { deviceId: txnRow.origin_device_id, transactionId },
      emit
    );
    const finalTxn = getTransactionById(db, transactionId)!;
    emit?.('transaction:updated', finalTxn);
    return {
      transaction: finalTxn,
      steps: getTransactionForwardingSteps(db, transactionId),
      serverResult: { ...cached, duplicatePrevented: true },
      duplicatePrevented: true,
      recovered: false,
    };
  }

  // Case 2: Transaction was PENDING (already committed on server, confirmation was lost) -> recover status without re-processing
  if (txnRow.status === 'PENDING' && existingIdem?.response_json) {
    recomputeTopology(db, config.congestionFactor);
    const tower = getTower(db);
    const devices = getAllDevices(db);
    const links = getAllLinks(db);
    const route = resolveCommunicationRoute({
      originDeviceId: txnRow.origin_device_id,
      communicationMode: mode,
      routingMode,
      devices,
      links,
      tower,
      hopLimit: config.hopLimit,
      congestionFactor: config.congestionFactor,
    });

    if (!route.reachable) {
      return {
        transaction: getTransactionById(db, transactionId)!,
        steps: getTransactionForwardingSteps(db, transactionId),
        serverResult: null,
        duplicatePrevented: isDuplicateAttempt,
        recovered: false,
      };
    }

    const cached = JSON.parse(existingIdem.response_json) as FinancialExecutionResult;
    const returnPath = [...route.path].reverse();
    const recMsgId = `MSG-REC-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO messages (
        id, transaction_id, origin_device_id, destination_id, message_type, direction,
        payload_hash, hop_limit, current_hop, route_path_json, visited_nodes_json,
        status, retry_count, created_at, expires_at
      ) VALUES (?, ?, ?, ?, 'TRANSACTION_RESPONSE', 'RESPONSE', ?, ?, ?, ?, ?, 'ACKNOWLEDGED', 1, ?, ?)
    `).run(
      recMsgId,
      transactionId,
      SERVER_NODES.TRANSACTION_SERVER.id,
      txnRow.origin_device_id,
      'STATUS_LOOKUP',
      config.hopLimit,
      returnPath.length - 1,
      JSON.stringify(returnPath),
      JSON.stringify(returnPath),
      now,
      new Date(Date.now() + config.messageExpiryMs).toISOString()
    );

    const existingSteps = getTransactionForwardingSteps(db, transactionId);
    let stepOrder = existingSteps.length + 1;
    const recoverySteps = [];

    const recoveryGatewayId = route.targetGatewayId;
    const recoveryGateway = devices.find((device) => device.id === recoveryGatewayId);

    if (!recoveryGateway) {
      throw new Error(`Recovery gateway ${recoveryGatewayId ?? '(missing)'} could not be resolved.`);
    }

    // First deliver the cached server result to the gateway.
    const upstreamStep = insertForwardStep(db, {
      messageId: recMsgId,
      transactionId,
      direction: 'RESPONSE',
      stepOrder: stepOrder++,
      fromNodeId: SERVER_NODES.TRANSACTION_SERVER.id,
      toNodeId: recoveryGateway.id,
      status: 'DELIVERED',
      latencyMs: recoveryGateway.gatewayLatencyMs,
      note: `Recovered server result (${cached.status}) delivered to ${recoveryGateway.displayName}`,
    });

    recoverySteps.push(upstreamStep);
    emit?.('message:forwarded', upstreamStep);

    // Then forward the response over every individual reverse-route hop.
    for (let i = 0; i < returnPath.length - 1; i++) {
      const fromId = returnPath[i];
      const toId = returnPath[i + 1];

      const link = links.find(
        (l) =>
          (l.sourceId === fromId && l.destinationId === toId) ||
          (l.sourceId === toId && l.destinationId === fromId)
      );

      const legMs = link ? link.latencyMs : 25;

      const step = insertForwardStep(db, {
        messageId: recMsgId,
        transactionId,
        direction: 'RESPONSE',
        stepOrder: stepOrder++,
        fromNodeId: fromId,
        toNodeId: toId,
        status: 'DELIVERED',
        latencyMs: legMs,
        note: `Recovered response hop ${i + 1} returned toward ${txnRow.origin_device_id}`,
      });

      recoverySteps.push(step);
      emit?.('message:forwarded', step);
    }

    db.prepare(`
      UPDATE transactions
      SET status = ?, response_interrupted = 0, response_path_json = ?, retry_count = retry_count + 1,
          duplicate_attempts = duplicate_attempts + ?, failure_reason = NULL, updated_at = ?
      WHERE id = ?
    `).run(
      cached.status,
      JSON.stringify(returnPath),
      isDuplicateAttempt ? 1 : 0,
      now,
      transactionId
    );
    addTransactionStatus(db, transactionId, cached.status, `Recovered authoritative server status (${cached.status}) without duplicate processing.`);

    logNetworkEvent(
      db,
      'TRANSACTION_RECOVERED',
      'SUCCESS',
      `Recovered transaction ${transactionId} (${cached.status}) via ${route.path.join(' → ')} with zero duplicate financial impact.`,
      { deviceId: txnRow.origin_device_id, transactionId },
      emit
    );

    const recoveredTxn = getTransactionById(db, transactionId)!;
    emit?.('transaction:confirmed', recoveredTxn);
    return {
      transaction: recoveredTxn,
      steps: [...existingSteps, ...recoverySteps],
      serverResult: { ...cached, duplicatePrevented: true },
      duplicatePrevented: true,
      recovered: true,
    };
  }

  // Only transactions known not to have reached financial processing may be forwarded again.
  // PENDING, CONFIRMED, and DECLINED must be recovered from an authoritative cached result.
  if (
    txnRow.status === 'PENDING' ||
    txnRow.status === 'CONFIRMED' ||
    txnRow.status === 'DECLINED'
  ) {
    throw new Error(
      `Transaction ${transactionId} has status ${txnRow.status} but no cached authoritative result. Automatic retry is blocked to prevent duplicate financial processing.`
    );
  }

  const retryableStatuses = new Set(['NOT_SUBMITTED', 'FAILED', 'EXPIRED']);

  if (!retryableStatuses.has(String(txnRow.status))) {
    throw new Error(
      `Transaction ${transactionId} cannot be retried from status ${txnRow.status}. Only NOT_SUBMITTED, FAILED, and EXPIRED transactions can be forwarded again.`
    );
  }

  // Safe retry: the transaction did not reach financial processing.
  // Reuse the original transaction ID and idempotency identity.
  db.prepare(`
    UPDATE transactions
    SET retry_count = retry_count + 1,
        mode = ?,
        routing_mode = ?,
        failure_reason = NULL,
        updated_at = ?
    WHERE id = ?
  `).run(
    mode,
    routingMode,
    new Date().toISOString(),
    transactionId
  );

  return executeForwardingForTransaction(
    db,
    transactionId,
    { mode, routingMode, simulateLostResponse: false },
    emit
  );
}
