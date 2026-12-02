import crypto from 'crypto';
import Database from 'better-sqlite3';
import {
  TransactionRecord,
  TransactionStatus,
  TransactionType,
  UserRole,
} from '../../src/types/coopmesh.ts';
import { TRANSACTION_LIMITS } from '../config/constants.ts';

export interface FinancialExecutionRequest {
  transactionId: string;
  idempotencyKey: string;
  originUserId: string;
  originDeviceId: string;
  type: TransactionType;
  amount: number;
  counterpartyUserId?: string | null;
  counterpartyAccount?: string | null;
}

export interface FinancialExecutionResult {
  transactionId: string;
  status: 'CONFIRMED' | 'DECLINED';
  duplicatePrevented: boolean;
  message: string;
  serverProcessingMs: number;
  resultingBalance?: number;
  resultingFloat?: number;
  counterpartyBalance?: number;
}

function recordStatusHistory(
  db: Database.Database,
  transactionId: string,
  status: TransactionStatus,
  note: string,
  timestamp: string
): void {
  db.prepare(`
    INSERT INTO transaction_status_history (id, transaction_id, status, note, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(`TSH-${crypto.randomUUID().slice(0, 8)}`, transactionId, status, note, timestamp);
}

export function resolveCounterpartyUser(
  db: Database.Database,
  counterpartyUserId?: string | null,
  counterpartyAccount?: string | null
): { id: string; full_name: string; role: UserRole; is_active: number } | null {
  if (counterpartyUserId) {
    const row = db
      .prepare('SELECT id, full_name, role, is_active FROM users WHERE id = ?')
      .get(counterpartyUserId) as { id: string; full_name: string; role: UserRole; is_active: number } | undefined;
    if (row) return row;
  }
  if (counterpartyAccount) {
    const clean = counterpartyAccount.trim();
    const row = db
      .prepare('SELECT id, full_name, role, is_active FROM users WHERE id = ? OR email = ? OR phone_number = ?')
      .get(clean, clean, clean) as { id: string; full_name: string; role: UserRole; is_active: number } | undefined;
    if (row) return row;
  }
  return null;
}

/**
 * Route-independent Mobile Money Transaction Server processor.
 * Uses SQLite BEGIN IMMEDIATE + double-entry ledger + idempotency key protection.
 */
export function processFinancialTransactionOnServer(
  db: Database.Database,
  req: FinancialExecutionRequest
): FinancialExecutionResult {
  const startHr = performance.now();
  const now = new Date().toISOString();
  const requestHash = crypto
    .createHash('sha256')
    .update(JSON.stringify({
      type: req.type,
      originUserId: req.originUserId,
      counterpartyUserId: req.counterpartyUserId ?? null,
      amount: req.amount,
    }))
    .digest('hex');

  const execTx = db.transaction((): FinancialExecutionResult => {
    // 1. Idempotency check
    const existingIdem = db
      .prepare('SELECT * FROM idempotency_records WHERE idempotency_key = ?')
      .get(req.idempotencyKey) as
      | {
          idempotency_key: string;
          transaction_id: string;
          origin_user_id: string;
          request_hash: string;
          response_json: string | null;
        }
      | undefined;

    if (existingIdem) {
      // A cached result is only valid for the exact original request.
      // Never allow a conflicting request to reuse or overwrite its key.
      const cachedOriginUser = db
        .prepare('SELECT id, is_active FROM users WHERE id = ?')
        .get(req.originUserId) as { id: string; is_active: number } | undefined;

      if (!cachedOriginUser || cachedOriginUser.is_active !== 1) {
        throw new Error('Originating user account is invalid or inactive.');
      }

      const existingTransaction = db
        .prepare(`
          SELECT id, origin_user_id, origin_device_id, type, amount,
                 counterparty_user_id, counterparty_account
          FROM transactions
          WHERE id = ?
        `)
        .get(existingIdem.transaction_id) as {
          id: string;
          origin_user_id: string;
          origin_device_id: string;
          type: TransactionType;
          amount: number;
          counterparty_user_id: string | null;
          counterparty_account: string | null;
        } | undefined;

      const identityMismatch =
        existingIdem.transaction_id !== req.transactionId ||
        existingIdem.origin_user_id !== req.originUserId ||
        existingIdem.request_hash !== requestHash ||
        !existingTransaction ||
        existingTransaction.id !== req.transactionId ||
        existingTransaction.origin_user_id !== req.originUserId ||
        existingTransaction.origin_device_id !== req.originDeviceId ||
        existingTransaction.type !== req.type ||
        Number(existingTransaction.amount) !== req.amount ||
        (req.counterpartyUserId !== undefined &&
          (existingTransaction.counterparty_user_id ?? null) !== req.counterpartyUserId) ||
        (existingTransaction.counterparty_account ?? null) !==
          (req.counterpartyAccount ?? null);

      if (identityMismatch) {
        throw new Error(
          'Idempotency key conflict: this key is already associated with a different transaction request.'
        );
      }

      if (!existingIdem.response_json) {
        throw new Error(
          'Idempotency record exists without an authoritative cached result; financial reprocessing is blocked.'
        );
      }

      if (existingIdem.response_json) {
        db.prepare(`
          UPDATE transactions
          SET duplicate_attempts = duplicate_attempts + 1, updated_at = ?
          WHERE id = ?
        `).run(now, existingIdem.transaction_id);

        db.prepare(`
          INSERT INTO audit_logs (id, user_id, action, resource_type, resource_id, details_json, created_at)
          VALUES (?, ?, 'DUPLICATE_TXN_SUPPRESSED', 'TRANSACTION', ?, ?, ?)
        `).run(
          `AUD-${crypto.randomUUID().slice(0, 8)}`,
          req.originUserId,
          existingIdem.transaction_id,
          JSON.stringify({ idempotencyKey: req.idempotencyKey }),
          now
        );

        const cached = JSON.parse(existingIdem.response_json) as FinancialExecutionResult;
        return {
          ...cached,
          duplicatePrevented: true,
          message: `Duplicate prevented: returned authoritative server outcome (${cached.status}).`,
        };
      }
    }

    // 2. Authenticate & load origin user
    const originUser = db
      .prepare('SELECT id, full_name, role, is_active FROM users WHERE id = ?')
      .get(req.originUserId) as { id: string; full_name: string; role: UserRole; is_active: number } | undefined;

    const decline = (reason: string): FinancialExecutionResult => {
      const procMs = Math.max(4, Math.round(performance.now() - startHr));
      const res: FinancialExecutionResult = {
        transactionId: req.transactionId,
        status: 'DECLINED',
        duplicatePrevented: false,
        message: reason,
        serverProcessingMs: procMs,
      };
      db.prepare(`
        UPDATE transactions
        SET status = 'DECLINED', failure_reason = ?, server_processing_ms = ?, updated_at = ?, completed_at = ?
        WHERE id = ?
      `).run(reason, procMs, now, now, req.transactionId);
      recordStatusHistory(db, req.transactionId, 'DECLINED', reason, now);
      db.prepare(`
        INSERT OR REPLACE INTO idempotency_records (idempotency_key, transaction_id, origin_user_id, request_hash, response_json, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(req.idempotencyKey, req.transactionId, req.originUserId, requestHash, JSON.stringify(res), now, now);
      return res;
    };

    if (!originUser || originUser.is_active !== 1) {
      return decline('Originating user account is invalid or inactive.');
    }

    // 3. Validate amount & transaction type
    const isEnquiry = req.type === 'BALANCE_ENQUIRY' || req.type === 'FLOAT_ENQUIRY';
    if (!isEnquiry) {
      if (!Number.isFinite(req.amount) || req.amount < TRANSACTION_LIMITS.MIN_AMOUNT_ZMW) {
        return decline(`Invalid amount: minimum transaction is K${TRANSACTION_LIMITS.MIN_AMOUNT_ZMW}.`);
      }
      if (req.amount > TRANSACTION_LIMITS.MAX_SINGLE_TXN_ZMW) {
        return decline(`Transaction limit exceeded: maximum single transaction is K${TRANSACTION_LIMITS.MAX_SINGLE_TXN_ZMW.toLocaleString()}.`);
      }
    }

    const amount = isEnquiry ? 0 : Math.round(req.amount * 100) / 100;

    // 4. Execute type-specific atomic double-entry ledger logic
    if (req.type === 'BALANCE_ENQUIRY') {
      if (!['CUSTOMER', 'AGENT', 'ADMIN'].includes(originUser.role)) {
        return decline('Only Customer, Agent, or Admin accounts may perform a balance enquiry.');
      }
      const wallet = db
        .prepare('SELECT balance FROM wallets WHERE user_id = ?')
        .get(originUser.id) as { balance: number } | undefined;
      if (!wallet) return decline('Customer wallet not found.');
      const procMs = Math.max(4, Math.round(performance.now() - startHr));
      const res: FinancialExecutionResult = {
        transactionId: req.transactionId,
        status: 'CONFIRMED',
        duplicatePrevented: false,
        message: `Authoritative wallet balance: K${wallet.balance.toFixed(2)}`,
        serverProcessingMs: procMs,
        resultingBalance: wallet.balance,
      };
      db.prepare(`
        UPDATE transactions SET status = 'CONFIRMED', server_processing_ms = ?, updated_at = ?, completed_at = ?
        WHERE id = ?
      `).run(procMs, now, now, req.transactionId);
      recordStatusHistory(db, req.transactionId, 'CONFIRMED', res.message, now);
      db.prepare(`
        INSERT OR REPLACE INTO idempotency_records (idempotency_key, transaction_id, origin_user_id, request_hash, response_json, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(req.idempotencyKey, req.transactionId, req.originUserId, requestHash, JSON.stringify(res), now, now);
      return res;
    }

    if (req.type === 'FLOAT_ENQUIRY') {
      if (originUser.role !== 'AGENT' && originUser.role !== 'ADMIN') {
        return decline('Only Agent accounts may perform a float enquiry.');
      }
      const flt = db
        .prepare('SELECT float_balance FROM agent_floats WHERE user_id = ?')
        .get(originUser.id) as { float_balance: number } | undefined;
      if (!flt) return decline('Agent float account not found.');
      const procMs = Math.max(4, Math.round(performance.now() - startHr));
      const res: FinancialExecutionResult = {
        transactionId: req.transactionId,
        status: 'CONFIRMED',
        duplicatePrevented: false,
        message: `Authoritative agent float: K${flt.float_balance.toFixed(2)}`,
        serverProcessingMs: procMs,
        resultingFloat: flt.float_balance,
      };
      db.prepare(`
        UPDATE transactions SET status = 'CONFIRMED', server_processing_ms = ?, updated_at = ?, completed_at = ?
        WHERE id = ?
      `).run(procMs, now, now, req.transactionId);
      recordStatusHistory(db, req.transactionId, 'CONFIRMED', res.message, now);
      db.prepare(`
        INSERT OR REPLACE INTO idempotency_records (idempotency_key, transaction_id, origin_user_id, request_hash, response_json, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(req.idempotencyKey, req.transactionId, req.originUserId, requestHash, JSON.stringify(res), now, now);
      return res;
    }

    if (req.type === 'CASH_DEPOSIT') {
      // Agent float -> Customer wallet
      if (originUser.role !== 'AGENT' && originUser.role !== 'ADMIN') {
        return decline('Only an authorized Mobile Money Agent can initiate a customer cash deposit.');
      }
      const customer = resolveCounterpartyUser(db, req.counterpartyUserId, req.counterpartyAccount);
      if (!customer || customer.is_active !== 1 || customer.role !== 'CUSTOMER') {
        return decline('Target must be an active Customer account.');
      }
      if (customer.id === originUser.id) {
        return decline('Cannot deposit to your own account.');
      }
      const agentFloat = db
        .prepare('SELECT float_balance FROM agent_floats WHERE user_id = ?')
        .get(originUser.id) as { float_balance: number } | undefined;
      const custWallet = db
        .prepare('SELECT balance FROM wallets WHERE user_id = ?')
        .get(customer.id) as { balance: number } | undefined;
      if (!agentFloat || !custWallet) {
        return decline('Missing agent float or customer wallet record.');
      }
      if (agentFloat.float_balance < amount) {
        return decline(`Insufficient agent float: available K${agentFloat.float_balance.toFixed(2)}, required K${amount.toFixed(2)}.`);
      }

      const newFloat = Number((agentFloat.float_balance - amount).toFixed(2));
      const newCustBalance = Number((custWallet.balance + amount).toFixed(2));

      db.prepare('UPDATE agent_floats SET float_balance = ?, updated_at = ? WHERE user_id = ?').run(newFloat, now, originUser.id);
      db.prepare('UPDATE wallets SET balance = ?, updated_at = ? WHERE user_id = ?').run(newCustBalance, now, customer.id);

      const insertLedger = db.prepare(`
        INSERT INTO ledger_entries (id, transaction_id, account_type, user_id, entry_type, amount, balance_after, description, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      insertLedger.run(`LDG-${crypto.randomUUID().slice(0, 8)}`, req.transactionId, 'AGENT_FLOAT', originUser.id, 'DEBIT', amount, newFloat, `Cash deposit to ${customer.full_name}`, now);
      insertLedger.run(`LDG-${crypto.randomUUID().slice(0, 8)}`, req.transactionId, 'CUSTOMER_WALLET', customer.id, 'CREDIT', amount, newCustBalance, `Cash deposit from ${originUser.full_name}`, now);

      const procMs = Math.max(5, Math.round(performance.now() - startHr));
      const res: FinancialExecutionResult = {
        transactionId: req.transactionId,
        status: 'CONFIRMED',
        duplicatePrevented: false,
        message: `Deposited K${amount.toFixed(2)} to ${customer.full_name}.`,
        serverProcessingMs: procMs,
        resultingFloat: newFloat,
        counterpartyBalance: newCustBalance,
      };
      db.prepare(`
        UPDATE transactions
        SET status = 'CONFIRMED', counterparty_user_id = ?, server_processing_ms = ?, updated_at = ?, completed_at = ?
        WHERE id = ?
      `).run(customer.id, procMs, now, now, req.transactionId);
      recordStatusHistory(db, req.transactionId, 'CONFIRMED', res.message, now);
      db.prepare(`
        INSERT OR REPLACE INTO idempotency_records (idempotency_key, transaction_id, origin_user_id, request_hash, response_json, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(req.idempotencyKey, req.transactionId, req.originUserId, requestHash, JSON.stringify(res), now, now);
      return res;
    }

    if (req.type === 'CASH_WITHDRAWAL') {
      // Customer wallet -> Agent float
      let customerId: string;
      let agentId: string;

      if (originUser.role === 'AGENT') {
        return decline('Agent-initiated cash withdrawals are not allowed. The customer must authorize and initiate the withdrawal.');
      } else {
        if (originUser.role !== 'CUSTOMER') {
          return decline('Only Customer or Agent accounts may initiate a cash withdrawal.');
        }

        const agent = resolveCounterpartyUser(db, req.counterpartyUserId, req.counterpartyAccount);
        if (!agent || agent.role !== 'AGENT' || agent.is_active !== 1) {
          return decline('Valid Mobile Money Agent required for withdrawal.');
        }
        customerId = originUser.id;
        agentId = agent.id;
      }

      const custWallet = db
        .prepare('SELECT balance FROM wallets WHERE user_id = ?')
        .get(customerId) as { balance: number } | undefined;
      const agentFloat = db
        .prepare('SELECT float_balance FROM agent_floats WHERE user_id = ?')
        .get(agentId) as { float_balance: number } | undefined;
      if (!custWallet || !agentFloat) {
        return decline('Missing customer wallet or agent float account.');
      }
      if (custWallet.balance < amount) {
        return decline(`Insufficient wallet balance: available K${custWallet.balance.toFixed(2)}, requested K${amount.toFixed(2)}.`);
      }

      const newCustBalance = Number((custWallet.balance - amount).toFixed(2));
      const newFloat = Number((agentFloat.float_balance + amount).toFixed(2));

      db.prepare('UPDATE wallets SET balance = ?, updated_at = ? WHERE user_id = ?').run(newCustBalance, now, customerId);
      db.prepare('UPDATE agent_floats SET float_balance = ?, updated_at = ? WHERE user_id = ?').run(newFloat, now, agentId);

      const insertLedger = db.prepare(`
        INSERT INTO ledger_entries (id, transaction_id, account_type, user_id, entry_type, amount, balance_after, description, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      insertLedger.run(`LDG-${crypto.randomUUID().slice(0, 8)}`, req.transactionId, 'CUSTOMER_WALLET', customerId, 'DEBIT', amount, newCustBalance, `Cash withdrawal via agent ${agentId}`, now);
      insertLedger.run(`LDG-${crypto.randomUUID().slice(0, 8)}`, req.transactionId, 'AGENT_FLOAT', agentId, 'CREDIT', amount, newFloat, `Cash withdrawal from customer ${customerId}`, now);

      const procMs = Math.max(5, Math.round(performance.now() - startHr));
      const res: FinancialExecutionResult = {
        transactionId: req.transactionId,
        status: 'CONFIRMED',
        duplicatePrevented: false,
        message: `Withdrawal of K${amount.toFixed(2)} confirmed.`,
        serverProcessingMs: procMs,
        resultingBalance: newCustBalance,
        resultingFloat: newFloat,
      };
      db.prepare(`
        UPDATE transactions
        SET status = 'CONFIRMED', counterparty_user_id = ?, server_processing_ms = ?, updated_at = ?, completed_at = ?
        WHERE id = ?
      `).run(agentId, procMs, now, now, req.transactionId);
      recordStatusHistory(db, req.transactionId, 'CONFIRMED', res.message, now);
      db.prepare(`
        INSERT OR REPLACE INTO idempotency_records (idempotency_key, transaction_id, origin_user_id, request_hash, response_json, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(req.idempotencyKey, req.transactionId, req.originUserId, requestHash, JSON.stringify(res), now, now);
      return res;
    }

    if (req.type === 'C2C_TRANSFER' || req.type === 'BILL_PAYMENT') {
      if (originUser.role !== 'CUSTOMER') {
        return decline('Only Customer accounts may initiate transfers or bill payments.');
      }

      const recipient =
        req.type === 'BILL_PAYMENT'
          ? resolveCounterpartyUser(db, 'USR-BILLER-ZESCO', null)
          : resolveCounterpartyUser(db, req.counterpartyUserId, req.counterpartyAccount);

      if (!recipient || recipient.is_active !== 1) {
        return decline('Recipient account not found or inactive.');
      }

      if (req.type === 'C2C_TRANSFER' && recipient.role !== 'CUSTOMER') {
        return decline('P2P transfers may only be sent to another Customer account.');
      }

      if (
        req.type === 'BILL_PAYMENT' &&
        (recipient.id !== 'USR-BILLER-ZESCO' || recipient.role !== 'CUSTOMER')
      ) {
        return decline('Bill payments must be directed to the designated ZESCO biller account.');
      }

      if (recipient.id === originUser.id) {
        return decline('Cannot transfer funds to your own wallet.');
      }

      const senderWallet = db
        .prepare('SELECT balance FROM wallets WHERE user_id = ?')
        .get(originUser.id) as { balance: number } | undefined;
      const recipientWallet = db
        .prepare('SELECT balance FROM wallets WHERE user_id = ?')
        .get(recipient.id) as { balance: number } | undefined;
      if (!senderWallet || !recipientWallet) {
        return decline('Sender or recipient wallet missing.');
      }
      if (senderWallet.balance < amount) {
        return decline(`Insufficient wallet balance: available K${senderWallet.balance.toFixed(2)}, required K${amount.toFixed(2)}.`);
      }

      const newSenderBal = Number((senderWallet.balance - amount).toFixed(2));
      const newRecipientBal = Number((recipientWallet.balance + amount).toFixed(2));

      db.prepare('UPDATE wallets SET balance = ?, updated_at = ? WHERE user_id = ?').run(newSenderBal, now, originUser.id);
      db.prepare('UPDATE wallets SET balance = ?, updated_at = ? WHERE user_id = ?').run(newRecipientBal, now, recipient.id);

      const insertLedger = db.prepare(`
        INSERT INTO ledger_entries (id, transaction_id, account_type, user_id, entry_type, amount, balance_after, description, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      insertLedger.run(
        `LDG-${crypto.randomUUID().slice(0, 8)}`,
        req.transactionId,
        'CUSTOMER_WALLET',
        originUser.id,
        'DEBIT',
        amount,
        newSenderBal,
        `${req.type === 'BILL_PAYMENT' ? 'Bill payment' : 'Transfer'} to ${recipient.full_name}`,
        now
      );
      insertLedger.run(
        `LDG-${crypto.randomUUID().slice(0, 8)}`,
        req.transactionId,
        req.type === 'BILL_PAYMENT' ? 'BILLER' : 'CUSTOMER_WALLET',
        recipient.id,
        'CREDIT',
        amount,
        newRecipientBal,
        `Received from ${originUser.full_name}`,
        now
      );

      const procMs = Math.max(5, Math.round(performance.now() - startHr));
      const res: FinancialExecutionResult = {
        transactionId: req.transactionId,
        status: 'CONFIRMED',
        duplicatePrevented: false,
        message: `${req.type === 'BILL_PAYMENT' ? 'Paid' : 'Transferred'} K${amount.toFixed(2)} to ${recipient.full_name}.`,
        serverProcessingMs: procMs,
        resultingBalance: newSenderBal,
        counterpartyBalance: newRecipientBal,
      };
      db.prepare(`
        UPDATE transactions
        SET status = 'CONFIRMED', counterparty_user_id = ?, server_processing_ms = ?, updated_at = ?, completed_at = ?
        WHERE id = ?
      `).run(recipient.id, procMs, now, now, req.transactionId);
      recordStatusHistory(db, req.transactionId, 'CONFIRMED', res.message, now);
      db.prepare(`
        INSERT OR REPLACE INTO idempotency_records (idempotency_key, transaction_id, origin_user_id, request_hash, response_json, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(req.idempotencyKey, req.transactionId, req.originUserId, requestHash, JSON.stringify(res), now, now);
      return res;
    }

    return decline(`Unsupported transaction type: ${req.type}`);
  });

  return execTx.immediate();
}

export function mapTransactionRow(row: {
  id: string;
  idempotency_key: string;
  type: TransactionType;
  mode: 'CONVENTIONAL' | 'COOPERATIVE';
  routing_mode: 'BFS_SHORTEST_HOP' | 'DIJKSTRA_WEIGHTED';
  origin_device_id: string;
  origin_user_id: string;
  counterparty_user_id: string | null;
  counterparty_account: string | null;
  amount: number;
  status: TransactionStatus;
  route_path_json: string;
  response_path_json: string;
  hop_count: number;
  gateway_id: string | null;
  estimated_latency_ms: number;
  actual_latency_ms: number | null;
  server_processing_ms: number | null;
  retry_count: number;
  duplicate_attempts: number;
  failure_reason: string | null;
  response_interrupted: number;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}): TransactionRecord {
  return {
    id: row.id,
    idempotencyKey: row.idempotency_key,
    type: row.type,
    mode: row.mode,
    routingMode: row.routing_mode,
    originDeviceId: row.origin_device_id,
    originUserId: row.origin_user_id,
    counterpartyUserId: row.counterparty_user_id,
    counterpartyAccount: row.counterparty_account,
    amount: row.amount,
    status: row.status,
    routePath: JSON.parse(row.route_path_json || '[]'),
    responsePath: JSON.parse(row.response_path_json || '[]'),
    hopCount: row.hop_count,
    gatewayId: row.gateway_id,
    estimatedLatencyMs: row.estimated_latency_ms,
    actualLatencyMs: row.actual_latency_ms,
    serverProcessingMs: row.server_processing_ms,
    retryCount: row.retry_count,
    duplicateAttempts: row.duplicate_attempts,
    failureReason: row.failure_reason,
    responseInterrupted: row.response_interrupted === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at,
  };
}

