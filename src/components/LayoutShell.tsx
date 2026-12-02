import React, { useEffect, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  ArrowLeftRight,
  BarChart3,
  Cpu,
  FileText,
  GitBranch,
  LayoutDashboard,
  ListChecks,
  LogOut,
  Menu,
  Moon,
  Network,
  Radio,
  Router as RouterIcon,
  Settings,
  Shield,
  Smartphone,
  Sun,
  UserCircle,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useSimulation } from '../context/SimulationContext';
import { UserRole } from '../types/coopmesh';

interface NavItem {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  roles?: UserRole[];
}

interface NavGroup {
  label: string;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Overview',
    items: [{ to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard }],
  },
  {
    label: 'Network operations',
    items: [
      { to: '/simulator', label: 'Network Simulator', icon: Network },
      { to: '/devices', label: 'Devices', icon: Smartphone },
      { to: '/gateways', label: 'Gateways', icon: RouterIcon },
      { to: '/routing', label: 'Routing & Relays', icon: GitBranch },
      { to: '/events', label: 'Network Events', icon: Activity },
      { to: '/scenarios', label: 'Scenarios', icon: ListChecks },
    ],
  },
  {
    label: 'Transactions',
    items: [
      { to: '/mobile-money', label: 'Mobile Money App', icon: Wallet },
      { to: '/transactions', label: 'Transaction History', icon: ArrowLeftRight },
    ],
  },
  {
    label: 'Reports',
    items: [
      { to: '/analytics', label: 'Performance Analytics', icon: BarChart3 },
      { to: '/reports', label: 'Reports & Docs', icon: FileText },
    ],
  },
  {
    label: 'Account',
    items: [
      { to: '/settings', label: 'Settings', icon: Settings },
      { to: '/profile', label: 'Profile', icon: UserCircle },
    ],
  },
  {
    label: 'Administration',
    items: [{ to: '/users', label: 'User Management', icon: Users, roles: ['ADMIN'] }],
  },
];

export function LayoutShell({ children }: { children: React.ReactNode }) {
  const { user, logout } = useAuth();
  const { socketConnected, state } = useSimulation();
  const [darkMode, setDarkMode] = useState(true);
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [darkMode]);

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  const currentItem = NAV_GROUPS.flatMap((group) => group.items).find((n) => location.pathname.startsWith(n.to));
  const personalRoutes = ['/dashboard', '/mobile-money', '/transactions', '/profile', '/settings'];
  const visibleGroups = !user
    ? []
    : NAV_GROUPS.map((group) => ({
        ...group,
        items: group.items.filter((item) => {
          if (user.role === 'CUSTOMER' || user.role === 'AGENT') {
            return personalRoutes.includes(item.to);
          }
          return !item.roles || item.roles.includes(user.role);
        }),
      })).filter((group) => group.items.length > 0);

  const handleLogout = () => {
    logout();
    navigate('/login');
  };

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Mobile Sidebar Backdrop */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-950/60 lg:hidden"
          onClick={() => setMobileOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-64 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col transition-transform duration-200 lg:static lg:translate-x-0 ${
          mobileOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-14 px-5 flex items-center justify-between border-b border-slate-200 dark:border-slate-800 shrink-0">
          <NavLink to="/dashboard" className="font-display font-bold text-lg tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0 flex items-center gap-2">
            <Radio className="w-5 h-5 text-cyan-600 dark:text-cyan-400" />
            <span>CoopMesh</span>
          </NavLink>
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            className="lg:hidden p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-white"
            aria-label="Close menu"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4">
          {visibleGroups.map((group) => (
            <section key={group.label} className="mb-5">
              <h2 className="px-3 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-400 dark:text-slate-500">
                {group.label}
              </h2>
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  return (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      end={item.to === '/dashboard'}
                      className={({ isActive }) =>
                        `flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                          isActive
                            ? 'bg-cyan-600 text-white'
                            : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
                        }`
                      }
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </NavLink>
                  );
                })}
              </div>
            </section>
          ))}
        </nav>

        <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-3 shrink-0">
          {user && (
            <div className="text-xs space-y-1">
              <div className="font-medium text-slate-900 dark:text-slate-100 truncate">{user.fullName}</div>
              <div className="text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                <Shield className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400 shrink-0" />
                <span className="truncate">{user.role}</span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums font-mono">
                  {user.role === 'AGENT' ? `K${user.agentFloat.toLocaleString()}` : `K${user.walletBalance.toLocaleString()}`}
                </span>
              </div>
            </div>
          )}
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Main Content Column */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar Contract: 3 clean zones */}
        <header className="h-14 px-4 sm:px-6 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-6 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 -ml-2 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
              {currentItem?.label ?? 'CoopMesh'}
            </span>
          </div>

          <div className="hidden md:flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
            <span className="inline-flex items-center gap-1.5">
              <Cpu className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400" />
              <span>{state ? `${state.config.communicationMode} / ${state.config.routingMode === 'BFS_SHORTEST_HOP' ? 'BFS' : 'Dijkstra'}` : 'Loading...'}</span>
            </span>
            <span aria-hidden="true">·</span>
            <span>{socketConnected ? 'Live Sync Connected' : 'Sync Reconnecting'}</span>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setDarkMode((prev) => !prev)}
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              aria-label={darkMode ? 'Switch to light theme' : 'Switch to dark theme'}
              title={darkMode ? 'Switch to light theme' : 'Switch to dark theme'}
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => navigate(
                user?.role === 'CUSTOMER' || user?.role === 'AGENT'
                  ? '/mobile-money'
                  : '/simulator'
              )}
              className="px-4 py-2 text-xs font-medium bg-cyan-600 hover:bg-cyan-500 text-white rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              {user?.role === 'CUSTOMER' || user?.role === 'AGENT' ? 'Open Wallet' : 'Open Simulator'}
            </button>
          </div>
        </header>

        {/* Simulated Data Transparency Strip */}
        <div className="px-4 sm:px-6 py-2 bg-slate-100 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400 flex flex-wrap items-center justify-between gap-2">
          <span>SIMULATED DATA — NOT REAL MOBILE NETWORK OR MOBILE MONEY PROVIDER DATA.</span>
          <span className="tabular-nums font-mono">
            Tick #{state?.tickCount ?? 0} · {state?.running ? `Running (${state.config.speed}×)` : 'Paused'}
          </span>
        </div>

        <main className="flex-1 p-4 sm:p-6 overflow-y-auto">{children}</main>
      </div>
    </div>
  );
}
