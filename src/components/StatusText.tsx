import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Radio,
  Signal,
  SignalLow,
  SignalZero,
  XCircle,
} from 'lucide-react';
import { CellularState, TransactionStatus } from '../types/coopmesh';

export function TxnStatusIndicator({ status }: { status: TransactionStatus }) {
  switch (status) {
    case 'CONFIRMED':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>Confirmed</span>
        </span>
      );
    case 'PENDING':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-600 dark:text-amber-400 whitespace-nowrap">
          <Clock className="w-3.5 h-3.5 shrink-0" />
          <span>Pending</span>
        </span>
      );
    case 'DECLINED':
    case 'FAILED':
    case 'NOT_SUBMITTED':
    case 'EXPIRED':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-600 dark:text-rose-400 whitespace-nowrap">
          <XCircle className="w-3.5 h-3.5 shrink-0" />
          <span>{status === 'NOT_SUBMITTED' ? 'Not Submitted' : status.charAt(0) + status.slice(1).toLowerCase()}</span>
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-cyan-600 dark:text-cyan-400 whitespace-nowrap">
          <Radio className="w-3.5 h-3.5 shrink-0" />
          <span>{status.charAt(0) + status.slice(1).toLowerCase()}</span>
        </span>
      );
  }
}

export function CellularIndicator({ state, strength }: { state: CellularState; strength?: number }) {
  if (state === 'STRONG') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400 whitespace-nowrap tabular-nums">
        <Signal className="w-3.5 h-3.5 shrink-0" />
        <span>Strong{strength !== undefined ? ` (${strength}%)` : ''}</span>
      </span>
    );
  }
  if (state === 'WEAK') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-600 dark:text-amber-400 whitespace-nowrap tabular-nums">
        <SignalLow className="w-3.5 h-3.5 shrink-0" />
        <span>Weak{strength !== undefined ? ` (${strength}%)` : ''}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
      <SignalZero className="w-3.5 h-3.5 shrink-0" />
      <span>No Signal</span>
    </span>
  );
}

export function DeviceAvailabilityIndicator({ active }: { active: boolean }) {
  if (active) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
        <span>Online</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-600 dark:text-rose-400 whitespace-nowrap">
      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
      <span>Offline</span>
    </span>
  );
}


// Compatibility adapter for pages using the legacy signal prop.
export function CellularStateLabel({
  state,
  signal,
}: {
  state: CellularState;
  signal?: number;
}) {
  return <CellularIndicator state={state} strength={signal} />;
}
// Compatibility export for pages using the legacy component name.
export const TxStatusLabel = TxnStatusIndicator;
