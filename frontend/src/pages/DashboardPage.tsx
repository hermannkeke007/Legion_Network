import React from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Gauge,
  Server,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import type { OverviewData } from '../types';
import {
  CheckTypeBadge,
  EmptyBanner,
  formatRelativeTime,
  StatusBadge,
} from '../components/StatusBadge';

interface DashboardPageProps {
  overview: OverviewData | null;
  onSelectService: (id: number) => void;
  onNavigate: (tab: string, filterStatus?: string) => void;
}

export const DashboardPage: React.FC<DashboardPageProps> = ({
  overview,
  onSelectService,
  onNavigate,
}) => {
  if (!overview) {
    return (
      <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="h-28 animate-pulse rounded-xl border border-slate-800 bg-slate-900/60" />
        ))}
      </div>
    );
  }

  const { hosts, services, poller, host_groups, unhandled_problems, top_latency, recent_incidents } =
    overview;
  const maxLatency = Math.max(...top_latency.map((x) => x.value), 1);

  if (hosts.total === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-800 bg-slate-900/70 px-6 py-16 text-center">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-sky-500/30 bg-sky-500/10 text-sky-400">
          <Server className="h-7 w-7" />
        </div>
        <h2 className="mt-4 text-lg font-bold text-white">Aucun équipement supervisé</h2>
        <p className="mt-1.5 max-w-md text-xs text-slate-400">
          Ton tableau de bord Legion_Network est vierge et prêt. Ajoute ton premier équipement réel
          (routeur, switch, serveur, pare-feu ou VM) pour démarrer la supervision en direct.
        </p>
        <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
          <button
            onClick={() => onNavigate('discovery')}
            className="rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-sky-500"
          >
            Scanner mon réseau (Auto-Discovery)
          </button>
          <button
            onClick={() => onNavigate('hosts')}
            className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-medium text-slate-200 transition hover:bg-slate-700"
          >
            + Ajouter un équipement manuellement
          </button>
          <button
            onClick={() => onNavigate('snmp')}
            className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-medium text-slate-200 transition hover:bg-slate-700"
          >
            Explorateur SNMP
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Top KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div
          onClick={() => onNavigate('hosts')}
          className="cursor-pointer rounded-xl border border-slate-800 bg-slate-900/80 p-4 transition hover:border-slate-700"
        >
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Hôtes supervisés</span>
            <Server className="h-4 w-4 text-sky-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-white">{hosts.total}</span>
            <span className="text-xs font-medium text-emerald-400">{hosts.UP} UP</span>
            {hosts.DOWN > 0 && (
              <span className="text-xs font-medium text-rose-400">{hosts.DOWN} DOWN</span>
            )}
          </div>
          <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
            <div
              className="h-full bg-emerald-500 transition-all"
              style={{ width: `${hosts.total ? (hosts.UP / hosts.total) * 100 : 100}%` }}
            />
          </div>
        </div>

        <div
          onClick={() => onNavigate('resources', 'CRITICAL')}
          className="cursor-pointer rounded-xl border border-slate-800 bg-slate-900/80 p-4 transition hover:border-rose-500/40"
        >
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Problèmes non traités</span>
            <AlertTriangle
              className={`h-4 w-4 ${
                services.unhandled_critical > 0 ? 'text-rose-400' : 'text-amber-400'
              }`}
            />
          </div>
          <div className="mt-2 flex items-baseline gap-3">
            <span className="text-2xl font-bold text-white">
              {services.unhandled_critical + services.unhandled_warning}
            </span>
            <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-xs font-semibold text-rose-400">
              {services.unhandled_critical} CRIT
            </span>
            <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-xs font-semibold text-amber-400">
              {services.unhandled_warning} WARN
            </span>
          </div>
          <p className="mt-2.5 text-[11px] text-slate-400">
            {services.acknowledged} acquitté(s) • {services.in_downtime} en downtime
          </p>
        </div>

        <div
          onClick={() => onNavigate('sla')}
          className="cursor-pointer rounded-xl border border-slate-800 bg-slate-900/80 p-4 transition hover:border-emerald-500/40"
        >
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Disponibilité Globale (24h)</span>
            <ShieldCheck className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono text-2xl font-bold text-emerald-400">
              {poller.availability_24h.toFixed(2)}%
            </span>
            <span className="text-xs text-slate-500">SLA cible 99.5%</span>
          </div>
          <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
            <div
              className={`h-full transition-all ${
                poller.availability_24h >= 99.5 ? 'bg-emerald-500' : 'bg-amber-500'
              }`}
              style={{ width: `${Math.min(100, poller.availability_24h)}%` }}
            />
          </div>
        </div>

        <div
          onClick={() => onNavigate('resources')}
          className="cursor-pointer rounded-xl border border-slate-800 bg-slate-900/80 p-4 transition hover:border-slate-700"
        >
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Services & Moteur Poller</span>
            <Activity className="h-4 w-4 text-cyan-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-white">{services.total}</span>
            <span className="text-xs text-emerald-400">{services.OK} OK</span>
            {poller.active_downtimes > 0 && (
              <span className="inline-flex items-center gap-0.5 text-xs text-purple-400">
                <Wrench className="h-3 w-3" /> {poller.active_downtimes} DT
              </span>
            )}
          </div>
          <p className="mt-2.5 font-mono text-[11px] text-slate-400">
            {poller.total_checks_executed} exécutions •{' '}
            {poller.last_cycle_at ? `Cycle ${formatRelativeTime(poller.last_cycle_at)}` : 'Démarrage...'}
          </p>
        </div>
      </div>

      {/* Main 2-column grid */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left: Unhandled Problems (Centreon style) */}
        <div className="rounded-xl border border-slate-800 bg-slate-900/75 p-4 lg:col-span-7">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-white">Alertes non traitées (Unhandled)</h2>
              <p className="text-xs text-slate-400">
                Services en erreur non acquittés et hors période de maintenance
              </p>
            </div>
            <button
              onClick={() => onNavigate('resources', 'UNHANDLED')}
              className="inline-flex items-center gap-1 text-xs font-medium text-sky-400 hover:text-sky-300"
            >
              Tout voir <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {unhandled_problems.length === 0 ? (
            <EmptyBanner
              icon="ok"
              title="Aucune alerte non traitée"
              subtitle="Tous les services sont nominaux, acquittés ou en maintenance planifiée."
            />
          ) : (
            <div className="divide-y divide-slate-800/80 overflow-hidden rounded-lg border border-slate-800">
              {unhandled_problems.map((svc) => (
                <div
                  key={svc.id}
                  onClick={() => onSelectService(svc.id)}
                  className="flex cursor-pointer items-center justify-between gap-3 bg-slate-950/40 px-3.5 py-2.5 transition hover:bg-slate-800/60"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge status={svc.status} compact />
                      <span className="text-xs font-semibold text-white">{svc.host_name}</span>
                      <span className="text-slate-600">/</span>
                      <span className="text-xs font-medium text-sky-300">{svc.name}</span>
                      <CheckTypeBadge type={svc.check_type} />
                    </div>
                    <p className="mt-1 truncate font-mono text-[11px] text-slate-400">{svc.output}</p>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="font-mono text-[11px] text-slate-400">
                      {formatRelativeTime(svc.last_state_change)}
                    </div>
                    <div className="text-[10px] text-sky-400">Inspecter →</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Right: Host Groups Matrix */}
        <div className="rounded-xl border border-slate-800 bg-slate-900/75 p-4 lg:col-span-5">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-white">Santé par groupe d'hôtes</h2>
              <p className="text-xs text-slate-400">Répartition des statuts de services</p>
            </div>
          </div>

          <div className="space-y-3">
            {host_groups.map((grp) => {
              const total = grp.ok + grp.warning + grp.critical + grp.unknown;
              const okW = total ? (grp.ok / total) * 100 : 100;
              const warnW = total ? (grp.warning / total) * 100 : 0;
              const critW = total ? (grp.critical / total) * 100 : 0;
              return (
                <div key={grp.name} className="rounded-lg border border-slate-800/80 bg-slate-950/50 p-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-200">{grp.name}</span>
                    <span className="font-mono text-[11px] text-slate-400">
                      {grp.hosts} hôte(s) •{' '}
                      <span className="text-emerald-400">{grp.ok} OK</span>
                      {grp.warning > 0 && <span className="ml-1.5 text-amber-400">{grp.warning} W</span>}
                      {grp.critical > 0 && <span className="ml-1.5 text-rose-400">{grp.critical} C</span>}
                    </span>
                  </div>
                  <div className="mt-2 flex h-2 w-full overflow-hidden rounded-full bg-slate-800">
                    <div className="bg-emerald-500" style={{ width: `${okW}%` }} />
                    <div className="bg-amber-400" style={{ width: `${warnW}%` }} />
                    <div className="bg-rose-500" style={{ width: `${critW}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Bottom 2-column grid: Top Latency & Recent Incidents */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="rounded-xl border border-slate-800 bg-slate-900/75 p-4 lg:col-span-5">
          <div className="mb-3 flex items-center gap-2">
            <Gauge className="h-4 w-4 text-sky-400" />
            <h2 className="text-sm font-semibold text-white">Top Latences Réseau & HTTP (ms)</h2>
          </div>
          <div className="space-y-2.5">
            {top_latency.map((item) => (
              <div
                key={item.service_id}
                onClick={() => onSelectService(item.service_id)}
                className="cursor-pointer rounded-lg px-2 py-1 transition hover:bg-slate-800/60"
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="truncate text-slate-300">{item.label}</span>
                  <span className="ml-2 font-mono font-semibold text-sky-300">
                    {item.value.toFixed(1)} ms
                  </span>
                </div>
                <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                  <div
                    className={`h-full rounded-full ${
                      item.status === 'CRITICAL'
                        ? 'bg-rose-500'
                        : item.status === 'WARNING'
                        ? 'bg-amber-400'
                        : 'bg-sky-500'
                    }`}
                    style={{ width: `${Math.max(4, (item.value / maxLatency) * 100)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/75 p-4 lg:col-span-7">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">Journal des incidents récents</h2>
            <button
              onClick={() => onNavigate('incidents')}
              className="inline-flex items-center gap-1 text-xs font-medium text-sky-400 hover:text-sky-300"
            >
              Gérer <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="space-y-2">
            {recent_incidents.slice(0, 6).map((inc) => (
              <div
                key={inc.id}
                onClick={() => inc.service_id && onSelectService(inc.service_id)}
                className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-slate-800/70 bg-slate-950/40 px-3 py-2 text-xs transition hover:border-slate-700"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <StatusBadge status={inc.severity} compact />
                    <StatusBadge status={inc.status} compact />
                    <span className="truncate font-medium text-slate-200">{inc.summary}</span>
                  </div>
                  {inc.ack_comment && (
                    <p className="mt-1 flex items-center gap-1 text-[11px] text-sky-300">
                      <CheckCircle2 className="h-3 w-3" /> {inc.acknowledged_by}: {inc.ack_comment}
                    </p>
                  )}
                </div>
                <span className="shrink-0 font-mono text-[11px] text-slate-500">
                  il y a {formatRelativeTime(inc.started_at)}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
