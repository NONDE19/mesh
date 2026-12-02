import { useEffect, useState } from 'react';
import { CellularIndicator, DeviceAvailabilityIndicator } from '../components/StatusText';
import { useAuth } from '../context/AuthContext';
import { useSimulation } from '../context/SimulationContext';
import { apiRequest } from '../services/api';
import { RouteCalculationResult } from '../types/coopmesh';

export function GatewaysPage() {
  const { user } = useAuth();
  const { state } = useSimulation();
  const canEdit = user?.role === 'ADMIN' || user?.role === 'OPERATOR';

  if (!state) return <div className="text-sm text-slate-500">Loading gateways...</div>;

  const gateways = state.devices.filter((d) => d.gatewayCapable || d.role === 'GATEWAY');

  const updateGateway = async (id: string, patch: Record<string, unknown>) => {
    await apiRequest(`/api/devices/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      <div>
        <h1 className="text-2xl font-display font-bold text-slate-900 dark:text-white">Gateway Management</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
          Devices with upstream cellular connectivity bridge disconnected mesh nodes to the Transaction Server.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {gateways.map((gw) => (
          <div
            key={gw.id}
            className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">{gw.displayName}</h2>
                <div className="text-xs font-mono text-slate-500 dark:text-slate-400">{gw.id}</div>
              </div>
              <DeviceAvailabilityIndicator active={gw.isActive && gw.gatewayEnabled && gw.cellularState !== 'NONE'} />
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div>
                <div className="text-slate-500 dark:text-slate-400">Upstream Signal</div>
                <div className="mt-1">
                  <CellularIndicator state={gw.cellularState} strength={gw.cellularSignalStrength} />
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-slate-400">Upstream Latency</div>
                <div className="font-mono tabular-nums font-medium mt-1">{gw.gatewayLatencyMs} ms</div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-slate-400">Capacity / Load</div>
                <div className="font-mono tabular-nums font-medium mt-1">
                  {gw.gatewayLoad} / {gw.gatewayCapacity}
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-slate-400">Reliability</div>
                <div className="font-mono tabular-nums font-medium mt-1">{Math.round(gw.gatewayReliability * 100)}%</div>
              </div>
            </div>

            {canEdit && (
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-3">
                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div>
                    <label className="block text-slate-500 dark:text-slate-400 mb-1">
                      Upstream Latency: <span className="font-mono">{gw.gatewayLatencyMs} ms</span>
                    </label>
                    <input
                      type="range"
                      min={15}
                      max={300}
                      value={gw.gatewayLatencyMs}
                      onChange={(e) => updateGateway(gw.id, { gatewayLatencyMs: Number(e.target.value) })}
                      className="w-full"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-500 dark:text-slate-400 mb-1">
                      Reliability: <span className="font-mono">{Math.round(gw.gatewayReliability * 100)}%</span>
                    </label>
                    <input
                      type="range"
                      min={50}
                      max={100}
                      value={Math.round(gw.gatewayReliability * 100)}
                      onChange={(e) => updateGateway(gw.id, { gatewayReliability: Number(e.target.value) / 100 })}
                      className="w-full"
                    />
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => updateGateway(gw.id, { gatewayEnabled: !gw.gatewayEnabled })}
                    className={`px-3.5 py-2 text-xs font-medium rounded-lg text-white ${
                      gw.gatewayEnabled ? 'bg-rose-600 hover:bg-rose-500' : 'bg-emerald-600 hover:bg-emerald-500'
                    }`}
                  >
                    {gw.gatewayEnabled ? 'Disable Gateway' : 'Enable Gateway'}
                  </button>
                  <select
                    aria-label="Gateway Signal Override"
                    value={gw.manualCellularOverride}
                    onChange={(e) => updateGateway(gw.id, { manualCellularOverride: e.target.value })}
                    className="px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700"
                  >
                    <option value="AUTO">Signal: Auto</option>
                    <option value="STRONG">Force Strong</option>
                    <option value="WEAK">Force Weak</option>
                    <option value="NONE">Force Outage</option>
                  </select>
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

export function RoutingPage() {
  const { user } = useAuth();
  const { state, metrics, updateConfig } = useSimulation();
  const [originId, setOriginId] = useState('DEV-AGENT-A');
  const [routes, setRoutes] = useState<{
    bfs: RouteCalculationResult;
    dijkstra: RouteCalculationResult;
    conventionalReachable: boolean;
  } | null>(null);

  const canEditLinks = user?.role === 'ADMIN' || user?.role === 'OPERATOR';

  useEffect(() => {
    if (!state) return;
    apiRequest<{
      bfs: RouteCalculationResult;
      dijkstra: RouteCalculationResult;
      conventionalReachable: boolean;
    }>(`/api/network/routes/${originId}`)
      .then(setRoutes)
      .catch(() => {});
  }, [originId, state]);

  if (!state) return <div className="text-sm text-slate-500">Loading routing tables...</div>;

  const toggleLink = async (linkId: string, manualDisabled: boolean) => {
    await apiRequest(`/api/network/links/${linkId}`, {
      method: 'PATCH',
      body: JSON.stringify({ manualDisabled }),
    });
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold text-slate-900 dark:text-white">
            Routing & Relay Management
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Compare Local Neighbour Discovery (BFS Shortest-Hop) against Server-Assisted Weighted Routing (Dijkstra).
          </p>
        </div>

        <div className="flex items-center gap-2">
          <select
            aria-label="Origin Device"
            value={originId}
            onChange={(e) => setOriginId(e.target.value)}
            className="px-3 py-2 text-xs rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
          >
            {state.devices.map((d) => (
              <option key={d.id} value={d.id}>
                {d.displayName} ({d.id})
              </option>
            ))}
          </select>
          <select
            aria-label="Active Routing Algorithm"
            value={state.config.routingMode}
            onChange={(e) =>
              updateConfig({ routingMode: e.target.value as 'BFS_SHORTEST_HOP' | 'DIJKSTRA_WEIGHTED' })
            }
            className="px-3 py-2 text-xs rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
          >
            <option value="BFS_SHORTEST_HOP">Active: BFS Shortest-Hop</option>
            <option value="DIJKSTRA_WEIGHTED">Active: Dijkstra Weighted</option>
          </select>
        </div>
      </div>

      {/* BFS vs Dijkstra Side-by-Side Comparison */}
      {routes && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
            <div className="text-xs font-semibold text-amber-600 dark:text-amber-400">Conventional Direct Cellular</div>
            <div className="text-lg font-bold text-slate-900 dark:text-white">
              {routes.conventionalReachable ? 'Direct Tower Path' : 'Unreachable'}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {routes.conventionalReachable
                ? 'Device can reach the tower directly without relays.'
                : 'Device is outside coverage; conventional mobile money fails.'}
            </div>
          </div>

          <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
            <div className="text-xs font-semibold text-cyan-600 dark:text-cyan-400">
              Mode A · BFS Shortest-Hop (Local Discovery)
            </div>
            <div className="text-sm font-mono font-semibold text-slate-900 dark:text-white">
              {routes.bfs.reachable ? routes.bfs.path.join(' → ') : 'Unreachable'}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {routes.bfs.reachable
                ? `${routes.bfs.hopCount} hops · Est. ${routes.bfs.estimatedLatencyMs} ms · Cost ${routes.bfs.totalCost}`
                : routes.bfs.reason}
            </div>
          </div>

          <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
            <div className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">
              Mode B · Dijkstra Weighted (Server-Assisted)
            </div>
            <div className="text-sm font-mono font-semibold text-slate-900 dark:text-white">
              {routes.dijkstra.reachable ? routes.dijkstra.path.join(' → ') : 'Unreachable'}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {routes.dijkstra.reachable
                ? `${routes.dijkstra.hopCount} hops · Est. ${routes.dijkstra.estimatedLatencyMs} ms · Weight ${routes.dijkstra.totalCost}`
                : routes.dijkstra.reason}
            </div>
          </div>
        </div>
      )}

      {/* Wireless Links Table */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Active & Interrupted Wireless D2D Links ({state.links.length})
          </h2>
          {metrics && (
            <span className="text-xs text-slate-500 dark:text-slate-400 font-mono">
              Avg Hops: {metrics.routing.avgHopCount} · Recovery Rate: {metrics.routing.routeRecoveryRate}%
            </span>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400">
              <tr>
                <th className="px-4 py-2.5">Link Pair</th>
                <th className="px-4 py-2.5 text-right">Distance</th>
                <th className="px-4 py-2.5 text-right">Quality</th>
                <th className="px-4 py-2.5 text-right">Latency</th>
                <th className="px-4 py-2.5 text-right">Delivery Prob</th>
                <th className="px-4 py-2.5 text-right">Cost</th>
                <th className="px-4 py-2.5">State</th>
                {canEditLinks && <th className="px-4 py-2.5 text-right">Fault Injection</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {state.links.map((link) => (
                <tr key={link.id}>
                  <td className="px-4 py-2.5 font-mono">
                    {link.sourceId} ↔ {link.destinationId}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums">{link.distance}px</td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums">{link.linkQuality}%</td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums">{link.latencyMs} ms</td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                    {Math.round(link.deliveryProbability * 100)}%
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums">{link.cost}</td>
                  <td className="px-4 py-2.5">
                    <span
                      className={
                        link.available && !link.manualDisabled
                          ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                          : 'text-rose-600 dark:text-rose-400 font-medium'
                      }
                    >
                      {link.available && !link.manualDisabled ? 'Available' : 'Interrupted'}
                    </span>
                  </td>
                  {canEditLinks && (
                    <td className="px-4 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => toggleLink(link.id, !link.manualDisabled)}
                        className="text-cyan-600 dark:text-cyan-400 hover:underline"
                      >
                        {link.manualDisabled ? 'Restore Link' : 'Interrupt Link'}
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
