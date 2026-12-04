import { useState } from 'react';
import { motion } from 'motion/react';
import { ArrowRight, CheckCircle2, ChevronDown, ChevronUp, Clock, Radio, RotateCcw, XCircle } from 'lucide-react';
import { MessageForwardingStep, TransactionRecord } from '../types/coopmesh';
import { TxnStatusIndicator } from './StatusText';

interface MessageFlowPanelProps {
  transaction: TransactionRecord | null;
  steps: MessageForwardingStep[];
  activeStepId?: string | null;
  onSelectStep?: (stepIndex: number) => void;
  duplicatePrevented?: boolean;
  recovered?: boolean;
  onRetryOrRecover?: (transactionId: string) => void;
}

export function MessageFlowPanel({
  transaction,
  steps,
  activeStepId = null,
  onSelectStep,
  duplicatePrevented,
  recovered,
  onRetryOrRecover,
}: MessageFlowPanelProps) {
  const [detailsExpanded, setDetailsExpanded] = useState(false);

  if (!transaction) {
    return (
      <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Transaction Message Trace</h3>
          <button
            type="button"
            onClick={() => setDetailsExpanded((expanded) => !expanded)}
            aria-expanded={detailsExpanded}
            aria-controls="transaction-message-details"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            {detailsExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            <span>{detailsExpanded ? 'Hide details' : 'Show details'}</span>
          </button>
        </div>
        <p
          id="transaction-message-details"
          hidden={!detailsExpanded}
          className="mt-3 text-sm text-slate-500 dark:text-slate-400"
        >
          Initiate a transaction from the Simulation Centre or Mobile Money App to inspect hop-by-hop request and response forwarding.
        </p>
      </div>
    );
  }

  const requestSteps = steps
    .map((s, originalIndex) => ({ step: s, originalIndex }))
    .filter((entry) => entry.step.direction === 'REQUEST');
  const responseSteps = steps
    .map((s, originalIndex) => ({ step: s, originalIndex }))
    .filter((entry) => entry.step.direction === 'RESPONSE');

  return (
    <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            Live Transaction Message Trace · <span className="font-mono">{transaction.id}</span>
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {transaction.type.replace('_', ' ')} · K{transaction.amount.toFixed(2)} · {transaction.mode} · {transaction.routingMode === 'BFS_SHORTEST_HOP' ? 'BFS Shortest-Hop' : 'Dijkstra Weighted'}
          </p>
        </div>

        <div className="flex items-center gap-3">
          <TxnStatusIndicator status={transaction.status} />
          {(transaction.status === 'PENDING' || transaction.status === 'NOT_SUBMITTED' || transaction.status === 'FAILED') &&
            onRetryOrRecover && (
              <button
                type="button"
                onClick={() => onRetryOrRecover(transaction.id)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-cyan-600 hover:bg-cyan-500 text-white rounded-lg transition-colors whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{transaction.status === 'PENDING' ? 'Recover Status' : 'Idempotent Retry'}</span>
              </button>
            )}
          <button
            type="button"
            onClick={() => setDetailsExpanded((expanded) => !expanded)}
            aria-expanded={detailsExpanded}
            aria-controls="transaction-message-details"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            {detailsExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            <span>{detailsExpanded ? 'Hide logs' : 'Show logs'}</span>
          </button>
        </div>
      </div>

      <div id="transaction-message-details" hidden={!detailsExpanded} className="space-y-4">
      {/* Summary metrics strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
        <div>
          <div className="text-slate-500 dark:text-slate-400">Origin → Gateway</div>
          <div className="font-mono font-medium text-slate-900 dark:text-slate-100 mt-0.5 truncate">
            {transaction.routePath.length > 0 ? transaction.routePath.join(' → ') : 'No Route'}
          </div>
        </div>
        <div>
          <div className="text-slate-500 dark:text-slate-400">Wireless Hops</div>
          <div className="font-mono font-medium text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
            {transaction.hopCount}
          </div>
        </div>
        <div>
          <div className="text-slate-500 dark:text-slate-400">Actual Latency</div>
          <div className="font-mono font-medium text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
            {transaction.actualLatencyMs !== null ? `${transaction.actualLatencyMs} ms` : '—'}
          </div>
        </div>
        <div>
          <div className="text-slate-500 dark:text-slate-400">Retries / Duplicates</div>
          <div className="font-mono font-medium text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
            {transaction.retryCount} / {transaction.duplicateAttempts}
          </div>
        </div>
      </div>

      {duplicatePrevented && (
        <div className="px-3 py-2 rounded-lg bg-cyan-500/10 border border-cyan-500/30 text-xs text-cyan-700 dark:text-cyan-300">
          Idempotency Guard Active: Duplicate submission suppressed — financial ledger remained untouched.
        </div>
      )}

      {recovered && (
        <div className="px-3 py-2 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-700 dark:text-emerald-300">
          Status Recovered: Authoritative server outcome retrieved without re-debiting customer or agent accounts.
        </div>
      )}

      {transaction.failureReason && (
        <div className="px-3 py-2 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300">
          {transaction.failureReason}
        </div>
      )}

      {/* Request & Response Split */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
        <div className="space-y-2">
          <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
            Outbound Request Path ({requestSteps.length} steps)
          </div>
          {requestSteps.length === 0 ? (
            <div className="text-xs text-slate-500 dark:text-slate-400">No request hops executed (blocked at origin).</div>
          ) : (
            <div className="space-y-1.5">
              {requestSteps.map(({ step: s, originalIndex }, idx) => {
                const isActive = activeStepId === s.id;
                return (
                  <motion.button
                    key={s.id}
                    type="button"
                    onClick={() => onSelectStep?.(originalIndex)}
                    initial={{ opacity: 0, x: -6 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ duration: 0.18, delay: idx * 0.05, ease: [0.16, 1, 0.3, 1] }}
                    className={`w-full text-left flex items-start justify-between gap-2 px-3 py-2 rounded-lg border text-xs transition-colors ${
                      isActive
                        ? s.status === 'FAILED'
                          ? 'bg-rose-500/15 border-rose-500 ring-1 ring-rose-500/50'
                          : 'bg-cyan-500/15 dark:bg-cyan-950/50 border-cyan-500 ring-1 ring-cyan-400/50'
                        : s.status === 'FAILED'
                        ? 'bg-rose-500/8 border-rose-500/25 hover:border-rose-500/50'
                        : 'bg-cyan-500/5 dark:bg-cyan-950/20 border-cyan-500/20 hover:border-cyan-500/45'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 font-mono text-slate-900 dark:text-slate-100">
                        {s.status === 'FAILED' ? (
                          <XCircle className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                        ) : isActive ? (
                          <Radio className="w-3.5 h-3.5 text-cyan-500 shrink-0" />
                        ) : (
                          <CheckCircle2 className="w-3.5 h-3.5 text-cyan-500 shrink-0" />
                        )}
                        <span className="truncate">{s.fromNodeId}</span>
                        <ArrowRight className="w-3 h-3 shrink-0 text-slate-400" />
                        <span className="truncate">{s.toNodeId}</span>
                        {isActive && (
                          <span className="text-[10px] font-semibold text-cyan-600 dark:text-cyan-300 ml-1">
                            · Active Hop
                          </span>
                        )}
                      </div>
                      <div className="text-slate-500 dark:text-slate-400 mt-0.5">{s.note}</div>
                    </div>
                    <span className="font-mono tabular-nums text-cyan-700 dark:text-cyan-300 shrink-0">
                      {s.latencyMs}ms
                    </span>
                  </motion.button>
                );
              })}
            </div>
          )}
        </div>

        <div className="space-y-2">
          <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
            Return Confirmation Path ({responseSteps.length} steps)
          </div>
          {responseSteps.length === 0 ? (
            <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 shrink-0" />
              <span>Awaiting server confirmation or origin unreachable.</span>
            </div>
          ) : (
            <div className="space-y-1.5">
              {responseSteps.map(({ step: s, originalIndex }, idx) => {
                const isActive = activeStepId === s.id;
                return (
                  <motion.button
                    key={s.id}
                    type="button"
                    onClick={() => onSelectStep?.(originalIndex)}
                    initial={{ opacity: 0, x: 6 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ duration: 0.18, delay: idx * 0.05, ease: [0.16, 1, 0.3, 1] }}
                    className={`w-full text-left flex items-start justify-between gap-2 px-3 py-2 rounded-lg border text-xs transition-colors ${
                      isActive
                        ? s.status === 'FAILED'
                          ? 'bg-rose-500/15 border-rose-500 ring-1 ring-rose-500/50'
                          : 'bg-emerald-500/15 dark:bg-emerald-950/50 border-emerald-500 ring-1 ring-emerald-400/50'
                        : s.status === 'FAILED'
                        ? 'bg-rose-500/8 border-rose-500/25 hover:border-rose-500/50'
                        : 'bg-emerald-500/5 dark:bg-emerald-950/20 border-emerald-500/20 hover:border-emerald-500/45'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 font-mono text-slate-900 dark:text-slate-100">
                        {s.status === 'FAILED' ? (
                          <XCircle className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                        ) : isActive ? (
                          <Radio className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                        ) : (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                        )}
                        <span className="truncate">{s.fromNodeId}</span>
                        <ArrowRight className="w-3 h-3 shrink-0 text-slate-400" />
                        <span className="truncate">{s.toNodeId}</span>
                        {isActive && (
                          <span className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-300 ml-1">
                            · Active Hop
                          </span>
                        )}
                      </div>
                      <div className="text-slate-500 dark:text-slate-400 mt-0.5">{s.note}</div>
                    </div>
                    <span className="font-mono tabular-nums text-emerald-700 dark:text-emerald-300 shrink-0">
                      {s.latencyMs}ms
                    </span>
                  </motion.button>
                );
              })}
            </div>
          )}
        </div>
      </div>
      </div>
    </div>
  );
}
