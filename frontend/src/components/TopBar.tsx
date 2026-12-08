import React from 'react';
import {
  Activity,
  Lock,
  Moon,
  RefreshCw,
  Search,
  Server,
  Sun,
  Unlock,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type { OverviewData } from '../types';

interface TopBarProps {
  overview: OverviewData | null;
  wsConnected: boolean;
  globalSearch: string;
  onGlobalSearchChange: (v: string) => void;
  onRefresh: () => void;
  refreshing: boolean;
  onQuickFilter: (status: string) => void;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  soundEnabled: boolean;
  onToggleSound: () => void;
  authEnabled: boolean;
  onOpenSecurity: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  overview,
  wsConnected,
  globalSearch,
  onGlobalSearchChange,
  onRefresh,
  refreshing,
  onQuickFilter,
  theme,
  onToggleTheme,
  soundEnabled,
  onToggleSound,
  authEnabled,
  onOpenSecurity,
}) => {
  const hosts = overview?.hosts;
  const svcs = overview?.services;
  const poller = overview?.poller;

  return (
    <header className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 bg-slate-950/90 px-5 py-2.5 backdrop-blur-md">
      {/* Left: Centreon-style live tactical status counters */}
      <div className="flex flex-wrap items-center gap-2">
        {/* Poller Engine Status */}
        <div className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs">
          <span
            className={`h-2 w-2 rounded-full ${
              poller?.running ? 'bg-emerald-400 shadow-[0_0_8px_#34d399]' : 'bg-rose-500'
            }`}
          />
          <span className="font-medium text-slate-300">Poller</span>
          <span className="font-mono text-[11px] text-slate-400">
            {poller ? `${poller.total_checks_executed} checks` : '—'}
          </span>
        </div>

        {/* Hosts Counters */}
        <div className="flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900 px-2 py-1 text-xs">
          <Server className="mr-1 h-3.5 w-3.5 text-slate-400" />
          <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono font-bold text-emerald-400" title="Hôtes UP">
            {hosts?.UP ?? 0} UP
          </span>
          <span
            className={`rounded px-1.5 py-0.5 font-mono font-bold ${
              (hosts?.DOWN ?? 0) > 0
                ? 'bg-rose-500/20 text-rose-400'
                : 'bg-slate-800 text-slate-500'
            }`}
            title="Hôtes DOWN"
          >
            {hosts?.DOWN ?? 0} DOWN
          </span>
        </div>

        {/* Services Counters (clickable quick filters) */}
        <div className="flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900 px-2 py-1 text-xs">
          <Activity className="mr-1 h-3.5 w-3.5 text-slate-400" />
          <button
            onClick={() => onQuickFilter('CRITICAL')}
            className={`rounded px-1.5 py-0.5 font-mono font-bold transition ${
              (svcs?.CRITICAL ?? 0) > 0
                ? 'bg-rose-500/20 text-rose-400 hover:bg-rose-500/30'
                : 'bg-slate-800 text-slate-500 hover:text-slate-300'
            }`}
            title="Filtrer les services CRITICAL"
          >
            {svcs?.CRITICAL ?? 0} CRIT
          </button>
          <button
            onClick={() => onQuickFilter('WARNING')}
            className={`rounded px-1.5 py-0.5 font-mono font-bold transition ${
              (svcs?.WARNING ?? 0) > 0
                ? 'bg-amber-500/20 text-amber-400 hover:bg-amber-500/30'
                : 'bg-slate-800 text-slate-500 hover:text-slate-300'
            }`}
            title="Filtrer les services WARNING"
          >
            {svcs?.WARNING ?? 0} WARN
          </button>
          <button
            onClick={() => onQuickFilter('OK')}
            className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono font-bold text-emerald-400 transition hover:bg-emerald-500/25"
            title="Filtrer les services OK"
          >
            {svcs?.OK ?? 0} OK
          </button>
        </div>
      </div>

      {/* Right: Search, WS status & refresh */}
      <div className="flex items-center gap-2.5">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
          <input
            type="text"
            value={globalSearch}
            onChange={(e) => onGlobalSearchChange(e.target.value)}
            placeholder="Rechercher hôte, IP, service..."
            className="w-52 rounded-lg border border-slate-800 bg-slate-900 py-1.5 pl-8 pr-3 text-xs text-slate-200 placeholder-slate-500 outline-none transition focus:border-sky-500/60 focus:ring-1 focus:ring-sky-500/40 sm:w-64"
          />
        </div>

        <span
          title={wsConnected ? 'Flux temps réel WebSocket connecté' : 'Reconnexion WebSocket...'}
          className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-[11px] font-medium ${
            wsConnected
              ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-400'
              : 'border-amber-500/25 bg-amber-500/10 text-amber-400'
          }`}
        >
          {wsConnected ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
          <span className="hidden sm:inline">{wsConnected ? 'Live' : 'Sync'}</span>
        </span>

        <button
          onClick={onToggleSound}
          title={soundEnabled ? 'Alertes sonores & bureau actives (cliquer pour couper)' : 'Alertes sonores coupées (cliquer pour activer)'}
          className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-medium transition ${
            soundEnabled
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20'
              : 'border-slate-800 bg-slate-900 text-slate-500 hover:text-slate-300'
          }`}
        >
          {soundEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
        </button>

        <button
          onClick={onOpenSecurity}
          title={authEnabled ? 'Sécurité activée (mot de passe requis)' : 'Sécurité : cliquer pour protéger par mot de passe'}
          className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-medium transition ${
            authEnabled
              ? 'border-sky-500/35 bg-sky-500/15 text-sky-300 hover:bg-sky-500/25'
              : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-white'
          }`}
        >
          {authEnabled ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
        </button>

        <button
          onClick={onToggleTheme}
          title={theme === 'dark' ? 'Passer en mode jour' : 'Passer en mode nuit'}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-300 transition hover:border-slate-700 hover:bg-slate-800 hover:text-white"
        >
          {theme === 'dark' ? (
            <>
              <Sun className="h-3.5 w-3.5 text-amber-400" />
              <span className="hidden sm:inline">Jour</span>
            </>
          ) : (
            <>
              <Moon className="h-3.5 w-3.5 text-sky-400" />
              <span className="hidden sm:inline">Nuit</span>
            </>
          )}
        </button>

        <button
          onClick={onRefresh}
          disabled={refreshing}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-300 transition hover:border-slate-700 hover:bg-slate-800 hover:text-white disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          <span className="hidden md:inline">Actualiser</span>
        </button>
      </div>
    </header>
  );
};
