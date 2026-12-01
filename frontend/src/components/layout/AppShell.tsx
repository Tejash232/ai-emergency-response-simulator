import { useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { useSimulation } from '../../hooks/useSimulation';
import { DISCLAIMER } from '../../types/domain';
import { SimulationControls } from '../controls/SimulationControls';

const NAV = [
  { to: '/', label: 'Overview', end: true },
  { to: '/map', label: 'Live map' },
  { to: '/incidents', label: 'Incidents' },
  { to: '/fleet', label: 'Fleet' },
  { to: '/hospitals', label: 'Hospitals' },
  { to: '/decisions', label: 'AI decisions' },
  { to: '/evaluation', label: 'Evaluation' },
];

export function AppShell() {
  const { connection, transport, error, clearError } = useSimulation();
  const [navOpen, setNavOpen] = useState(false);

  return (
    <div className="flex min-h-screen flex-col">
      <div role="note" className="bg-slate-900 px-4 py-1.5 text-center text-xs text-slate-200">
        {DISCLAIMER}
      </div>

      <div className="flex flex-1">
        <aside
          className={`fixed inset-y-0 left-0 z-[1100] w-56 transform border-r border-slate-200 bg-white pt-8 transition-transform md:static md:translate-x-0 md:pt-0 ${
            navOpen ? 'translate-x-0' : '-translate-x-full'
          }`}
        >
          <div className="flex items-center gap-2 px-4 py-4">
            <span className="grid h-8 w-8 place-items-center rounded-lg bg-red-600 text-white" aria-hidden>
              <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><path d="M6 1h4v5h5v4h-5v5H6v-5H1V6h5z" /></svg>
            </span>
            <div className="leading-tight">
              <div className="text-sm font-semibold">Emergency Response</div>
              <div className="text-xs text-slate-500">Resource simulator</div>
            </div>
          </div>
          <nav className="space-y-0.5 px-2" aria-label="Main">
            {NAV.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                onClick={() => setNavOpen(false)}
                className={({ isActive }) =>
                  `block rounded-lg px-3 py-2 text-sm font-medium ${
                    isActive ? 'bg-red-50 text-red-700' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>
          <div className="mt-6 px-4 text-xs text-slate-500">
            <ConnectionBadge status={connection} kind={transport.kind} />
          </div>
        </aside>
        {navOpen && (
          <button
            className="fixed inset-0 z-[1050] bg-slate-900/30 md:hidden"
            aria-label="Close navigation"
            onClick={() => setNavOpen(false)}
          />
        )}

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-[1000] border-b border-slate-200 bg-white/95 px-4 py-3 backdrop-blur">
            <div className="flex items-start gap-3">
              <button
                className="mt-1 rounded-md p-1 text-slate-600 hover:bg-slate-100 md:hidden"
                aria-label="Open navigation"
                onClick={() => setNavOpen(true)}
              >
                <svg width="20" height="20" viewBox="0 0 20 20" fill="currentColor" aria-hidden><path d="M3 5h14v2H3zM3 9h14v2H3zM3 13h14v2H3z" /></svg>
              </button>
              <div className="min-w-0 flex-1">
                <SimulationControls />
              </div>
            </div>
          </header>

          {error && (
            <div role="alert" className="mx-4 mt-4 flex items-start justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              <span>{error}</span>
              <button className="font-medium underline" onClick={clearError}>
                Dismiss
              </button>
            </div>
          )}

          <main className="flex-1 p-4">
            <Outlet />
          </main>
        </div>
      </div>
    </div>
  );
}

function ConnectionBadge({ status, kind }: { status: string; kind: 'api' | 'mock' }) {
  if (kind === 'mock') {
    return (
      <div className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-amber-900">
        <div className="font-semibold">Demo mode</div>
        <div>In-browser demo engine. Set VITE_DATA_SOURCE=api to use the backend.</div>
      </div>
    );
  }
  const dot = status === 'connected' ? 'bg-emerald-500' : status === 'connecting' ? 'bg-amber-500' : 'bg-red-500';
  return (
    <div className="flex items-center gap-2">
      <span className={`h-2 w-2 rounded-full ${dot}`} aria-hidden />
      Backend {status}
    </div>
  );
}
