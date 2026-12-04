import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  Network,
  Radio,
  ShieldCheck,
  Smartphone,
  UserCog,
  Users,
  Wifi,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import type { UserRole } from '../types/coopmesh';

const demoAccounts: Array<{
  role: UserRole;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { role: 'ADMIN', label: 'Administrator', icon: ShieldCheck },
  { role: 'AGENT', label: 'Agent', icon: Smartphone },
  { role: 'CUSTOMER', label: 'Customer · Chanda Mwenya', icon: Users },
  { role: 'OPERATOR', label: 'Operator', icon: UserCog },
];

export function LoginPage() {
  const { login, demoLogin, register, loading } = useAuth();
  const navigate = useNavigate();
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [registerEmail, setRegisterEmail] = useState('');
  const [registerPassword, setRegisterPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<'login' | 'register'>('login');

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await login(loginEmail.trim(), loginPassword);
      navigate('/dashboard');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in failed.');
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await register({
        email: registerEmail.trim(),
        password: registerPassword,
        fullName: fullName.trim(),
        phoneNumber: phoneNumber.trim(),
      });
      navigate('/dashboard');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Account creation failed.');
    }
  };

  const handleDemoLogin = async (role: UserRole) => {
    setError(null);
    try {
      await demoLogin(role);
      navigate('/dashboard');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Demo sign-in failed.');
    }
  };

  const inputClass =
    'w-full rounded-xl border border-blue-100 bg-blue-50/80 px-4 py-3 text-sm text-slate-900 placeholder:text-slate-400 transition focus:border-blue-500 focus:bg-white focus:outline-none focus:ring-4 focus:ring-blue-600/10';
  const labelClass = 'mb-1.5 block text-xs font-medium text-slate-600';

  return (
    <main className="min-h-screen bg-[#eef3ff] p-0 text-slate-900 sm:p-4 lg:p-6">
      <div className="mx-auto grid min-h-[calc(100vh-3rem)] max-w-[1500px] overflow-hidden bg-white shadow-2xl shadow-blue-950/10 sm:rounded-[2rem] xl:grid-cols-[0.86fr_1.7fr]">
        <section className="relative flex min-h-[360px] flex-col justify-between overflow-hidden bg-gradient-to-br from-[#061b49] via-[#08285d] to-[#06458a] px-7 py-8 text-white sm:px-10 sm:py-10 xl:min-h-full xl:px-12 xl:py-12">
          <div className="pointer-events-none absolute -bottom-36 -left-20 h-80 w-80 rounded-full border border-cyan-300/10" />
          <div className="pointer-events-none absolute -bottom-28 -left-12 h-64 w-64 rounded-full border border-cyan-300/10" />
          <div className="pointer-events-none absolute bottom-0 left-0 right-0 h-40 bg-gradient-to-t from-cyan-400/10 to-transparent" />

          <div className="relative">
            <div className="flex items-center gap-3">
              <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-cyan-300/10 text-cyan-300 ring-1 ring-cyan-200/20">
                <Radio className="h-7 w-7" />
              </span>
              <div>
                <div className="font-display text-2xl font-bold tracking-tight">CoopMesh</div>
                <div className="text-xs tracking-wide text-blue-100/80">Connect · Transact · Empower</div>
              </div>
            </div>

            <div className="mt-10 max-w-md xl:mt-16">
              <p className="mb-3 text-xs font-semibold uppercase tracking-[0.18em] text-cyan-200">Cooperative connectivity</p>
              <h1 className="font-display text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">
                Welcome to CoopMesh
              </h1>
              <p className="mt-4 text-base font-medium text-blue-100 sm:text-lg">
                Secure. Reliable. Cooperative.
              </p>
              <p className="mt-4 max-w-sm text-sm leading-6 text-blue-100/80">
                Explore how a community mesh network can support mobile money transactions beyond cellular coverage.
              </p>
            </div>

            <div className="mt-9 grid max-w-md grid-cols-3 gap-3">
              {[
                { label: 'Secure transactions', icon: ShieldCheck },
                { label: 'Mesh connectivity', icon: Network },
                { label: 'Financial inclusion', icon: Wifi },
              ].map(({ label, icon: Icon }) => (
                <div key={label} className="flex flex-col items-center gap-2 text-center">
                  <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/10 text-cyan-200 ring-1 ring-white/10">
                    <Icon className="h-5 w-5" />
                  </span>
                  <span className="text-[11px] leading-4 text-blue-100/90">{label}</span>
                </div>
              ))}
            </div>
          </div>

          <p className="relative mt-10 border-t border-white/15 pt-4 text-[11px] leading-5 text-blue-100/70">
            SIMULATION ONLY — All accounts, funds, devices, towers, and network metrics are synthetic.
          </p>
        </section>

        <section className="flex items-center bg-[#f7f9ff] px-4 py-8 sm:px-7 lg:px-9 xl:px-8">
          <div className="mx-auto w-full max-w-xl">
            <article className="rounded-3xl border border-blue-100 bg-[#f0f5ff] p-6 shadow-lg shadow-blue-950/[0.04] sm:p-8">
              <div className="mb-6">
                <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-blue-50 text-blue-700">
                  {mode === 'login' ? <ShieldCheck className="h-6 w-6" /> : <Network className="h-6 w-6" />}
                </div>
                <h2 className="font-display text-2xl font-semibold tracking-tight text-[#0b245a]">
                  {mode === 'login' ? 'Sign in' : 'Create account'}
                </h2>
                <p className="mt-1.5 text-sm text-slate-500">
                  {mode === 'login'
                    ? 'Welcome back. Please sign in.'
                    : 'Join CoopMesh and explore the simulation.'}
                </p>
              </div>

              {mode === 'login' ? (
                <>
                  <form onSubmit={handleLogin} autoComplete="off" className="space-y-4">
                    <div>
                      <label htmlFor="login-email" className={labelClass}>Email address</label>
                      <input
                        id="login-email"
                        name="coopmesh-login-email"
                        type="email"
                        autoComplete="off"
                        required
                        value={loginEmail}
                        onChange={(e) => setLoginEmail(e.target.value)}
                        placeholder="Email address"
                        className={inputClass}
                      />
                    </div>
                    <div>
                      <label htmlFor="login-password" className={labelClass}>Password</label>
                      <input
                        id="login-password"
                        name="coopmesh-login-password"
                        type="password"
                        autoComplete="new-password"
                        required
                        value={loginPassword}
                        onChange={(e) => setLoginPassword(e.target.value)}
                        placeholder="Password"
                        className={inputClass}
                      />
                    </div>

                    {error && (
                      <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-xs leading-5 text-rose-700">
                        {error}
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={loading}
                      className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-700 px-4 py-3 text-sm font-semibold text-white transition hover:bg-blue-800 focus:outline-none focus:ring-4 focus:ring-blue-700/20 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {loading ? 'Please wait…' : 'Sign in'}
                      {!loading && <ArrowRight className="h-4 w-4" />}
                    </button>
                  </form>

                  <p className="mt-5 text-center text-xs text-slate-500">
                    Sign in with your registered email and password.
                  </p>
                  {(import.meta.env.DEV || import.meta.env.PROD) && (
                    <div className="mt-4 grid grid-cols-2 gap-2">
                      {demoAccounts
                        .filter(({ role }) =>
                          import.meta.env.DEV || role === 'CUSTOMER' || role === 'OPERATOR'
                        )
                        .map(({ role, label, icon: Icon }) => (
                          <button
                            key={role}
                            type="button"
                            disabled={loading}
                            onClick={() => void handleDemoLogin(role)}
                            className="flex items-center justify-center gap-2 rounded-xl border border-blue-200 bg-white/70 px-3 py-2.5 text-xs font-medium text-slate-700 transition hover:border-blue-400 hover:bg-white focus:outline-none focus:ring-4 focus:ring-blue-600/10 disabled:cursor-not-allowed disabled:opacity-60"
                          >
                            <Icon className="h-4 w-4 text-blue-700" />
                            {import.meta.env.PROD
                              ? role === 'CUSTOMER'
                                ? 'Try Customer Demo · Chanda Mwenya'
                                : 'Try Network Operator Demo'
                              : label}
                          </button>
                        ))}
                    </div>
                  )}
                  {import.meta.env.PROD && (
                    <p className="mt-2 text-center text-xs text-slate-500">
                      Shared demo accounts: activity may be visible to other visitors and reset periodically. The operator demo can change network and simulation settings.
                    </p>
                  )}
                  <p className="mt-6 text-center text-sm text-slate-600">
                    Don’t have an account?{' '}
                    <button
                      type="button"
                      onClick={() => {
                        setMode('register');
                        setError(null);
                      }}
                      className="font-semibold text-blue-700 hover:text-blue-900"
                    >
                      Sign up
                    </button>
                  </p>
                </>
              ) : (
                <>
                  <form onSubmit={handleRegister} autoComplete="off" className="space-y-3">
                    <div>
                      <label htmlFor="register-name" className={labelClass}>Full name</label>
                      <input
                        id="register-name"
                        name="coopmesh-register-name"
                        type="text"
                        autoComplete="off"
                        required
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="Full name"
                        className={inputClass}
                      />
                    </div>
                    <div>
                      <label htmlFor="register-email" className={labelClass}>Email address</label>
                      <input
                        id="register-email"
                        name="coopmesh-register-email"
                        type="email"
                        autoComplete="off"
                        required
                        value={registerEmail}
                        onChange={(e) => setRegisterEmail(e.target.value)}
                        placeholder="Email address"
                        className={inputClass}
                      />
                    </div>
                    <div>
                      <label htmlFor="register-phone" className={labelClass}>Phone number</label>
                      <input
                        id="register-phone"
                        name="coopmesh-register-phone"
                        type="tel"
                        autoComplete="off"
                        required
                        value={phoneNumber}
                        onChange={(e) => setPhoneNumber(e.target.value)}
                        placeholder="+260 97 123 4567"
                        className={inputClass}
                      />
                    </div>
                    <div>
                      <label htmlFor="register-password" className={labelClass}>Password</label>
                      <input
                        id="register-password"
                        name="coopmesh-register-password"
                        type="password"
                        autoComplete="new-password"
                        required
                        value={registerPassword}
                        onChange={(e) => setRegisterPassword(e.target.value)}
                        placeholder="Create a password"
                        className={inputClass}
                      />
                    </div>

                    {error && (
                      <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-xs leading-5 text-rose-700">
                        {error}
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={loading}
                      className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-700 px-4 py-3 text-sm font-semibold text-white transition hover:bg-blue-800 focus:outline-none focus:ring-4 focus:ring-blue-700/20 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {loading ? 'Please wait…' : 'Create account'}
                      {!loading && <ArrowRight className="h-4 w-4" />}
                    </button>
                  </form>
                  <p className="mt-6 text-center text-sm text-slate-600">
                    Already have an account?{' '}
                    <button
                      type="button"
                      onClick={() => {
                        setMode('login');
                        setError(null);
                      }}
                      className="font-semibold text-blue-700 hover:text-blue-900"
                    >
                      Sign in
                    </button>
                  </p>
                </>
              )}
            </article>
          </div>
        </section>
      </div>
    </main>
  );
}
