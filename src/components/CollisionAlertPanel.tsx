import { AlertTriangle, CheckCircle2, Radio, RotateCcw, Sparkles, Zap } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { FrequencyCollisionAlert } from '../utils/collisionDetection';

interface CollisionAlertPanelProps {
  alerts: FrequencyCollisionAlert[];
  hasChannelOverrides: boolean;
  burstActive: boolean;
  onTriggerBurst: () => void;
  onAutoResolveChannels: () => void;
  onResetChannels: () => void;
  onFocusNode: (deviceId: string) => void;
}

export function CollisionAlertPanel({
  alerts,
  hasChannelOverrides,
  burstActive,
  onTriggerBurst,
  onAutoResolveChannels,
  onResetChannels,
  onFocusNode,
}: CollisionAlertPanelProps) {
  const activeCollisions = alerts.filter((a) => a.severity === 'COLLISION');
  const contentionAlerts = alerts.filter((a) => a.severity === 'CONTENTION');
  const hasCritical = activeCollisions.length > 0;
  const hasWarning = !hasCritical && contentionAlerts.length > 0;

  return (
    <div
      role="status"
      aria-live="polite"
      className={`p-4 rounded-xl border transition-colors space-y-3 ${
        hasCritical
          ? 'bg-rose-50/90 dark:bg-rose-950/35 border-rose-300 dark:border-rose-500/60'
          : hasWarning
          ? 'bg-amber-50/90 dark:bg-amber-950/30 border-amber-300 dark:border-amber-500/50'
          : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
      }`}
    >
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          {hasCritical ? (
            <AlertTriangle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
          ) : hasWarning ? (
            <Zap className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          ) : (
            <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
          )}

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3
                className={`text-sm font-semibold ${
                  hasCritical
                    ? 'text-rose-900 dark:text-rose-100'
                    : hasWarning
                    ? 'text-amber-900 dark:text-amber-100'
                    : 'text-slate-900 dark:text-white'
                }`}
              >
                {hasCritical
                  ? 'RF Collision Alert: Simultaneous Same-Frequency Broadcasts'
                  : hasWarning
                  ? 'Co-Channel Contention Warning: Shared Rural Frequency Overlap'
                  : 'RF Spectrum Monitor: Orthogonal / Collision-Free Broadcasts'}
              </h3>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs font-mono tabular-nums mt-0.5 text-slate-600 dark:text-slate-300">
              <span>
                Active Collisions:{' '}
                <strong className={hasCritical ? 'text-rose-600 dark:text-rose-300' : 'text-slate-900 dark:text-slate-100'}>
                  {activeCollisions.length}
                </strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Contention Zones:{' '}
                <strong className={contentionAlerts.length > 0 ? 'text-amber-600 dark:text-amber-300' : 'text-slate-900 dark:text-slate-100'}>
                  {contentionAlerts.length}
                </strong>
              </span>
              {alerts[0] && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>
                    Peak Loss Risk:{' '}
                    <strong className="text-rose-600 dark:text-rose-300">
                      {Math.max(...alerts.map((a) => a.estimatedPacketLossPct))}%
                    </strong>
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Action Controls (single-line) */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onTriggerBurst}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
              burstActive
                ? 'bg-rose-600 hover:bg-rose-500 text-white'
                : 'border border-amber-500/50 text-amber-700 dark:text-amber-300 hover:bg-amber-500/10'
            }`}
          >
            <Radio className="w-3.5 h-3.5 shrink-0" />
            <span>{burstActive ? 'Stop Broadcast Burst' : 'Simulate Simultaneous Broadcast'}</span>
          </button>

          {alerts.length > 0 && (
            <button
              type="button"
              onClick={onAutoResolveChannels}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white transition-colors whitespace-nowrap shrink-0"
            >
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
              <span>Assign Orthogonal Channels</span>
            </button>
          )}

          {hasChannelOverrides && (
            <button
              type="button"
              onClick={onResetChannels}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3 h-3 shrink-0" />
              <span>Reset Channels</span>
            </button>
          )}
        </div>
      </div>

      {/* Individual Collision / Contention Zone Cards */}
      <AnimatePresence initial={false}>
        {alerts.length > 0 && (
          <motion.div
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            className="grid grid-cols-1 md:grid-cols-2 gap-2.5 pt-2 border-t border-slate-200/70 dark:border-slate-800/80"
          >
            {alerts.map((alert) => {
              const isCritical = alert.severity === 'COLLISION';
              return (
                <button
                  key={alert.id}
                  type="button"
                  onClick={() => alert.nodeIds[0] && onFocusNode(alert.nodeIds[0])}
                  className={`text-left p-3 rounded-lg border transition-colors ${
                    isCritical
                      ? 'bg-white/90 dark:bg-slate-950/75 border-rose-300 dark:border-rose-500/50 hover:border-rose-500'
                      : 'bg-white/90 dark:bg-slate-950/75 border-amber-300 dark:border-amber-500/45 hover:border-amber-500'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span
                      className={`inline-flex items-center gap-1.5 font-semibold ${
                        isCritical
                          ? 'text-rose-700 dark:text-rose-300'
                          : 'text-amber-700 dark:text-amber-300'
                      }`}
                    >
                      {isCritical ? (
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <Zap className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span>{isCritical ? 'COLLISION' : 'CONTENTION'}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">{alert.channelLabel}</span>
                    </span>
                    <span className="font-mono tabular-nums font-semibold text-rose-600 dark:text-rose-400 shrink-0">
                      ~{alert.estimatedPacketLossPct}% loss risk
                    </span>
                  </div>
                  <p className="text-xs text-slate-700 dark:text-slate-300 mt-1 leading-snug">
                    {alert.reason}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    Mitigation: {alert.mitigationHint}
                  </p>
                </button>
              );
            })}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
