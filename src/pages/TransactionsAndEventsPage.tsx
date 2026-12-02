import { useState } from 'react';
import { RefreshCw, Search } from 'lucide-react';
import { MessageFlowPanel } from '../components/MessageFlowPanel';
import { TxnStatusIndicator } from '../components/StatusText';
import { useSimulation } from '../context/SimulationContext';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../services/api';
import { MessageForwardingStep, TransactionRecord } from '../types/coopmesh';

export function TransactionsPage() {
  const { user } = useAuth();
  const { transactions, state, refreshAll } = useSimulation();
  const isSimpleAccountView = user?.role === 'AGENT' || user?.role === 'CUSTOMER';
  const [filterStatus, setFilterStatus] = useState<string>('ALL');
  const [selectedDetail, setSelectedDetail] = useState<{
    transaction: TransactionRecord;
    steps: MessageForwardingStep[];
    duplicatePrevented?: boolean;
    recovered?: boolean;
  } | null>(null);

  const inspectTransaction = async (id: string) => {
    const res = await apiRequest<{
      transaction: TransactionRecord;
      steps: MessageForwardingStep[];
    }>(`/api/transactions/${id}`);
    setSelectedDetail(res);
  };

  const handleRetry = async (id: string) => {
    const res = await apiRequest<{
      transaction: TransactionRecord;
      steps: MessageForwardingStep[];
      duplicatePrevented: boolean;
      recovered: boolean;
    }>(`/api/transactions/${id}/retry`, {
      method: 'POST',
      body: JSON.stringify({
        mode: state?.config.communicationMode ?? 'COOPERATIVE',
        routingMode: state?.config.routingMode ?? 'BFS_SHORTEST_HOP',
      }),
    });
    if (!isSimpleAccountView) {
      setSelectedDetail(res);
    }
    await refreshAll();
  };

  const visibleTransactions =
    user?.role === 'AGENT' || user?.role === 'CUSTOMER'
      ? transactions.filter((t) => t.originUserId === user.id || t.counterpartyUserId === user.id)
      : transactions;

  const filtered =
    filterStatus === 'ALL' ? visibleTransactions : visibleTransactions.filter((t) => t.status === filterStatus);

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold text-slate-900 dark:text-white">
            {isSimpleAccountView ? 'My Transactions' : 'Transaction Management'}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            {isSimpleAccountView
              ? 'Review transaction status and recent account activity.'
              : 'Inspect end-to-end delivery traces, authoritative server confirmations, and idempotent retries.'}
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          {['ALL', 'CONFIRMED', 'PENDING', 'NOT_SUBMITTED', 'DECLINED'].map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setFilterStatus(st)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                filterStatus === st
                  ? 'bg-cyan-600 text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {st === 'ALL' ? 'All' : st.replace('_', ' ')}
            </button>
          ))}
        </div>
      </div>

      {selectedDetail && (
        <MessageFlowPanel
          transaction={selectedDetail.transaction}
          steps={selectedDetail.steps}
          duplicatePrevented={selectedDetail.duplicatePrevented}
          recovered={selectedDetail.recovered}
          onRetryOrRecover={handleRetry}
        />
      )}

      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400">
              <tr>
                <th className="px-4 py-3">Transaction ID</th>
                <th className="px-4 py-3">Type</th>
                {!isSimpleAccountView && <th className="px-4 py-3">Mode</th>}
                {!isSimpleAccountView && <th className="px-4 py-3">Route</th>}
                <th className="px-4 py-3 text-right">Amount</th>
                {!isSimpleAccountView && <th className="px-4 py-3 text-right">Latency</th>}
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filtered.map((t) => (
                <tr key={t.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="px-4 py-3 font-mono font-medium">{t.id}</td>
                  <td className="px-4 py-3">{t.type.replace('_', ' ')}</td>
                  {!isSimpleAccountView && <td className="px-4 py-3">{t.mode}</td>}
                  {!isSimpleAccountView && (
                    <td className="px-4 py-3 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      {t.routePath.length > 0 ? t.routePath.join(' → ') : '—'}
                    </td>
                  )}
                  <td className="px-4 py-3 text-right font-mono tabular-nums">K{t.amount.toFixed(2)}</td>
                  {!isSimpleAccountView && (
                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                      {t.actualLatencyMs !== null ? `${t.actualLatencyMs}ms` : '—'}
                    </td>
                  )}
                  <td className="px-4 py-3">
                    <TxnStatusIndicator status={t.status} />
                  </td>
                  <td className="px-4 py-3 text-right space-x-3 whitespace-nowrap">
                    {isSimpleAccountView ? (
                      t.status === 'PENDING' && (
                        <button
                          type="button"
                          onClick={() => handleRetry(t.id)}
                          className="text-cyan-600 dark:text-cyan-400 hover:underline"
                        >
                          Recover
                        </button>
                      )
                    ) : (
                      <>
                    <button
                      type="button"
                      onClick={() => inspectTransaction(t.id)}
                      className="text-cyan-600 dark:text-cyan-400 hover:underline"
                    >
                      Inspect Trace
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRetry(t.id)}
                      className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 hover:underline"
                      title="Test duplicate protection or recover pending transaction"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>{t.status === 'PENDING' ? 'Recover' : 'Resubmit ID'}</span>
                    </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={isSimpleAccountView ? 5 : 8} className="px-4 py-6 text-slate-500 dark:text-slate-400">
                    No matching transactions found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export function EventsPage() {
  const { events } = useSimulation();
  const [query, setQuery] = useState('');
  const [severity, setSeverity] = useState('ALL');

  const filtered = events.filter((e) => {
    if (severity !== 'ALL' && e.severity !== severity) return false;
    if (!query.trim()) return true;
    const q = query.toLowerCase();
    return (
      e.eventType.toLowerCase().includes(q) ||
      e.description.toLowerCase().includes(q) ||
      (e.deviceId && e.deviceId.toLowerCase().includes(q)) ||
      (e.transactionId && e.transactionId.toLowerCase().includes(q))
    );
  });

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold text-slate-900 dark:text-white">Network Events</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Real-time audit log of topology changes, neighbour discoveries, route failures, and financial confirmations.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter events..."
              className="pl-8 pr-3 py-2 text-xs rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
            />
          </div>
          <select
            aria-label="Filter Severity"
            value={severity}
            onChange={(e) => setSeverity(e.target.value)}
            className="px-3 py-2 text-xs rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
          >
            <option value="ALL">All Severities</option>
            <option value="INFO">Info</option>
            <option value="SUCCESS">Success</option>
            <option value="WARNING">Warning</option>
            <option value="ERROR">Error</option>
          </select>
        </div>
      </div>

      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400">
              <tr>
                <th className="px-4 py-2.5">Timestamp</th>
                <th className="px-4 py-2.5">Event Type</th>
                <th className="px-4 py-2.5">Severity</th>
                <th className="px-4 py-2.5">Related IDs</th>
                <th className="px-4 py-2.5">Description</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filtered.map((evt) => (
                <tr key={evt.id}>
                  <td className="px-4 py-2.5 font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                    {new Date(evt.createdAt).toLocaleTimeString()}
                  </td>
                  <td className="px-4 py-2.5 font-mono font-medium">{evt.eventType}</td>
                  <td className="px-4 py-2.5">
                    <span
                      className={`font-medium ${
                        evt.severity === 'ERROR'
                          ? 'text-rose-500'
                          : evt.severity === 'WARNING'
                          ? 'text-amber-500'
                          : evt.severity === 'SUCCESS'
                          ? 'text-emerald-500'
                          : 'text-cyan-500'
                      }`}
                    >
                      {evt.severity}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    {[evt.deviceId, evt.transactionId].filter(Boolean).join(' · ') || '—'}
                  </td>
                  <td className="px-4 py-2.5 text-slate-700 dark:text-slate-300">{evt.description}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
