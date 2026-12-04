import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useSimulation } from '../context/SimulationContext';
import { TxnStatusIndicator } from '../components/StatusText';
import { useAuth } from '../context/AuthContext';
import {
  Wallet,
  Send,
  ReceiptText,
  Clock3,
  ArrowRight,
  CircleDollarSign,
  ArrowDownCircle,
  ArrowUpCircle,
  Activity,
  BarChart3,
  GitBranch,
  Network,
  Smartphone,
  Users,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';

export function DashboardPage() {
  const { metrics, state, transactions } = useSimulation();
  const { user } = useAuth();
  const [customerActivityExpanded, setCustomerActivityExpanded] = useState(false);
  const [agentActivityExpanded, setAgentActivityExpanded] = useState(false);
  const [recentTransactionsExpanded, setRecentTransactionsExpanded] = useState(false);

  if (user?.role === 'CUSTOMER') {
    const myTransactions = transactions
      .filter((txn) => txn.originUserId === user.id || txn.counterpartyUserId === user.id)
      .slice(0, 5);

    return (
      <div className="space-y-6 max-w-5xl mx-auto">
        <div>
          <p className="text-sm text-slate-500 dark:text-slate-400">Welcome back</p>
          <h1 className="text-2xl font-display font-bold text-slate-900 dark:text-white mt-1">
            {user.fullName}
          </h1>
        </div>

        <section className="rounded-2xl p-6 bg-gradient-to-br from-cyan-600 to-cyan-800 text-white shadow-sm">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-sm text-cyan-100">Available balance</p>
              <p className="mt-2 text-4xl font-bold font-mono tabular-nums">
                K{user.walletBalance.toLocaleString(undefined, { minimumFractionDigits: 2 })}
              </p>
              <p className="mt-2 text-xs text-cyan-100">Virtual mobile-money wallet</p>
            </div>
            <Wallet className="w-8 h-8 text-cyan-100" />
          </div>
        </section>

        <section>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white mb-3">What would you like to do?</h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Link
              to="/mobile-money"
              className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-cyan-500 transition-colors"
            >
              <Send className="w-5 h-5 text-cyan-600 dark:text-cyan-400" />
              <div className="mt-3 text-sm font-semibold text-slate-900 dark:text-white">Send money</div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">Transfer to another customer</div>
            </Link>
            <Link
              to="/mobile-money"
              className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-cyan-500 transition-colors"
            >
              <ReceiptText className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
              <div className="mt-3 text-sm font-semibold text-slate-900 dark:text-white">Pay a bill</div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">Pay the simulated utility</div>
            </Link>
            <Link
              to="/transactions"
              className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-cyan-500 transition-colors"
            >
              <Clock3 className="w-5 h-5 text-violet-600 dark:text-violet-400" />
              <div className="mt-3 text-sm font-semibold text-slate-900 dark:text-white">View history</div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">Check previous transactions</div>
            </Link>
          </div>
        </section>

        <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Recent activity</h2>
            <div className="flex items-center gap-3">
              <Link to="/transactions" className="inline-flex items-center gap-1 text-xs font-medium text-cyan-600 dark:text-cyan-400">
                See all <ArrowRight className="w-3.5 h-3.5" />
              </Link>
              <button
                type="button"
                onClick={() => setCustomerActivityExpanded((expanded) => !expanded)}
                aria-expanded={customerActivityExpanded}
                aria-controls="customer-recent-activity"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                {customerActivityExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                <span>{customerActivityExpanded ? 'Hide history' : 'Show history'}</span>
              </button>
            </div>
          </div>
          <div id="customer-recent-activity" hidden={!customerActivityExpanded}>
            {myTransactions.length === 0 ? (
              <div className="p-6 text-sm text-slate-500 dark:text-slate-400">No recent transactions.</div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {myTransactions.map((txn) => (
                  <div key={txn.id} className="px-5 py-3 flex items-center justify-between gap-4">
                    <div>
                      <div className="text-sm font-medium text-slate-900 dark:text-white">
                        {txn.type.replaceAll('_', ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase())}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{new Date(txn.createdAt).toLocaleString()}</div>
                    </div>
                    <div className="text-right">
                      <div className="font-mono tabular-nums text-sm font-semibold text-slate-900 dark:text-white">K{txn.amount.toFixed(2)}</div>
                      <TxnStatusIndicator status={txn.status} />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>
    );
  }

  if (user?.role === 'AGENT') {
    const myTransactions = transactions
      .filter((txn) => txn.originUserId === user.id || txn.counterpartyUserId === user.id)
      .slice(0, 5);

    return (
      <div className="space-y-6 max-w-5xl mx-auto">
        <div>
          <p className="text-sm text-slate-500 dark:text-slate-400">Mobile money agent</p>
          <h1 className="text-2xl font-display font-bold text-slate-900 dark:text-white mt-1">
            {user.fullName}
          </h1>
        </div>

        <section className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="rounded-2xl p-6 bg-gradient-to-br from-amber-500 to-orange-700 text-white shadow-sm">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-sm text-amber-100">Available agent float</p>
                <p className="mt-2 text-4xl font-bold font-mono tabular-nums">
                  K{user.agentFloat.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                </p>
                <p className="mt-2 text-xs text-amber-100">For customer cash deposits and withdrawals</p>
              </div>
              <CircleDollarSign className="w-8 h-8 text-amber-100" />
            </div>
          </div>
          <div className="rounded-2xl p-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-sm text-slate-500 dark:text-slate-400">Transactions initiated</p>
                <p className="mt-2 text-4xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                  {myTransactions.length}
                </p>
                <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">Recent activity for this agent</p>
              </div>
              <Clock3 className="w-8 h-8 text-cyan-600 dark:text-cyan-400" />
            </div>
          </div>
        </section>

        <section>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white mb-3">Agent actions</h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Link
              to="/mobile-money"
              className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-emerald-500 transition-colors"
            >
              <ArrowDownCircle className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
              <div className="mt-3 text-sm font-semibold text-slate-900 dark:text-white">Cash deposit</div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">Add cash to a customer wallet</div>
            </Link>
            <Link
              to="/mobile-money"
              className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-amber-500 transition-colors"
            >
              <ArrowUpCircle className="w-5 h-5 text-amber-600 dark:text-amber-400" />
              <div className="mt-3 text-sm font-semibold text-slate-900 dark:text-white">Cash withdrawal</div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">Pay cash to a customer</div>
            </Link>
            <Link
              to="/transactions"
              className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-cyan-500 transition-colors"
            >
              <Clock3 className="w-5 h-5 text-cyan-600 dark:text-cyan-400" />
              <div className="mt-3 text-sm font-semibold text-slate-900 dark:text-white">Transaction history</div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">Review deposits and withdrawals</div>
            </Link>
          </div>
        </section>

        <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Recent agent activity</h2>
            <div className="flex items-center gap-3">
              <Link to="/transactions" className="inline-flex items-center gap-1 text-xs font-medium text-cyan-600 dark:text-cyan-400">
                See all <ArrowRight className="w-3.5 h-3.5" />
              </Link>
              <button
                type="button"
                onClick={() => setAgentActivityExpanded((expanded) => !expanded)}
                aria-expanded={agentActivityExpanded}
                aria-controls="agent-recent-activity"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                {agentActivityExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                <span>{agentActivityExpanded ? 'Hide history' : 'Show history'}</span>
              </button>
            </div>
          </div>
          <div id="agent-recent-activity" hidden={!agentActivityExpanded}>
            {myTransactions.length === 0 ? (
              <div className="p-6 text-sm text-slate-500 dark:text-slate-400">No recent transactions.</div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {myTransactions.map((txn) => (
                  <div key={txn.id} className="px-5 py-3 flex items-center justify-between gap-4">
                    <div>
                      <div className="text-sm font-medium text-slate-900 dark:text-white">
                        {txn.type.replaceAll('_', ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase())}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{new Date(txn.createdAt).toLocaleString()}</div>
                    </div>
                    <div className="text-right">
                      <div className="font-mono tabular-nums text-sm font-semibold text-slate-900 dark:text-white">K{txn.amount.toFixed(2)}</div>
                      <TxnStatusIndicator status={txn.status} />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>
    );
  }

  if (!metrics || !state) {
    return <div className="text-sm text-slate-500 dark:text-slate-400">Loading simulation metrics...</div>;
  }

  const isAdmin = user?.role === 'ADMIN';
  const quickActions = isAdmin
    ? [
        { to: '/simulator', label: 'Run network simulation', description: 'Change topology and test transactions', icon: Network },
        { to: '/devices', label: 'Manage devices', description: 'Add devices and control relay status', icon: Smartphone },
        { to: '/users', label: 'Manage users', description: 'Update roles, accounts, and virtual balances', icon: Users },
        { to: '/analytics', label: 'Review performance', description: 'Run trials and compare network modes', icon: BarChart3 },
      ]
    : [
        { to: '/simulator', label: 'Open simulator', description: 'Run scenarios and observe live traffic', icon: Network },
        { to: '/devices', label: 'Manage devices', description: 'Inspect nodes and change availability', icon: Smartphone },
        { to: '/routing', label: 'Check routes', description: 'Compare paths and manage links', icon: GitBranch },
        { to: '/events', label: 'Review network events', description: 'See recent alerts and topology changes', icon: Activity },
      ];

  const kpiCards = [
    { label: 'Active Devices', value: metrics.network.activeDevices, sub: `${metrics.network.totalDevices} total devices` },
    { label: 'Direct Cellular', value: metrics.network.connectedDirectly, sub: `${metrics.network.disconnectedFromTower} outside coverage` },
    { label: 'Mesh Reachable', value: metrics.network.reachableCooperatively, sub: `${metrics.network.activeLinks} active D2D links` },
    { label: 'Available Gateways', value: metrics.network.activeGateways, sub: `${metrics.network.relayCapableDevices} relay-capable nodes` },
    { label: 'Pending / Unsubmitted', value: metrics.transactions.pending + metrics.transactions.notSubmitted, sub: `${metrics.transactions.pending} pending · ${metrics.transactions.notSubmitted} not submitted` },
    { label: 'Transaction Success', value: `${metrics.transactions.successRate}%`, sub: `${metrics.transactions.confirmed} of ${metrics.transactions.totalInitiated} confirmed` },
  ];

  const modeChartData = [
    {
      name: 'Success Rate (%)',
      Conventional: metrics.modeComparison.conventional.successRate,
      Cooperative: metrics.modeComparison.cooperative.successRate,
    },
    {
      name: 'Delivery Ratio (%)',
      Conventional: metrics.modeComparison.conventional.messageDeliveryRatio,
      Cooperative: metrics.modeComparison.cooperative.messageDeliveryRatio,
    },
  ];

  const relayChartData = metrics.relayLoad.map((r) => ({
    name: r.deviceId.replace('DEV-', ''),
    Forwarded: r.forwardedMessages,
    Battery: Math.round(r.batteryLevel),
  }));

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold text-slate-900 dark:text-white">
            {isAdmin ? 'Administration Overview' : 'Network Operations Overview'}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            {isAdmin
              ? 'Monitor the simulation, manage accounts, and review network performance.'
              : 'Monitor connectivity, manage the virtual network, and investigate delivery issues.'}
          </p>
        </div>
      </div>

      <section aria-label="Quick actions" className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {quickActions.map(({ to, label, description, icon: Icon }) => (
          <Link
            key={to}
            to={to}
            className="group flex items-start gap-3 rounded-xl border border-slate-200 bg-white p-4 transition hover:border-cyan-300 hover:bg-cyan-50/40 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-cyan-800 dark:hover:bg-slate-900"
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-cyan-50 text-cyan-700 dark:bg-cyan-950/50 dark:text-cyan-300">
              <Icon className="h-4 w-4" />
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-slate-900 group-hover:text-cyan-700 dark:text-white dark:group-hover:text-cyan-300">{label}</span>
              <span className="mt-1 block text-xs leading-5 text-slate-500 dark:text-slate-400">{description}</span>
            </span>
          </Link>
        ))}
      </section>

      {/* KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
        {kpiCards.map((card) => (
          <div
            key={card.label}
            className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
          >
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{card.label}</div>
            <div className="text-2xl font-display font-bold text-slate-900 dark:text-white mt-1 tabular-nums font-mono">
              {card.value}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">{card.sub}</div>
          </div>
        ))}
      </div>

      {/* Charts Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white mb-1">
            Conventional vs Cooperative Transaction Performance
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
            Derived from transactions executed in each mode during the current simulation session.
          </p>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={modeChartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.15)" />
                <XAxis dataKey="name" stroke="#94a3b8" fontSize={12} />
                <YAxis stroke="#94a3b8" fontSize={12} domain={[0, 100]} />
                <Tooltip
                  contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', color: '#f8fafc', fontSize: 12 }}
                />
                <Bar dataKey="Conventional" fill="#f59e0b" radius={[4, 4, 0, 0]} />
                <Bar dataKey="Cooperative" fill="#06b6d4" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white mb-1">
            Relay Forwarding Burden & Battery Level
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
            Messages forwarded per virtual device alongside remaining simulated battery (%).
          </p>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={relayChartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.15)" />
                <XAxis dataKey="name" stroke="#94a3b8" fontSize={11} />
                <YAxis stroke="#94a3b8" fontSize={12} />
                <Tooltip
                  contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', color: '#f8fafc', fontSize: 12 }}
                />
                <Bar dataKey="Forwarded" fill="#10b981" radius={[4, 4, 0, 0]} />
                <Bar dataKey="Battery" fill="#64748b" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Recent Transactions Table */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Recent Transactions</h2>
          <div className="flex items-center gap-3">
            <Link to="/transactions" className="text-xs font-medium text-cyan-600 dark:text-cyan-400 hover:underline">
              View All Transactions
            </Link>
            <button
              type="button"
              onClick={() => setRecentTransactionsExpanded((expanded) => !expanded)}
              aria-expanded={recentTransactionsExpanded}
              aria-controls="dashboard-recent-transactions"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              {recentTransactionsExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
              <span>{recentTransactionsExpanded ? 'Hide history' : 'Show history'}</span>
            </button>
          </div>
        </div>
        <div id="dashboard-recent-transactions" hidden={!recentTransactionsExpanded}>
          {transactions.length === 0 ? (
            <div className="p-6 text-sm text-slate-500 dark:text-slate-400">
              No transactions recorded yet. Open the Network Simulator or Mobile Money App to run a transaction.
            </div>
          ) : (
            <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Txn ID</th>
                  <th className="px-4 py-2.5 font-medium">Type</th>
                  <th className="px-4 py-2.5 font-medium">Mode</th>
                  <th className="px-4 py-2.5 font-medium text-right">Amount</th>
                  <th className="px-4 py-2.5 font-medium text-right">Hops</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {transactions.slice(0, 6).map((t) => (
                  <tr key={t.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-2.5 font-mono text-slate-900 dark:text-slate-100">{t.id}</td>
                    <td className="px-4 py-2.5 text-slate-700 dark:text-slate-300">{t.type.replace('_', ' ')}</td>
                    <td className="px-4 py-2.5 text-slate-600 dark:text-slate-400">{t.mode}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      K{t.amount.toFixed(2)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                      {t.hopCount}
                    </td>
                    <td className="px-4 py-2.5">
                      <TxnStatusIndicator status={t.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          )}
        </div>
      </div>
    </div>
  );
}
