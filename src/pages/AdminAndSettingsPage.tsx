import React, { useEffect, useState } from 'react';
import { LogOut, RotateCcw, Shield } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useSimulation } from '../context/SimulationContext';
import { apiRequest } from '../services/api';
import { UserProfile, UserRole } from '../types/coopmesh';

export function UsersPage() {
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [auditLogs, setAuditLogs] = useState<Array<{ id: string; user_id: string; action: string; resource_type: string; created_at: string }>>([]);
  const [error, setError] = useState<string | null>(null);

  const loadAll = () => {
    apiRequest<{ users: UserProfile[] }>('/api/users')
      .then((res) => setUsers(res.users))
      .catch((e) => setError(e instanceof Error ? e.message : 'Unable to load users.'));
    apiRequest<{ logs: Array<{ id: string; user_id: string; action: string; resource_type: string; created_at: string }> }>('/api/audit-logs')
      .then((res) => setAuditLogs(res.logs))
      .catch(() => {});
  };

  useEffect(() => {
    loadAll();
  }, []);

  const updateUser = async (id: string, patch: { role?: UserRole; isActive?: boolean; walletBalance?: number; agentFloat?: number }) => {
    await apiRequest(`/api/users/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    loadAll();
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      <div>
        <h1 className="text-2xl font-display font-bold text-slate-900 dark:text-white">User & Account Management</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
          Administer roles, account activation, virtual customer wallets, and simulated agent float balances.
        </p>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-500">{error}</div>
      )}

      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400">
              <tr>
                <th className="px-4 py-3">User</th>
                <th className="px-4 py-3">Role</th>
                <th className="px-4 py-3 text-right">Wallet (ZMW)</th>
                <th className="px-4 py-3 text-right">Agent Float (ZMW)</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Admin Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {users.map((u) => (
                <tr key={u.id}>
                  <td className="px-4 py-3">
                    <div className="font-medium text-slate-900 dark:text-white">{u.fullName}</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                      {u.email} · {u.phoneNumber}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <select
                      aria-label={`Role for ${u.fullName}`}
                      value={u.role}
                      onChange={(e) => updateUser(u.id, { role: e.target.value as UserRole })}
                      className="px-2 py-1 text-xs rounded bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700"
                    >
                      <option value="ADMIN">ADMIN</option>
                      <option value="AGENT">AGENT</option>
                      <option value="CUSTOMER">CUSTOMER</option>
                      <option value="OPERATOR">OPERATOR</option>
                    </select>
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">K{u.walletBalance.toFixed(2)}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">K{u.agentFloat.toFixed(2)}</td>
                  <td className="px-4 py-3">
                    <span className={u.isActive ? 'text-emerald-500 font-medium' : 'text-rose-500 font-medium'}>
                      {u.isActive ? 'Active' : 'Disabled'}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right space-x-3 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => updateUser(u.id, { walletBalance: u.walletBalance + 250 })}
                      className="text-cyan-600 dark:text-cyan-400 hover:underline"
                    >
                      +K250 Wallet
                    </button>
                    {u.role === 'AGENT' && (
                      <button
                        type="button"
                        onClick={() => updateUser(u.id, { agentFloat: u.agentFloat + 1000 })}
                        className="text-emerald-600 dark:text-emerald-400 hover:underline"
                      >
                        +K1,000 Float
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => updateUser(u.id, { isActive: !u.isActive })}
                      className="text-slate-600 dark:text-slate-300 hover:underline"
                    >
                      {u.isActive ? 'Disable' : 'Enable'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Security & Financial Audit Trail</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400">
              <tr>
                <th className="px-4 py-2">Time</th>
                <th className="px-4 py-2">Action</th>
                <th className="px-4 py-2">User ID</th>
                <th className="px-4 py-2">Resource</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
              {auditLogs.slice(0, 12).map((log) => (
                <tr key={log.id}>
                  <td className="px-4 py-2 tabular-nums text-slate-500">{new Date(log.created_at).toLocaleTimeString()}</td>
                  <td className="px-4 py-2">{log.action}</td>
                  <td className="px-4 py-2">{log.user_id || '—'}</td>
                  <td className="px-4 py-2">{log.resource_type}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export function SettingsPage() {
  const { user } = useAuth();
  const { state, updateConfig, refreshAll } = useSimulation();
  const [hopLimit, setHopLimit] = useState(6);
  const [retryLimit, setRetryLimit] = useState(2);
  const [congestion, setCongestion] = useState(0);
  const [seed, setSeed] = useState(2026);
  const [msg, setMsg] = useState<string | null>(null);

  const canEdit = user?.role === 'ADMIN' || user?.role === 'OPERATOR';

  useEffect(() => {
    if (!state) return;
    setHopLimit(state.config.hopLimit);
    setRetryLimit(state.config.messageRetryLimit);
    setCongestion(state.config.congestionFactor);
    setSeed(state.config.seed);
  }, [state]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    try {
      await updateConfig({
        hopLimit: Number(hopLimit),
        messageRetryLimit: Number(retryLimit),
        congestionFactor: Number(congestion),
        seed: Number(seed),
      });
      setMsg('Simulation configuration updated.');
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Unable to save settings.');
    }
  };

  const handleFullReset = async () => {
    setMsg(null);
    try {
      await apiRequest('/api/simulation/reset', {
        method: 'POST',
        body: JSON.stringify({ fullReset: true }),
      });
      await refreshAll();
      setMsg('Full database & seeded rural network reset complete.');
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Reset failed.');
    }
  };

  return (
    <div className="space-y-6 max-w-3xl mx-auto">
      <div>
        <h1 className="text-2xl font-display font-bold text-slate-900 dark:text-white">Simulation Settings</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
          Configure protocol limits, packet retry policy, network congestion, and deterministic PRNG seed.
        </p>
      </div>

      <form
        onSubmit={handleSave}
        className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Max Hop Limit</label>
            <input
              type="number"
              min={1}
              max={12}
              disabled={!canEdit}
              value={hopLimit}
              onChange={(e) => setHopLimit(Number(e.target.value))}
              className="w-full px-3 py-2 text-xs font-mono rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Message Retry Limit</label>
            <input
              type="number"
              min={0}
              max={5}
              disabled={!canEdit}
              value={retryLimit}
              onChange={(e) => setRetryLimit(Number(e.target.value))}
              className="w-full px-3 py-2 text-xs font-mono rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
              Network Congestion Factor: <span className="font-mono">{Math.round(congestion * 100)}%</span>
            </label>
            <input
              type="range"
              min={0}
              max={85}
              disabled={!canEdit}
              value={Math.round(congestion * 100)}
              onChange={(e) => setCongestion(Number(e.target.value) / 100)}
              className="w-full"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Deterministic PRNG Seed</label>
            <input
              type="number"
              disabled={!canEdit}
              value={seed}
              onChange={(e) => setSeed(Number(e.target.value))}
              className="w-full px-3 py-2 text-xs font-mono rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700"
            />
          </div>
        </div>

        {msg && (
          <div className="p-3 rounded-lg bg-cyan-500/10 border border-cyan-500/30 text-xs text-cyan-600 dark:text-cyan-300">
            {msg}
          </div>
        )}

        {canEdit && (
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <button
              type="submit"
              className="px-4 py-2 text-xs font-medium bg-cyan-600 hover:bg-cyan-500 text-white rounded-lg"
            >
              Save Parameters
            </button>
            {user?.role === 'ADMIN' && (
              <button
                type="button"
                onClick={handleFullReset}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-rose-600 hover:bg-rose-500 text-white rounded-lg"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Factory Reset Simulation & Ledger</span>
              </button>
            )}
          </div>
        )}
      </form>
    </div>
  );
}

export function ProfilePage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  if (!user) return null;

  return (
    <div className="space-y-6 max-w-xl mx-auto">
      <div className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
        <div className="flex items-center gap-3">
          <Shield className="w-8 h-8 text-cyan-500" />
          <div>
            <h1 className="text-xl font-display font-bold text-slate-900 dark:text-white">{user.fullName}</h1>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {user.role} · {user.email} · {user.phoneNumber}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4 pt-4 border-t border-slate-100 dark:border-slate-800 text-xs">
          <div>
            <div className="text-slate-500 dark:text-slate-400">Wallet Balance (Simulated)</div>
            <div className="text-lg font-mono font-bold mt-0.5">K{user.walletBalance.toFixed(2)}</div>
          </div>
          <div>
            <div className="text-slate-500 dark:text-slate-400">Agent Float (Simulated)</div>
            <div className="text-lg font-mono font-bold mt-0.5">K{user.agentFloat.toFixed(2)}</div>
          </div>
          <div>
            <div className="text-slate-500 dark:text-slate-400">Assigned Virtual Device</div>
            <div className="font-mono font-medium mt-0.5">{user.deviceId || 'None'}</div>
          </div>
          <div>
            <div className="text-slate-500 dark:text-slate-400">Account ID</div>
            <div className="font-mono font-medium mt-0.5">{user.id}</div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            logout();
            navigate('/login');
          }}
          className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-xs font-medium rounded-lg bg-rose-600 hover:bg-rose-500 text-white"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>Sign Out of CoopMesh</span>
        </button>
      </div>
    </div>
  );
}
