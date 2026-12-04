import { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Pause,
  Play,
  Radio,
  Router as RouterIcon,
  ShieldAlert,
  Wifi,
} from 'lucide-react';
import {
  SignalTransferFrame,
  SignalTransferSummary,
} from '../utils/signalTransfers';

export type SignalStreamFilter = 'ALL' | 'ROUTE' | 'D2D' | 'CELLULAR';

interface SignalTransfersPanelProps {
  frames: SignalTransferFrame[];
  summary: SignalTransferSummary;
  simulationRunning: boolean;
  simulationSpeed: number;
  streamFrozen: boolean;
  onToggleFreeze: () => void;
  onFocusNode: (nodeId: string) => void;
}

export function SignalTransfersPanel({
  frames,
  summary,
  simulationRunning,
  simulationSpeed,
  streamFrozen,
  onToggleFreeze,
  onFocusNode,
}: SignalTransfersPanelProps) {
  const [filter, setFilter] = useState<SignalStreamFilter>('ALL');
  const [detailsExpanded, setDetailsExpanded] = useState(false);

  const filteredFrames = useMemo(() => {
    if (filter === 'ALL') return frames;
    if (filter === 'ROUTE') return frames.filter((f) => f.isRoutePath || f.status === 'BLOCKED');
    if (filter === 'D2D') return frames.filter((f) => f.protocol === 'D2D_WIFI' || f.protocol === 'D2D_BLE');
    return frames.filter((f) => f.protocol === 'CELL_LTE' || f.protocol === 'CORE_IP');
  }, [frames, filter]);

  return (
    <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
      {/* Header + Live Metrics Summary */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Radio className="w-4 h-4 text-cyan-500 shrink-0" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Live Signal Transfers &amp; Movement Telemetry
            </h3>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mt-1 font-mono tabular-nums">
            <span>
              Active Streams:{' '}
              <strong className="text-cyan-600 dark:text-cyan-400">{summary.activeStreams}</strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Total Rate:{' '}
              <strong className="text-emerald-600 dark:text-emerald-400">
                {summary.aggregateKbps.toFixed(1)} kbps
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Cadence:{' '}
              <strong className="text-slate-800 dark:text-slate-200">
                {summary.packetsPerSec.toFixed(1)} pkt/s
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Mean Signal:{' '}
              <strong className="text-slate-800 dark:text-slate-200">{summary.avgSignalDbm} dBm</strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Mean Delay:{' '}
              <strong className="text-slate-800 dark:text-slate-200">{summary.avgLatencyMs} ms</strong>
            </span>
            {summary.attenuatedStreams > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span>
                  Attenuated:{' '}
                  <strong className="text-amber-600 dark:text-amber-400">
                    {summary.attenuatedStreams}
                  </strong>
                </span>
              </>
            )}
            {summary.blockedStreams > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span>
                  Blocked:{' '}
                  <strong className="text-rose-600 dark:text-rose-400">{summary.blockedStreams}</strong>
                </span>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            {(
              [
                { id: 'ALL', label: 'All Signals' },
                { id: 'ROUTE', label: 'Active Route' },
                { id: 'D2D', label: 'D2D Mesh' },
                { id: 'CELLULAR', label: 'Cellular & Core' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  filter === tab.id
                    ? 'bg-cyan-600 text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onToggleFreeze}
            aria-pressed={streamFrozen}
            title={streamFrozen ? 'Resume live signal transfer motion' : 'Pause motion to inspect packet metrics'}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            {streamFrozen ? <Play className="w-3 h-3 shrink-0" /> : <Pause className="w-3 h-3 shrink-0" />}
            <span>{streamFrozen ? 'Resume Motion' : 'Freeze Frame'}</span>
          </button>
          <button
            type="button"
            onClick={() => setDetailsExpanded((expanded) => !expanded)}
            aria-expanded={detailsExpanded}
            aria-controls="signal-transfer-details"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            {detailsExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            <span>{detailsExpanded ? 'Hide details' : 'Show details'}</span>
          </button>
        </div>
      </div>

      <div id="signal-transfer-details" hidden={!detailsExpanded}>
          {/* Live Transfer Stream Table */}
          <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="bg-slate-50 dark:bg-slate-950 text-[11px] font-medium text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
              <th className="py-2 px-3 whitespace-nowrap">Signal Flow</th>
              <th className="py-2 px-3 whitespace-nowrap">Source → Target</th>
              <th className="py-2 px-3 whitespace-nowrap">RF &amp; Channel</th>
              <th className="py-2 px-3 whitespace-nowrap">Rate / Size</th>
              <th className="py-2 px-3 whitespace-nowrap">Hop Delay</th>
              <th className="py-2 px-3 whitespace-nowrap min-w-[140px]">Transit Progress</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {filteredFrames.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-6 px-3 text-center text-slate-500 dark:text-slate-400">
                  No active signal transfers match this filter — restore a device, gateway, or link to resume flow.
                </td>
              </tr>
            ) : (
              filteredFrames.map((frame) => {
                const pct = Math.round(frame.progress * 100);
                const isTxn = frame.kind === 'TXN_PAYLOAD' || frame.kind === 'RETURN_ACK';
                const statusColor =
                  frame.status === 'BLOCKED'
                    ? 'text-rose-600 dark:text-rose-400'
                    : frame.kind === 'RETURN_ACK'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : frame.status === 'ATTENUATED'
                    ? 'text-amber-600 dark:text-amber-400'
                    : isTxn || frame.isRoutePath
                    ? 'text-cyan-600 dark:text-cyan-400'
                    : 'text-sky-600 dark:text-sky-400';

                const barColor =
                  frame.status === 'BLOCKED'
                    ? 'bg-rose-500'
                    : frame.kind === 'RETURN_ACK'
                    ? 'bg-emerald-500'
                    : frame.status === 'ATTENUATED'
                    ? 'bg-amber-500'
                    : isTxn || frame.isRoutePath
                    ? 'bg-cyan-500'
                    : 'bg-sky-500';

                return (
                  <tr
                    key={frame.id}
                    onClick={() => {
                      if (frame.fromNodeId.startsWith('DEV-')) {
                        onFocusNode(frame.fromNodeId);
                      } else if (frame.toNodeId.startsWith('DEV-')) {
                        onFocusNode(frame.toNodeId);
                      }
                    }}
                    className={`cursor-pointer transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/50 ${
                      isTxn ? 'bg-cyan-500/5 dark:bg-cyan-950/20' : ''
                    }`}
                  >
                    <td className="py-2 px-3 whitespace-nowrap">
                      <div className={`inline-flex items-center gap-1.5 font-medium ${statusColor}`}>
                        {frame.status === 'BLOCKED' ? (
                          <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                        ) : frame.status === 'ATTENUATED' ? (
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        ) : frame.protocol === 'CELL_LTE' || frame.protocol === 'CORE_IP' ? (
                          <RouterIcon className="w-3.5 h-3.5 shrink-0" />
                        ) : (
                          <Wifi className="w-3.5 h-3.5 shrink-0" />
                        )}
                        <span>{frame.kindLabel}</span>
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                        {frame.protocol} · {frame.direction}
                      </div>
                    </td>

                    <td className="py-2 px-3 whitespace-nowrap">
                      <div className="inline-flex items-center gap-1 font-medium text-slate-800 dark:text-slate-200">
                        <span>{frame.fromLabel}</span>
                        <ArrowRight className="w-3 h-3 text-slate-400 shrink-0" />
                        <span>{frame.toLabel}</span>
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                        {frame.fromNodeId} → {frame.toNodeId}
                      </div>
                    </td>

                    <td className="py-2 px-3 font-mono tabular-nums whitespace-nowrap text-slate-700 dark:text-slate-300">
                      <div>
                        {frame.signalQuality}% ({frame.signalDbm} dBm)
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {frame.channelLabel}
                      </div>
                    </td>

                    <td className="py-2 px-3 font-mono tabular-nums whitespace-nowrap text-slate-700 dark:text-slate-300">
                      <div>{frame.bitrateKbps.toFixed(1)} kbps</div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {frame.payloadBytes} B frame
                      </div>
                    </td>

                    <td className="py-2 px-3 font-mono tabular-nums whitespace-nowrap">
                      <div className="text-slate-800 dark:text-slate-200">
                        {frame.status === 'BLOCKED' ? 'Blocked' : `${frame.latencyMs} ms`}
                      </div>
                      {frame.obstructedByTerrain && (
                        <div className="text-[11px] text-amber-600 dark:text-amber-400">
                          Terrain +{frame.terrainDelayMs} ms
                        </div>
                      )}
                    </td>

                    <td className="py-2 px-3 whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <div className="flex-1 h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                          <div
                            className={`h-full rounded-full origin-left ${barColor}`}
                            style={{ transform: `scaleX(${Math.max(0.03, Math.min(1, frame.progress))})` }}
                          />
                        </div>
                        <span className="w-9 text-right font-mono tabular-nums text-[11px] text-slate-600 dark:text-slate-300">
                          {pct}%
                        </span>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

          {/* Footer Cadence Note */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400 mt-3">
        <span className="inline-flex items-center gap-1.5">
          <Activity className="w-3.5 h-3.5 text-cyan-500 shrink-0" />
          <span>
            {streamFrozen
              ? 'Telemetry frame frozen for inspection — click Resume Motion to continue live tracking.'
              : simulationRunning
              ? `Live simulation active (${simulationSpeed}× speed) — RF beacons, route probes, cellular uplinks & payloads streaming.`
              : `Standby carrier polling (${simulationSpeed}× cadence) — press Start or Send a transaction to accelerate signal bursts.`}
          </span>
        </span>
        <span className="font-mono tabular-nums">
          Showing {filteredFrames.length} of {frames.length} streams
        </span>
          </div>
        </div>
    </div>
  );
}
