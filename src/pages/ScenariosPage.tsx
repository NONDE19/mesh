import { useNavigate } from 'react-router-dom';
import { Play } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useSimulation } from '../context/SimulationContext';

export function ScenariosPage() {
  const { user } = useAuth();
  const { scenarios, state, loadScenario } = useSimulation();
  const navigate = useNavigate();

  const canLoad = user?.role === 'ADMIN' || user?.role === 'OPERATOR' || user?.role === 'AGENT';

  const handleLoad = async (id: string) => {
    await loadScenario(id);
    navigate('/simulator');
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      <div>
        <h1 className="text-2xl font-display font-bold text-slate-900 dark:text-white">
          Predefined Simulation Scenarios
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
          Select any of the structured simulation scenarios to reconfigure the rural topology, coverage, faults, and routing conditions.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {scenarios.map((s) => {
          const isActive = state?.activeScenarioId === s.id;
          return (
            <div
              key={s.id}
              className={`p-5 rounded-xl bg-white dark:bg-slate-900 border flex flex-col justify-between gap-4 ${
                isActive ? 'border-cyan-500' : 'border-slate-200 dark:border-slate-800'
              }`}
            >
              <div className="space-y-2">
                <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                  Scenario {String(s.number).padStart(2, '0')} · {s.category} · {s.recommendedMode}
                </div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">{s.title}</h2>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">{s.description}</p>
                <div className="pt-2 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                  Expected: {s.expectedOutcome}
                </div>
              </div>

              {canLoad && (
                <button
                  type="button"
                  onClick={() => handleLoad(s.id)}
                  className={`inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium rounded-lg transition-colors ${
                    isActive
                      ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                      : 'bg-cyan-600 hover:bg-cyan-500 text-white'
                  }`}
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>{isActive ? 'Active · Open Simulator' : 'Load & Launch'}</span>
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
