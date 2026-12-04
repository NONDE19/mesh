import React, { useEffect, useState } from 'react';
import { Download, Play } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useAuth } from '../context/AuthContext';
import { useSimulation } from '../context/SimulationContext';
import { apiRequest, getApiToken } from '../services/api';
import { RoutingMode, TrialComparisonRow } from '../types/coopmesh';

export function AnalyticsPage() {
  const { user } = useAuth();
  const { metrics, scenarios } = useSimulation();
  const [comparisons, setComparisons] = useState<TrialComparisonRow[]>([]);
  const [scenarioId, setScenarioId] = useState('SCN-05');
  const [trialsCount, setTrialsCount] = useState(15);
  const [seed, setSeed] = useState(2026);
  const [routingMode, setRoutingMode] = useState<RoutingMode>('BFS_SHORTEST_HOP');
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canRun = user?.role === 'ADMIN' || user?.role === 'OPERATOR' || user?.role === 'AGENT';

  const loadComparisons = async () => {
    try {
      const res = await apiRequest<{ comparisons: TrialComparisonRow[] }>('/api/analytics/comparisons');
      setComparisons(res.comparisons);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load comparison results.');
    }
  };

  useEffect(() => {
    void loadComparisons();
  }, []);

  const handleRunExperiment = async (e: React.FormEvent) => {
    e.preventDefault();
    setRunning(true);
    setError(null);
    try {
      await apiRequest('/api/analytics/experiment', {
        method: 'POST',
        body: JSON.stringify({
          scenarioId,
          trialsCount: Number(trialsCount),
          seed: Number(seed),
          routingMode,
        }),
      });
      await loadComparisons();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to run the comparison experiment.');
    } finally {
      setRunning(false);
    }
  };

  const latest = comparisons[0];
  const chartData = latest
    ? [
        { metric: 'Success Rate (%)', Conventional: latest.conventional.successRate, Cooperative: latest.cooperative.successRate },
        { metric: 'Delivery Ratio (%)', Conventional: latest.conventional.messageDeliveryRatio, Cooperative: latest.cooperative.messageDeliveryRatio },
        { metric: 'Coverage Ext (%)', Conventional: latest.conventional.coverageExtensionPct, Cooperative: latest.cooperative.coverageExtensionPct },
      ]
    : metrics
    ? [
        { metric: 'Success Rate (%)', Conventional: metrics.modeComparison.conventional.successRate, Cooperative: metrics.modeComparison.cooperative.successRate },
        { metric: 'Delivery Ratio (%)', Conventional: metrics.modeComparison.conventional.messageDeliveryRatio, Cooperative: metrics.modeComparison.cooperative.messageDeliveryRatio },
      ]
    : [];

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      <div>
        <h1 className="text-2xl font-display font-bold text-slate-900 dark:text-white">
          Performance Analytics & Seeded Trials
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
          Execute repeatable seeded experiments comparing Conventional Direct Cellular vs Cooperative Mesh under identical topology conditions.
        </p>
      </div>

      {canRun && (
        <form
          onSubmit={handleRunExperiment}
          className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-5 gap-4 items-end"
        >
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Scenario Context</label>
            <select
              value={scenarioId}
              onChange={(e) => setScenarioId(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700"
            >
              {scenarios.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.number}. {s.title}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Seeded Trials</label>
            <input
              type="number"
              min={1}
              max={100}
              value={trialsCount}
              onChange={(e) => setTrialsCount(Number(e.target.value))}
              className="w-full px-3 py-2 text-xs font-mono rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">PRNG Seed & Routing</label>
            <div className="flex gap-1.5">
              <input
                type="number"
                value={seed}
                onChange={(e) => setSeed(Number(e.target.value))}
                className="w-24 px-2 py-2 text-xs font-mono rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700"
              />
              <select
                aria-label="Experiment Routing"
                value={routingMode}
                onChange={(e) => setRoutingMode(e.target.value as RoutingMode)}
                className="flex-1 px-2 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700"
              >
                <option value="BFS_SHORTEST_HOP">BFS</option>
                <option value="DIJKSTRA_WEIGHTED">Dijkstra</option>
              </select>
            </div>
          </div>
          <button
            type="submit"
            disabled={running}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium bg-cyan-600 hover:bg-cyan-500 text-white rounded-lg"
          >
            <Play className="w-3.5 h-3.5" />
            <span>{running ? 'Running...' : 'Run Comparison'}</span>
          </button>
        </form>
      )}

      {error && (
        <div role="alert" className="rounded-lg border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200">
          Analytics error: {error}
        </div>
      )}

      <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-white mb-4">
          {latest ? `Latest Experiment: ${latest.scenarioTitle} (Seed ${latest.seed}, ${latest.trialsCount} trials)` : 'Session Comparison'}
        </h2>
        <div className="h-72">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.15)" />
              <XAxis dataKey="metric" stroke="#94a3b8" fontSize={12} />
              <YAxis stroke="#94a3b8" fontSize={12} domain={[0, 100]} />
              <Tooltip contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', color: '#f8fafc', fontSize: 12 }} />
              <Bar dataKey="Conventional" fill="#f59e0b" radius={[4, 4, 0, 0]} />
              <Bar dataKey="Cooperative" fill="#06b6d4" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Recorded Experiment Trials</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400">
              <tr>
                <th className="px-4 py-2.5">Scenario</th>
                <th className="px-4 py-2.5 text-right">Seed / Trials</th>
                <th className="px-4 py-2.5 text-right">Conv. Success</th>
                <th className="px-4 py-2.5 text-right">Coop. Success</th>
                <th className="px-4 py-2.5 text-right">Coop. Latency</th>
                <th className="px-4 py-2.5 text-right">Avg Hops</th>
                <th className="px-4 py-2.5 text-right">Coverage Ext.</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {comparisons.map((c) => (
                <tr key={c.id}>
                  <td className="px-4 py-2.5 font-medium">{c.scenarioTitle}</td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                    {c.seed} / {c.trialsCount}×
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-amber-500">
                    {c.conventional.successRate}%
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-cyan-500">
                    {c.cooperative.successRate}%
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                    {c.cooperative.avgCompletionMs} ms
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                    {c.cooperative.avgHopCount}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-emerald-500">
                    +{c.cooperative.coverageExtensionPct}%
                  </td>
                </tr>
              ))}
              {comparisons.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-5 text-slate-500 dark:text-slate-400">
                    No comparison trials executed yet. Click Run Comparison above to evaluate the current topology.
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

export function ReportsPage() {
  const { metrics } = useSimulation();

  const downloadCsv = async () => {
    const token = getApiToken();
    const res = await fetch('/api/analytics/export?format=csv', {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    const text = await res.text();
    const blob = new Blob([text], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'coopmesh-simulation-report.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold text-slate-900 dark:text-white">
            Evaluation Reports & Technical Documentation
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            SIMULATED DATA — NOT REAL MOBILE NETWORK OR MOBILE MONEY PROVIDER DATA.
          </p>
        </div>
        <button
          type="button"
          onClick={downloadCsv}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-cyan-600 hover:bg-cyan-500 text-white rounded-lg"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Export CSV Report</span>
        </button>
      </div>

      {metrics && (
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Conventional vs Cooperative Session Matrix (Calculated)
            </h2>
          </div>
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400">
              <tr>
                <th className="px-4 py-2.5">Evaluation Metric</th>
                <th className="px-4 py-2.5 text-right">Conventional Mode</th>
                <th className="px-4 py-2.5 text-right">Cooperative Mode</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
              {[
                ['Transactions Initiated', metrics.modeComparison.conventional.initiated, metrics.modeComparison.cooperative.initiated],
                ['Transactions Confirmed', metrics.modeComparison.conventional.confirmed, metrics.modeComparison.cooperative.confirmed],
                ['Success Rate (%)', `${metrics.modeComparison.conventional.successRate}%`, `${metrics.modeComparison.cooperative.successRate}%`],
                ['Average Completion Time (ms)', `${metrics.modeComparison.conventional.avgCompletionMs} ms`, `${metrics.modeComparison.cooperative.avgCompletionMs} ms`],
                ['Message Delivery Ratio (%)', `${metrics.modeComparison.conventional.messageDeliveryRatio}%`, `${metrics.modeComparison.cooperative.messageDeliveryRatio}%`],
                ['Average Wireless Hop Count', metrics.modeComparison.conventional.avgHopCount, metrics.modeComparison.cooperative.avgHopCount],
                ['Out-of-Coverage Reachability Gain (%)', '0%', `${metrics.coverageExtension.extensionGainPct}%`],
                ['Route Recovery Rate (%)', '0%', `${metrics.routing.routeRecoveryRate}%`],
                ['Pending Transactions', metrics.modeComparison.conventional.pending, metrics.modeComparison.cooperative.pending],
              ].map(([label, conv, coop]) => (
                <tr key={String(label)}>
                  <td className="px-4 py-2.5 font-sans font-medium text-slate-800 dark:text-slate-200">{label}</td>
                  <td className="px-4 py-2.5 text-right text-amber-600 dark:text-amber-400">{conv}</td>
                  <td className="px-4 py-2.5 text-right text-cyan-600 dark:text-cyan-400">{coop}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* 5-Chapter Technical Reference Summary */}
      <div className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-5 text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
        <h2 className="text-lg font-display font-bold text-slate-900 dark:text-white">
          Technical Architecture & Simulation Limitations
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 text-xs">
          <div className="space-y-2">
            <h3 className="font-semibold text-slate-900 dark:text-white">Chapter 1–2: Problem & Layered Design</h3>
            <p>
              Rural Zambian mobile money agents and customers outside direct cellular coverage face failed transactions and physical travel overhead. CoopMesh separates Local Neighbour Discovery (D2D wireless links via Euclidean distance) from Server-Assisted Route Coordination (BFS minimum-hop and Dijkstra weighted routing) while keeping the Mobile Money Transaction Server completely route-independent.
            </p>
          </div>
          <div className="space-y-2">
            <h3 className="font-semibold text-slate-900 dark:text-white">Chapter 3–4: Financial Integrity & Recovery</h3>
            <p>
              All simulated ZMW transfers, cash deposits, and cash withdrawals execute inside SQLite BEGIN IMMEDIATE transactions backed by double-entry ledger entries and unique idempotency keys. If a confirmation message is lost in transit, the origin records PENDING and recovers the authoritative commit via idempotent status lookup without double-debiting.
            </p>
          </div>
          <div className="space-y-2 md:col-span-2">
            <h3 className="font-semibold text-slate-900 dark:text-white">Chapter 5: Scope & Limitations</h3>
            <p>
              CoopMesh is a logical software simulation. It does not connect to MTN, Airtel, or Zamtel mobile money APIs, does not transmit real RF packets over Wi-Fi Direct or Bluetooth, and models propagation using simplified Euclidean geometry. Production deployment requires end-to-end authenticated encryption, OS background D2D permissions, carrier/regulator approval, and physical field propagation trials.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
