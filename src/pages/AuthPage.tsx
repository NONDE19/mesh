import React, { useState } from 'react';
import { Radio, ShieldCheck, UserCheck, Users, Wallet } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import type { UserRole } from '../types/coopmesh';

export function AuthPage() {
  const { login, demoLogin, register, loading } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    try {
      if (mode === 'login') {
        await login(email.trim(), password);
      } else {
        await register({
          email: email.trim(),
          password,
          fullName: fullName.trim(),
          phoneNumber: phoneNumber.trim(),
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed. Please try again.');
    }
  };

  const handleDemoLogin = async (role: UserRole) => {
    setError(null);
    try {
      await demoLogin(role);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Demo login failed. Please try again.');
    }
  };

  const quickRoles: Array<{ role: UserRole; title: string; subtitle: string; Icon: typeof Wallet }> = [
    {
      role: 'AGENT',
      title: 'Mobile Money Agent',
      subtitle: 'Mwansa Kiosk Â· Float K5,000 Â· Outside Cellular Coverage',
      Icon: Wallet,
    },
    {
      role: 'CUSTOMER',
      title: 'Rural Customer',
      subtitle: 'Chisomo Banda Â· Wallet K500 Â· Weak Coverage Zone',
      Icon: Users,
    },
    {
      role: 'OPERATOR',
      title: 'Network Analyst',
      subtitle: 'Kabwe Tembo Â· Topology, Routing & Scenario Controls',
      Icon: Radio,
    },
    {
      role: 'ADMIN',
      title: 'CoopMesh Administrator',
      subtitle: 'CoopMesh Â· Full User, Device, Ledger & Reset Access',
      Icon: ShieldCheck,
    },
  ];

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col justify-center px-4 py-10">
      <div className="max-w-5xl w-full mx-auto grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
        {/* Left Briefing Panel */}
        <div className="lg:col-span-6 bg-slate-900 border border-slate-800 rounded-2xl p-8 flex flex-col justify-between space-y-6">
          <div className="space-y-4">
            <div className="text-xs font-medium text-sky-400">
              University Innovation Prototype Â· Rural Zambia Mesh Simulation
            </div>
            <h1 className="font-display text-3xl font-bold tracking-tight text-white">
              CoopMesh
            </h1>
            <p className="text-sm text-slate-300 leading-relaxed">
              Server-Assisted Cooperative Wireless Mesh Network for Mobile Money Transactions in Rural Areas. Connecting communities through cooperation.
            </p>
            <div className="pt-2 space-y-2.5 text-xs text-slate-400">
              <div className="flex items-start gap-2.5">
                <span className="font-mono text-emerald-400">01</span>
                <span>Simulates Euclidean cellular coverage (strong, weak, no signal) and local D2D neighbour discovery.</span>
              </div>
              <div className="flex items-start gap-2.5">
                <span className="font-mono text-emerald-400">02</span>
                <span>Compares Conventional direct failure against single-hop and multi-hop cooperative relay delivery.</span>
              </div>
              <div className="flex items-start gap-2.5">
                <span className="font-mono text-emerald-400">03</span>
                <span>Enforces atomic double-entry ledger updates, idempotency keys, and dynamic route recovery.</span>
              </div>
            </div>
          </div>

          <div className="pt-4 border-t border-slate-800 space-y-3">
            <div className="text-xs font-semibold text-slate-200 flex items-center gap-2">
              <UserCheck className="w-4 h-4 text-sky-400" />
              <span>Demo Mode Quick-Access (Role-Based)</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {quickRoles.map((item) => {
                const Icon = item.Icon;
                return (
                  <button
                    key={item.role}
                    type="button"
                    disabled={loading}
                    onClick={() => void handleDemoLogin(item.role)}
                    className="text-left p-3 rounded-xl bg-slate-950/80 border border-slate-800 hover:border-sky-500/60 hover:bg-slate-800/70 transition-colors disabled:opacity-50"
                  >
                    <div className="flex items-center gap-2 text-xs font-semibold text-white">
                      <Icon className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                      <span>{item.title}</span>
                    </div>
                    <p className="text-[11px] text-slate-400 mt-1 leading-snug">{item.subtitle}</p>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Right Sign-In / Registration Panel */}
        <div className="lg:col-span-6 bg-slate-900 border border-slate-800 rounded-2xl p-8 flex flex-col justify-center">
          <div className="flex items-center gap-1 p-1 bg-slate-950 rounded-lg border border-slate-800 mb-6">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError(null);
              }}
              className={`flex-1 py-2 text-xs font-medium rounded-md transition-colors ${
                mode === 'login' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Account Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setError(null);
              }}
              className={`flex-1 py-2 text-xs font-medium rounded-md transition-colors ${
                mode === 'register' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Register Account
            </button>
          </div>

          <h2 className="font-display text-xl font-semibold text-white mb-1">
            {mode === 'login' ? 'Sign in to CoopMesh' : 'Create Simulated Account'}
          </h2>
          <p className="text-xs text-slate-400 mb-5">
            {mode === 'login'
              ? 'Sign in with your email address and password or select a demo role on the left.'
              : 'New customer accounts receive a K250 simulated wallet balance.'}
          </p>

          {error && (
            <div className="mb-4 px-3 py-2.5 rounded-lg bg-rose-950/50 border border-rose-800 text-xs text-rose-300">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'register' && (
              <>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">Full Name</label>
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="e.g. Mulenga Chileshe"
                    className="w-full px-3.5 py-2.5 rounded-lg bg-slate-950 border border-slate-800 text-sm text-white focus:outline-none focus:border-sky-500"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">Phone Number (Synthetic)</label>
                    <input
                      type="text"
                      required
                      value={phoneNumber}
                      onChange={(e) => setPhoneNumber(e.target.value)}
                      placeholder="+26097..."
                      className="w-full px-3.5 py-2.5 rounded-lg bg-slate-950 border border-slate-800 text-sm text-white focus:outline-none focus:border-sky-500"
                    />
                  </div>
                </div>
              </>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Email Address</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Enter email address"
                className="w-full px-3.5 py-2.5 rounded-lg bg-slate-950 border border-slate-800 text-sm text-white focus:outline-none focus:border-sky-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Password</label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimum 6 characters"
                className="w-full px-3.5 py-2.5 rounded-lg bg-slate-950 border border-slate-800 text-sm text-white focus:outline-none focus:border-sky-500"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 px-4 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-sm font-medium transition-colors disabled:opacity-50"
            >
              {loading ? 'Authenticating...' : mode === 'login' ? 'Sign In' : 'Create Account'}
            </button>
          </form>

          <p className="mt-6 text-[11px] text-slate-500 text-center">
            SIMULATED PROTOTYPE â€” All accounts, funds (ZMW K), and cellular metrics are synthetic.
          </p>
        </div>
      </div>
    </div>
  );
}

