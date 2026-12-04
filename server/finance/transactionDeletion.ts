import crypto from 'crypto';
import Database from 'better-sqlite3';
import { UserRole } from '../../src/types/coopmesh.ts';

const TRANSACTION_DELETE_DELAY_MS = 7 * 24 * 60 * 60 * 1000;

type TransactionDeletionResult =
  | { status: 'deleted' }
  | { status: 'not_found' }
  | { status: 'forbidden' }
  | { status: 'too_recent'; availableAt: string }
  | { status: 'invalid_created_at' };

export function deleteAccountTransaction(
  db: Database.Database,
  transactionId: string,
  userId: string,
  role: UserRole,
  nowMs = Date.now()
): TransactionDeletionResult {
  if (role !== 'AGENT' && role !== 'CUSTOMER') {
    return { status: 'forbidden' };
  }

  const deleteTransaction = db.transaction((): TransactionDeletionResult => {
    const transaction = db
      .prepare(`
        SELECT id, idempotency_key, origin_user_id, counterparty_user_id, created_at
        FROM transactions
        WHERE id = ?
      `)
      .get(transactionId) as
      | {
          id: string;
          idempotency_key: string;
          origin_user_id: string;
          counterparty_user_id: string | null;
          created_at: string;
        }
      | undefined;

    if (!transaction) {
      return { status: 'not_found' };
    }

    if (transaction.origin_user_id !== userId && transaction.counterparty_user_id !== userId) {
      return { status: 'forbidden' };
    }

    const createdAtMs = Date.parse(transaction.created_at);
    if (!Number.isFinite(createdAtMs)) {
      return { status: 'invalid_created_at' };
    }

    const availableAtMs = createdAtMs + TRANSACTION_DELETE_DELAY_MS;
    if (nowMs < availableAtMs) {
      return { status: 'too_recent', availableAt: new Date(availableAtMs).toISOString() };
    }

    const deletedAt = new Date(nowMs).toISOString();
    db.prepare(`
      INSERT INTO deleted_transaction_idempotency_keys (idempotency_key, deleted_at)
      VALUES (?, ?)
    `).run(transaction.idempotency_key, deletedAt);
    db.prepare('DELETE FROM network_events WHERE transaction_id = ?').run(transaction.id);
    db.prepare(`
      DELETE FROM audit_logs
      WHERE resource_type = 'TRANSACTION' AND resource_id = ?
    `).run(transaction.id);
    db.prepare('DELETE FROM transactions WHERE id = ?').run(transaction.id);
    db.prepare(`
      INSERT INTO audit_logs (id, user_id, action, resource_type, resource_id, details_json, created_at)
      VALUES (?, ?, 'TRANSACTION_DELETED', 'TRANSACTION', ?, ?, ?)
    `).run(
      `AUD-${crypto.randomUUID().slice(0, 8)}`,
      userId,
      transaction.id,
      JSON.stringify({ deletedAt }),
      deletedAt
    );

    return { status: 'deleted' };
  });

  return deleteTransaction.immediate();
}
