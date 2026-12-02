import React, { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { CellularIndicator, DeviceAvailabilityIndicator } from '../components/StatusText';
import { useAuth } from '../context/AuthContext';
import { useSimulation } from '../context/SimulationContext';
import { apiRequest } from '../services/api';
import { DeviceRole } from '../types/coopmesh';

export function DevicesPage() {
  const { user } = useAuth();
  const { state, refreshAll } = useSimulation();
  const [showCreate, setShowCreate] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [role, setRole] = useState<DeviceRole>('RELAY');
  const [x, setX] = useState(260);
  const [y, setY] = useState(330);
  const [wirelessRange, setWirelessRange] = useState(185);
  const [error, setError] = useState<string | null>(null);

  const canManage = user?.role === 'ADMIN' || user?.role === 'OPERATOR';
  const isAdmin = user?.role === 'ADMIN';

  if (!state) return <div className="text-sm text-slate-500">Loading devices...</div>;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiRequest('/api/devices', {
        method: 'POST',
        body: JSON.stringify({
          displayName,
          role,
          x: Number(x),
          y: Number(y),
          wirelessRange: Number(wirelessRange),
          relayCapable: true,
          gatewayCapable: role === 'GATEWAY',
          gatewayEnabled: role === 'GATEWAY',
        }),
      });
      setDisplayName('');
      setShowCreate(false);
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create device.');
    }
  };

  const handlePatch = async (id: string, patch: Record<string, unknown>) => {
    setError(null);
    try {
      await apiRequest(`/api/devices/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update device.');
    }
  };

  const handleDelete = async (id: string) => {
    setError(null);
    try {
      await apiRequest(`/api/devices/${id}`, { method: 'DELETE' });
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete device.');
    }
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold text-slate-900 dark:text-white">Device Management</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Configure virtual smartphones, agents, relays, and gateways across the simulated rural area.
          </p>
        </div>
        {canManage && (
          <button
            type="button"
            onClick={() => setShowCreate((p) => !p)}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-cyan-600 hover:bg-cyan-500 text-white rounded-lg"
          >
            <Plus className="w-4 h-4" />
            <span>Add Virtual Device</span>
          </button>
        )}
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-600 dark:text-rose-300">
          {error}
        </div>
      )}

      {showCreate && canManage && (
        <form
          onSubmit={handleCreate}
          className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-5 gap-4 items-end"
        >
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Display Name</label>
            <input
              type="text"
              required
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="e.g. Relay K (Bridge)"
              className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Role</label>
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as DeviceRole)}
              className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700"
            >
              <option value="RELAY">Relay</option>
              <option value="GATEWAY">Gateway</option>
              <option value="CUSTOMER">Customer</option>
              <option value="AGENT">Agent</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">X / Y / Range</label>
            <div className="flex gap-1.5">
              <input
                type="number"
                min={30}
                max={840}
                value={x}
                onChange={(e) => setX(Number(e.target.value))}
                className="w-full px-2 py-2 text-xs font-mono rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700"
              />
              <input
                type="number"
                min={35}
                max={605}
                value={y}
                onChange={(e) => setY(Number(e.target.value))}
                className="w-full px-2 py-2 text-xs font-mono rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700"
              />
              <input
                type="number"
                min={60}
                max={340}
                value={wirelessRange}
                onChange={(e) => setWirelessRange(Number(e.target.value))}
                className="w-full px-2 py-2 text-xs font-mono rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700"
              />
            </div>
          </div>
          <button
            type="submit"
            className="px-4 py-2 text-xs font-medium bg-cyan-600 hover:bg-cyan-500 text-white rounded-lg"
          >
            Create Device
          </button>
        </form>
      )}

      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400">
              <tr>
                <th className="px-4 py-3">Device</th>
                <th className="px-4 py-3">Role</th>
                <th className="px-4 py-3">Position</th>
                <th className="px-4 py-3">Cellular</th>
                <th className="px-4 py-3 text-right">Range</th>
                <th className="px-4 py-3 text-right">Battery</th>
                <th className="px-4 py-3">Neighbours</th>
                <th className="px-4 py-3">Status</th>
                {canManage && <th className="px-4 py-3 text-right">Controls</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {state.devices.map((d) => (
                <tr key={d.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="px-4 py-3">
                    <div className="font-medium text-slate-900 dark:text-white">{d.displayName}</div>
                    <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">{d.id}</div>
                  </td>
                  <td className="px-4 py-3 font-mono">{d.role}</td>
                  <td className="px-4 py-3 font-mono tabular-nums">
                    ({d.x}, {d.y})
                  </td>
                  <td className="px-4 py-3">
                    <CellularIndicator state={d.cellularState} strength={d.cellularSignalStrength} />
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">{d.wirelessRange}px</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">{Math.round(d.batteryLevel)}%</td>
                  <td className="px-4 py-3 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    {d.discoveredNeighbours.length > 0 ? d.discoveredNeighbours.join(', ') : 'None'}
                  </td>
                  <td className="px-4 py-3">
                    <DeviceAvailabilityIndicator active={d.isActive} />
                  </td>
                  {canManage && (
                    <td className="px-4 py-3 text-right whitespace-nowrap space-x-2">
                      <button
                        type="button"
                        onClick={() => handlePatch(d.id, { isActive: !d.isActive })}
                        className="text-cyan-600 dark:text-cyan-400 hover:underline"
                      >
                        {d.isActive ? 'Deactivate' : 'Activate'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handlePatch(d.id, { relayAvailable: !d.relayAvailable })}
                        className="text-slate-600 dark:text-slate-300 hover:underline"
                      >
                        {d.relayAvailable ? 'Mute Relay' : 'Unmute Relay'}
                      </button>
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => handleDelete(d.id)}
                          className="text-rose-500 hover:text-rose-400 inline-flex items-center"
                          title="Delete Device"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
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
