import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Check, ChevronDown, MapPin } from 'lucide-react';
import { ScenarioDefinition } from '../types/coopmesh';

interface ScenarioDropdownMenuProps {
  scenarios: ScenarioDefinition[];
  activeScenarioId: string | null;
  disabled?: boolean;
  onSelectScenario: (scenarioId: string) => void;
}

export function ScenarioDropdownMenu({
  scenarios,
  activeScenarioId,
  disabled = false,
  onSelectScenario,
}: ScenarioDropdownMenuProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const containerRef = useRef<HTMLDivElement | null>(null);

  const activeScenario = useMemo(
    () => scenarios.find((s) => s.id === activeScenarioId) ?? scenarios.find((s) => s.id === 'SCN-05') ?? scenarios[0],
    [scenarios, activeScenarioId]
  );

  // Close on outside click or Escape key
  useEffect(() => {
    if (!open) return;

    const handleMouseDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };

    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const filteredScenarios = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return scenarios;
    return scenarios.filter(
      (s) =>
        s.title.toLowerCase().includes(q) ||
        s.category.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        String(s.number).includes(q)
    );
  }, [scenarios, query]);

  const fieldPresets = useMemo(
    () => filteredScenarios.filter((s) => s.category === 'Field Preset'),
    [filteredScenarios]
  );
  const protocolScenarios = useMemo(
    () => filteredScenarios.filter((s) => s.category !== 'Field Preset'),
    [filteredScenarios]
  );

  const handleChoose = (scenarioId: string) => {
    setOpen(false);
    setQuery('');
    onSelectScenario(scenarioId);
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label="Load Predefined Network Scenario"
        onClick={() => setOpen((prev) => !prev)}
        className="inline-flex items-center justify-between gap-2 px-3 py-2 text-xs font-medium rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 hover:border-cyan-500/60 text-slate-800 dark:text-slate-100 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
      >
        <MapPin className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400 shrink-0" />
        <span className="truncate max-w-[195px]">
          {activeScenario ? `${activeScenario.number}. ${activeScenario.title}` : 'Load Scenario'}
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.98 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            role="listbox"
            aria-label="Predefined Network Scenarios"
            className="absolute left-0 mt-2 w-[360px] max-w-[90vw] z-50 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xl overflow-hidden"
          >
            <div className="p-2.5 border-b border-slate-100 dark:border-slate-800">
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter scenarios (e.g. Market Day, Village, Outage)..."
                className="w-full px-2.5 py-1.5 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-cyan-500"
                autoFocus
              />
            </div>

            <div className="max-h-80 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/80">
              {fieldPresets.length > 0 && (
                <div className="py-1.5">
                  <div className="px-3 py-1 text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                    Grid Presets
                  </div>
                  {fieldPresets.map((s) => {
                    const selected = s.id === activeScenario?.id;
                    return (
                      <button
                        key={s.id}
                        type="button"
                        role="option"
                        aria-selected={selected}
                        onClick={() => handleChoose(s.id)}
                        className={`w-full text-left px-3 py-2 flex items-start justify-between gap-2.5 transition-colors ${
                          selected
                            ? 'bg-cyan-500/12 text-slate-900 dark:text-white'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/70 text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold truncate">
                            {s.number}. {s.title}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2 mt-0.5">
                            {s.description}
                          </div>
                        </div>
                        {selected && <Check className="w-3.5 h-3.5 text-cyan-500 shrink-0 mt-0.5" />}
                      </button>
                    );
                  })}
                </div>
              )}

              {protocolScenarios.length > 0 && (
                <div className="py-1.5">
                  <div className="px-3 py-1 text-[11px] font-semibold text-cyan-600 dark:text-cyan-400">
                    CoopMesh Scenarios (1–14)
                  </div>
                  {protocolScenarios.map((s) => {
                    const selected = s.id === activeScenario?.id;
                    return (
                      <button
                        key={s.id}
                        type="button"
                        role="option"
                        aria-selected={selected}
                        onClick={() => handleChoose(s.id)}
                        className={`w-full text-left px-3 py-2 flex items-start justify-between gap-2.5 transition-colors ${
                          selected
                            ? 'bg-cyan-500/12 text-slate-900 dark:text-white'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/70 text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 text-xs font-semibold">
                            <span className="truncate">
                              {s.number}. {s.title}
                            </span>
                            <span className="text-[11px] font-normal text-slate-400 shrink-0">
                              · {s.category}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1 mt-0.5">
                            {s.description}
                          </div>
                        </div>
                        {selected && <Check className="w-3.5 h-3.5 text-cyan-500 shrink-0 mt-0.5" />}
                      </button>
                    );
                  })}
                </div>
              )}

              {filteredScenarios.length === 0 && (
                <div className="px-3 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                  No scenarios matching &ldquo;{query}&rdquo;.
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
