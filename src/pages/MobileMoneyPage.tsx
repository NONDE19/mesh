import React, { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, RefreshCw, Send } from 'lucide-react';
import { MessageFlowPanel } from '../components/MessageFlowPanel';
import { CellularIndicator, TxnStatusIndicator } from '../components/StatusText';
import { useAuth } from '../context/AuthContext';
import { useSimulation } from '../context/SimulationContext';
import { apiRequest } from '../services/api';
import {
  LedgerEntry,
  MessageForwardingStep,
  TransactionRecord,
  TransactionType,
} from '../types/coopmesh';

interface AccountSummary {
  id: string;
  fullName: string;
  phoneNumber: string;
  role: string;
}

export function MobileMoneyPage() {
  const { user, refreshProfile } = useAuth();
  const { state, transactions, lastDispatch, setLastDispatch, updateConfig, refreshAll } = useSimulation();
  const [accounts, setAccounts] = useState<AccountSummary[]>([]);
  const [ledger, setLedger] = useState<LedgerEntry[]>([]);
  const [historyExpanded, setHistoryExpanded] = useState(false);
  const [ledgerExpanded, setLedgerExpanded] = useState(false);
  const [type, setType] = useState<TransactionType>(user?.role === 'AGENT' ? 'CASH_DEPOSIT' : 'C2C_TRANSFER');
  const [counterpartyId, setCounterpartyId] = useState(user?.role === 'AGENT' ? 'USR-CUST-1' : 'USR-CUST-2');
  const [amount, setAmount] = useState('50');
  const [originDeviceId, setOriginDeviceId] = useState(user?.deviceId || 'DEV-AGENT-A');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const loadLedgerAndDirectory = () => {
    apiRequest<{ accounts: AccountSummary[] }>('/api/auth/directory')
      .then((res) => setAccounts(res.accounts))
      .catch(() => {});
    apiRequest<{ entries: LedgerEntry[] }>('/api/ledger')
      .then((res) => setLedger(res.entries))
      .catch(() => {});
  };

  useEffect(() => {
    loadLedgerAndDirectory();
    if (user?.deviceId) {
      setOriginDeviceId(user.deviceId);
    }
  }, [user]);

  if (!user || !state) {
    return <div className="text-sm text-slate-500">Loading wallet...</div>;
  }

  const originDev = state.devices.find((d) => d.id === originDeviceId) ?? state.devices[0];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      const res = await apiRequest<{
        transaction: TransactionRecord;
        steps: MessageForwardingStep[];
        serverResult: { message: string } | null;
        duplicatePrevented: boolean;
        recovered: boolean;
      }>('/api/transactions/initiate', {
        method: 'POST',
        body: JSON.stringify({
          originDeviceId: originDev.id,
          originUserId: user.role === 'ADMIN' || user.role === 'OPERATOR' ? originDev.userId ?? user.id : user.id,
          type,
          amount: type === 'BALANCE_ENQUIRY' || type === 'FLOAT_ENQUIRY' ? 0 : Number(amount),
          counterpartyUserId:
            type === 'BALANCE_ENQUIRY' || type === 'FLOAT_ENQUIRY' || type === 'BILL_PAYMENT'
              ? null
              : counterpartyId,
          mode: state.config.communicationMode,
          routingMode: state.config.routingMode,
        }),
      });
      setLastDispatch(res);
      setNotice({
        kind: res.transaction.status === 'CONFIRMED' ? 'ok' : 'err',
        text:
          res.serverResult?.message ??
          res.transaction.failureReason ??
          `Transaction status: ${res.transaction.status}`,
      });
      await Promise.all([refreshProfile(), refreshAll()]);
      loadLedgerAndDirectory();
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : 'Transaction failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleRetry = async (txnId: string) => {
    setBusy(true);
    try {
      const res = await apiRequest<{
        transaction: TransactionRecord;
        steps: MessageForwardingStep[];
        duplicatePrevented: boolean;
        recovered: boolean;
      }>(`/api/transactions/${txnId}/retry`, {
        method: 'POST',
        body: JSON.stringify({
          mode: state.config.communicationMode,
          routingMode: state.config.routingMode,
        }),
      });
      setLastDispatch(res);
      await Promise.all([refreshProfile(), refreshAll()]);
      loadLedgerAndDirectory();
    } finally {
      setBusy(false);
    }
  };

  const allowedTypes: Array<{ value: TransactionType; label: string }> =
    user.role === 'AGENT'
      ? [
          { value: 'CASH_DEPOSIT', label: 'Cash Deposit (Agent Float → Customer)' },
          { value: 'CASH_WITHDRAWAL', label: 'Cash Withdrawal (Customer → Agent Float)' },
          { value: 'FLOAT_ENQUIRY', label: 'Agent Float Enquiry' },
          { value: 'BALANCE_ENQUIRY', label: 'Wallet Balance Enquiry' },
        ]
      : user.role === 'CUSTOMER'
      ? [
          { value: 'C2C_TRANSFER', label: 'Customer-to-Customer Transfer' },
          { value: 'CASH_WITHDRAWAL', label: 'Request Cash Withdrawal at Agent' },
          { value: 'BILL_PAYMENT', label: 'Pay Rural Power Utility (Simulated)' },
          { value: 'BALANCE_ENQUIRY', label: 'Authoritative Balance Enquiry' },
        ]
      : [
          { value: 'CASH_DEPOSIT', label: 'Cash Deposit' },
          { value: 'CASH_WITHDRAWAL', label: 'Cash Withdrawal' },
          { value: 'C2C_TRANSFER', label: 'C2C Transfer' },
          { value: 'BILL_PAYMENT', label: 'Bill Payment' },
          { value: 'BALANCE_ENQUIRY', label: 'Balance Enquiry' },
          { value: 'FLOAT_ENQUIRY', label: 'Float Enquiry' },
        ];

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* Wallet & Connectivity Header Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Customer Wallet Balance (Virtual)</div>
          <div className="text-3xl font-display font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
            K{user.walletBalance.toLocaleString(undefined, { minimumFractionDigits: 2 })}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">{user.fullName} · {user.phoneNumber}</div>
        </div>

        <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Agent Float Balance (Virtual)</div>
          <div className="text-3xl font-display font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
            K{user.agentFloat.toLocaleString(undefined, { minimumFractionDigits: 2 })}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {user.role === 'AGENT' ? 'Authoritative float reconciled with ledger' : 'Available on Agent accounts'}
          </div>
        </div>

        <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Origin Device & Transport Mode</div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">{originDev.displayName}</span>
            <CellularIndicator state={originDev.cellularState} strength={originDev.cellularSignalStrength} />
          </div>
          <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => updateConfig({ communicationMode: 'CONVENTIONAL' })}
              className={`flex-1 py-1 text-xs font-medium rounded-md ${
                state.config.communicationMode === 'CONVENTIONAL'
                  ? 'bg-amber-600 text-white'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Conventional
            </button>
            <button
              type="button"
              onClick={() => updateConfig({ communicationMode: 'COOPERATIVE' })}
              className={`flex-1 py-1 text-xs font-medium rounded-md ${
                state.config.communicationMode === 'COOPERATIVE'
                  ? 'bg-cyan-600 text-white'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Cooperative
            </button>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Transaction Form */}
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-5 p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4"
        >
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            {user.role === 'AGENT' ? 'Process a Customer Transaction' : 'Initiate Mobile Money Transaction'}
          </h2>

          {(user.role === 'ADMIN' || user.role === 'OPERATOR') && (
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Originating Device</label>
              <select
                value={originDeviceId}
                onChange={(e) => setOriginDeviceId(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700"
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
          )}

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Operation</label>
            <select
              value={type}
              onChange={(e) => setType(e.target.value as TransactionType)}
              className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700"
            >
              {allowedTypes.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          {type !== 'BALANCE_ENQUIRY' && type !== 'FLOAT_ENQUIRY' && type !== 'BILL_PAYMENT' && (
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                {type === 'CASH_WITHDRAWAL' && user.role === 'CUSTOMER' ? 'Select Agent' : 'Select Recipient / Customer'}
              </label>
              <select
                value={counterpartyId}
                onChange={(e) => setCounterpartyId(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700"
              >
                {accounts
                  .filter((a) => a.id !== user.id)
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.fullName} · {a.phoneNumber} ({a.role})
                    </option>
                  ))}
              </select>
            </div>
          )}

          {type !== 'BALANCE_ENQUIRY' && type !== 'FLOAT_ENQUIRY' && (
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Amount (ZMW / K)</label>
              <input
                type="number"
                min="1"
                max="25000"
                step="0.01"
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700"
              />
            </div>
          )}

          {notice && (
            <div
              className={`p-3 rounded-lg text-xs border ${
                notice.kind === 'ok'
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                  : 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300'
              }`}
            >
              {notice.text}
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white text-xs font-medium rounded-lg transition-colors"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Submit Transaction ({state.config.communicationMode})</span>
          </button>
        </form>

        {/* Live Trace & Ledger */}
        <div className="lg:col-span-7 space-y-5">
          <MessageFlowPanel
            transaction={lastDispatch?.transaction ?? null}
            steps={lastDispatch?.steps ?? []}
            duplicatePrevented={lastDispatch?.duplicatePrevented}
            recovered={lastDispatch?.recovered}
            onRetryOrRecover={handleRetry}
          />

          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Account Transaction History</h3>
              <div className="flex items-center gap-3">
                <span className="text-xs text-slate-500 dark:text-slate-400">{transactions.length} records</span>
                <button
                  type="button"
                  onClick={() => setHistoryExpanded((expanded) => !expanded)}
                  aria-expanded={historyExpanded}
                  aria-controls="mobile-money-transaction-history"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  {historyExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                  <span>{historyExpanded ? 'Hide history' : 'Show history'}</span>
                </button>
              </div>
            </div>
            <div id="mobile-money-transaction-history" hidden={!historyExpanded} className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="px-4 py-2.5">Txn ID</th>
                    <th className="px-4 py-2.5">Type</th>
                    <th className="px-4 py-2.5 text-right">Amount</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {transactions.slice(0, 8).map((t) => (
                    <tr key={t.id}>
                      <td className="px-4 py-2.5 font-mono">{t.id}</td>
                      <td className="px-4 py-2.5">{t.type.replace('_', ' ')}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">K{t.amount.toFixed(2)}</td>
                      <td className="px-4 py-2.5">
                        <TxnStatusIndicator status={t.status} />
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        {(t.status === 'PENDING' || t.status === 'NOT_SUBMITTED' || t.status === 'FAILED') && (
                          <button
                            type="button"
                            onClick={() => handleRetry(t.id)}
                            className="inline-flex items-center gap-1 text-cyan-600 dark:text-cyan-400 hover:underline"
                          >
                            <RefreshCw className="w-3 h-3" />
                            <span>{t.status === 'PENDING' ? 'Recover' : 'Retry'}</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {transactions.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-4 py-5 text-slate-500 dark:text-slate-400">
                        No transactions yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Authoritative Ledger Entries</h3>
              <button
                type="button"
                onClick={() => setLedgerExpanded((expanded) => !expanded)}
                aria-expanded={ledgerExpanded}
                aria-controls="mobile-money-ledger-entries"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                {ledgerExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                <span>{ledgerExpanded ? 'Hide ledger' : 'Show ledger'}</span>
              </button>
            </div>
            <div id="mobile-money-ledger-entries" hidden={!ledgerExpanded} className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="px-4 py-2">Account</th>
                    <th className="px-4 py-2">Entry</th>
                    <th className="px-4 py-2 text-right">Amount</th>
                    <th className="px-4 py-2 text-right">Balance After</th>
                    <th className="px-4 py-2">Description</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {ledger.slice(0, 8).map((l) => (
                    <tr key={l.id}>
                      <td className="px-4 py-2 font-mono">{l.accountType}</td>
                      <td className={`px-4 py-2 font-mono ${l.entryType === 'CREDIT' ? 'text-emerald-500' : 'text-amber-500'}`}>
                        {l.entryType}
                      </td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums">K{l.amount.toFixed(2)}</td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums">K{l.balanceAfter.toFixed(2)}</td>
                      <td className="px-4 py-2 text-slate-600 dark:text-slate-300">{l.description}</td>
                    </tr>
                  ))}
                  {ledger.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-4 py-4 text-slate-500 dark:text-slate-400">
                        Ledger is currently empty. Confirmed financial transactions write double-entry rows here.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
