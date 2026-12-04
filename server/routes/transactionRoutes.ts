import crypto from 'crypto';
import { Router } from 'express';
import { z } from 'zod';
import { calculateMetrics } from '../analytics/analyticsService.ts';
import { getDb } from '../db/database.ts';
import { mapTransactionRow, resolveCounterpartyUser } from '../finance/transactionServer.ts';
import { deleteAccountTransaction } from '../finance/transactionDeletion.ts';
import { rateLimit, requireAuth } from '../middleware/auth.ts';
import {
  dispatchTransactionThroughNetwork,
  getTransactionById,
  getTransactionForwardingSteps,
  RealtimeEmitter,
  recoverOrRetryTransaction,
} from '../network/forwardingEngine.ts';

export function createTransactionRouter(emit: RealtimeEmitter): Router {
  const router = Router();

  router.get('/transactions', requireAuth, (req, res) => {
    const db = getDb();
    let rows: any[];
    if (req.user!.role === 'ADMIN' || req.user!.role === 'OPERATOR') {
      rows = db.prepare('SELECT * FROM transactions ORDER BY created_at DESC LIMIT 150').all();
    } else {
      rows = db
        .prepare('SELECT * FROM transactions WHERE origin_user_id = ? OR counterparty_user_id = ? ORDER BY created_at DESC LIMIT 150')
        .all(req.user!.id, req.user!.id);
    }
    res.json({ transactions: rows.map(mapTransactionRow) });
  });

  router.delete('/transactions/:id', requireAuth, rateLimit(20, 60_000), (req, res) => {
    const db = getDb();
    const result = deleteAccountTransaction(db, req.params.id, req.user!.id, req.user!.role);

    if (result.status === 'not_found') {
      res.status(404).json({ error: 'Transaction not found.' });
      return;
    }
    if (result.status === 'forbidden') {
      res.status(403).json({ error: 'Only agents or customers involved in a transaction may delete it.' });
      return;
    }
    if (result.status === 'too_recent') {
      res.status(409).json({
        error: 'Transactions can only be deleted after they are at least 7 days old.',
        availableAt: result.availableAt,
      });
      return;
    }
    if (result.status === 'invalid_created_at') {
      res.status(409).json({ error: 'This transaction has an invalid creation date and cannot be deleted.' });
      return;
    }

    emit('transaction:deleted', { transactionId: req.params.id });
    emit('metrics:updated', calculateMetrics(db));
    res.json({ deleted: true });
  });

  router.get('/transactions/:id', requireAuth, (req, res) => {
    const db = getDb();
    const txn = getTransactionById(db, req.params.id);
    if (!txn) {
      res.status(404).json({ error: 'Transaction not found.' });
      return;
    }

    if (
      req.user!.role !== 'ADMIN' &&
      req.user!.role !== 'OPERATOR' &&
      txn.originUserId !== req.user!.id &&
      txn.counterpartyUserId !== req.user!.id
    ) {
      res.status(403).json({ error: 'Access denied to inspect this transaction.' });
      return;
    }

    const steps = getTransactionForwardingSteps(db, txn.id);
    const statusHistory = db
      .prepare('SELECT * FROM transaction_status_history WHERE transaction_id = ? ORDER BY created_at ASC')
      .all(txn.id);
    const ledger = db
      .prepare('SELECT * FROM ledger_entries WHERE transaction_id = ? ORDER BY created_at ASC')
      .all(txn.id);

    res.json({ transaction: txn, steps, statusHistory, ledger });
  });

  router.get('/transactions/:id/messages', requireAuth, (req, res) => {
    const db = getDb();
    const txn = getTransactionById(db, req.params.id);
    if (!txn) {
      res.status(404).json({ error: 'Transaction not found.' });
      return;
    }
    if (
      req.user!.role !== 'ADMIN' &&
      req.user!.role !== 'OPERATOR' &&
      txn.originUserId !== req.user!.id &&
      txn.counterpartyUserId !== req.user!.id
    ) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    res.json({
      steps: getTransactionForwardingSteps(db, txn.id),
      messages: db.prepare('SELECT * FROM messages WHERE transaction_id = ? ORDER BY created_at ASC').all(txn.id),
    });
  });

  const initiateSchema = z.object({
    transactionId: z.string().min(4).max(64).optional(),
    idempotencyKey: z.string().min(4).max(120).optional(),
    originDeviceId: z.string().min(2),
    originUserId: z.string().optional(),
    type: z.enum([
      'CASH_DEPOSIT',
      'CASH_WITHDRAWAL',
      'C2C_TRANSFER',
      'BALANCE_ENQUIRY',
      'FLOAT_ENQUIRY',
      'BILL_PAYMENT',
    ]),
    amount: z.number().min(0).max(100000),
    counterpartyUserId: z.string().nullable().optional(),
    counterpartyAccount: z.string().nullable().optional(),
    mode: z.enum(['CONVENTIONAL', 'COOPERATIVE']).optional(),
    routingMode: z.enum(['BFS_SHORTEST_HOP', 'DIJKSTRA_WEIGHTED']).optional(),
    simulateLostResponse: z.boolean().optional(),
  });

  router.post('/transactions/initiate', requireAuth, rateLimit(60, 60_000), (req, res) => {
    const parsed = initiateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid transaction request.', details: parsed.error.flatten() });
      return;
    }

    const db = getDb();
    const requesterRole = req.user!.role;
    const isPrivileged = requesterRole === 'ADMIN' || requesterRole === 'OPERATOR';

    // Every transaction must originate from an existing device.
    const originDevice = db
      .prepare('SELECT id, user_id FROM devices WHERE id = ?')
      .get(parsed.data.originDeviceId) as { id: string; user_id: string | null } | undefined;

    if (!originDevice) {
      res.status(404).json({ error: 'Origin device not found.' });
      return;
    }

    // Customers and Agents may only transact from their own assigned devices.
    if (!isPrivileged && originDevice.user_id !== req.user!.id) {
      res.status(403).json({ error: 'You can only initiate transactions from your own assigned device.' });
      return;
    }

    // Preserve Admin/Operator simulation attribution behavior.
    let effectiveUserId = req.user!.id;

    if (parsed.data.originUserId && parsed.data.originUserId !== req.user!.id) {
      if (!isPrivileged) {
        res.status(403).json({ error: 'You cannot initiate transactions on behalf of another user.' });
        return;
      }
      effectiveUserId = parsed.data.originUserId;
    } else if (isPrivileged && originDevice.user_id) {
      effectiveUserId = originDevice.user_id;
    }

    const idempotencyKey = parsed.data.idempotencyKey ?? `IDEM-${crypto.randomUUID()}`;

    const deletedIdempotencyKey = db
      .prepare('SELECT 1 FROM deleted_transaction_idempotency_keys WHERE idempotency_key = ?')
      .get(idempotencyKey);
    if (deletedIdempotencyKey) {
      res.status(409).json({ error: 'This idempotency key belongs to a deleted transaction and cannot be reused.' });
      return;
    }

    // An existing key may only recover the exact same transaction request.
    const existingByIdempotencyKey = db
      .prepare('SELECT * FROM transactions WHERE idempotency_key = ?')
      .get(idempotencyKey) as any;

    if (existingByIdempotencyKey) {
      if (!isPrivileged && existingByIdempotencyKey.origin_user_id !== effectiveUserId) {
        res.status(403).json({ error: 'You are not authorized to recover this transaction.' });
        return;
      }

      const requestedCounterparty = resolveCounterpartyUser(
        db,
        parsed.data.counterpartyUserId,
        parsed.data.counterpartyAccount
      );
      const requestedCounterpartyUserId =
        requestedCounterparty?.id ?? parsed.data.counterpartyUserId ?? null;
      const requestedCounterpartyAccount = parsed.data.counterpartyAccount ?? null;

      const identityMismatch =
        (parsed.data.transactionId !== undefined &&
          existingByIdempotencyKey.id !== parsed.data.transactionId) ||
        existingByIdempotencyKey.origin_user_id !== effectiveUserId ||
        existingByIdempotencyKey.origin_device_id !== parsed.data.originDeviceId ||
        existingByIdempotencyKey.type !== parsed.data.type ||
        Number(existingByIdempotencyKey.amount) !== parsed.data.amount ||
        (existingByIdempotencyKey.counterparty_user_id ?? null) !== requestedCounterpartyUserId ||
        (existingByIdempotencyKey.counterparty_account ?? null) !== requestedCounterpartyAccount;

      if (identityMismatch) {
        res.status(409).json({
          error: 'Idempotency key is already associated with a different transaction request.',
        });
        return;
      }
    }

    const result = dispatchTransactionThroughNetwork(
      db,
      {
        transactionId: parsed.data.transactionId,
        idempotencyKey,
        originDeviceId: parsed.data.originDeviceId,
        originUserId: effectiveUserId,
        type: parsed.data.type,
        amount: parsed.data.amount,
        counterpartyUserId: parsed.data.counterpartyUserId,
        counterpartyAccount: parsed.data.counterpartyAccount,
        mode: parsed.data.mode,
        routingMode: parsed.data.routingMode,
        simulateLostResponse: parsed.data.simulateLostResponse,
      },
      emit
    );

    emit('metrics:updated', calculateMetrics(db));
    res.status(201).json(result);
  });

  router.post('/transactions/:id/retry', requireAuth, rateLimit(60, 60_000), (req, res) => {
    const db = getDb();
    const txn = getTransactionById(db, req.params.id);
    if (!txn) {
      res.status(404).json({ error: 'Transaction not found.' });
      return;
    }

    // Only Admin may override transaction ownership.
    // Operator privileges are for network operations, not unrestricted financial retries.
    const isAdmin = req.user!.role === 'ADMIN';

    if (!isAdmin && txn.originUserId !== req.user!.id) {
      res.status(403).json({
        error: 'Access denied. You can only retry transactions initiated by your own account.',
      });
      return;
    }

    const schema = z.object({
      mode: z.enum(['CONVENTIONAL', 'COOPERATIVE']).optional(),
      routingMode: z.enum(['BFS_SHORTEST_HOP', 'DIJKSTRA_WEIGHTED']).optional(),
    }).strict();

    const parsed = schema.safeParse(req.body ?? {});

    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid retry options.',
        details: parsed.error.flatten(),
      });
      return;
    }

    const result = recoverOrRetryTransaction(
      db,
      req.params.id,
      parsed.data,
      emit,
      true
    );

    emit('metrics:updated', calculateMetrics(db));
    res.json(result);
  });

  router.get('/ledger', requireAuth, (req, res) => {
    const db = getDb();
    let entries: any[];
    if (req.user!.role === 'ADMIN' || req.user!.role === 'OPERATOR') {
      entries = db.prepare('SELECT * FROM ledger_entries ORDER BY created_at DESC LIMIT 200').all();
    } else {
      entries = db
        .prepare('SELECT * FROM ledger_entries WHERE user_id = ? ORDER BY created_at DESC LIMIT 200')
        .all(req.user!.id);
    }
    res.json({
      entries: entries.map((e) => ({
        id: e.id,
        transactionId: e.transaction_id,
        accountType: e.account_type,
        userId: e.user_id,
        entryType: e.entry_type,
        amount: e.amount,
        balanceAfter: e.balance_after,
        description: e.description,
        createdAt: e.created_at,
      })),
    });
  });

  return router;
}
