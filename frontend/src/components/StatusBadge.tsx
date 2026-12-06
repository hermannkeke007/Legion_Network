import React from 'react';
import { CheckCircle2, Clock, Radio, ShieldAlert, Wrench } from 'lucide-react';

const STATUS_STYLES: Record<string, string> = {
  OK: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
  UP: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
  RESOLVED: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
  WARNING: 'bg-amber-500/15 text-amber-400 border-amber-500/30',
  CRITICAL: 'bg-rose-500/15 text-rose-400 border-rose-500/30',
  DOWN: 'bg-rose-500/15 text-rose-400 border-rose-500/30',
  OPEN: 'bg-rose-500/15 text-rose-400 border-rose-500/30',
  UNKNOWN: 'bg-violet-500/15 text-violet-400 border-violet-500/30',
  UNREACHABLE: 'bg-violet-500/15 text-violet-400 border-violet-500/30',
  ACKNOWLEDGED: 'bg-sky-500/15 text-sky-400 border-sky-500/30',
  PENDING: 'bg-slate-500/15 text-slate-400 border-slate-500/30',
};

const DOT_STYLES: Record<string, string> = {
  OK: 'bg-emerald-400',
  UP: 'bg-emerald-400',
  RESOLVED: 'bg-emerald-400',
  WARNING: 'bg-amber-400',
  CRITICAL: 'bg-rose-500 animate-pulse',
  DOWN: 'bg-rose-500 animate-pulse',
  OPEN: 'bg-rose-500 animate-pulse',
  UNKNOWN: 'bg-violet-400',
  ACKNOWLEDGED: 'bg-sky-400',
  PENDING: 'bg-slate-400',
};

export const StatusBadge: React.FC<{ status: string; compact?: boolean }> = ({ status, compact }) => {
  const key = (status || 'PENDING').toUpperCase();
  const cls = STATUS_STYLES[key] || STATUS_STYLES.PENDING;
  const dot = DOT_STYLES[key] || DOT_STYLES.PENDING;
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border font-semibold tracking-wide ${cls} ${
        compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-xs'
      }`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />
      {key}
    </span>
  );
};

export const CheckTypeBadge: React.FC<{ type: string }> = ({ type }) => {
  const colors: Record<string, string> = {
    ping: 'bg-cyan-500/10 text-cyan-300 border-cyan-500/25',
    tcp: 'bg-indigo-500/10 text-indigo-300 border-indigo-500/25',
    http: 'bg-teal-500/10 text-teal-300 border-teal-500/25',
    snmp: 'bg-fuchsia-500/10 text-fuchsia-300 border-fuchsia-500/25',
    ssl: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25',
    dns: 'bg-sky-500/10 text-sky-300 border-sky-500/25',
  };
  const cls = colors[type.toLowerCase()] || 'bg-slate-800 text-slate-300 border-slate-700';
  return (
    <span className={`inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase ${cls}`}>
      {type}
    </span>
  );
};

export const StateFlags: React.FC<{
  acknowledged?: number;
  inDowntime?: number;
  isSimulated?: number;
}> = ({ acknowledged, inDowntime, isSimulated }) => (
  <span className="inline-flex items-center gap-1">
    {acknowledged ? (
      <span
        title="Acquitté"
        className="inline-flex items-center gap-0.5 rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-medium text-sky-300 border border-sky-500/30"
      >
        <CheckCircle2 className="h-3 w-3" /> ACK
      </span>
    ) : null}
    {inDowntime ? (
      <span
        title="En maintenance (Downtime)"
        className="inline-flex items-center gap-0.5 rounded bg-purple-500/15 px-1.5 py-0.5 text-[10px] font-medium text-purple-300 border border-purple-500/30"
      >
        <Wrench className="h-3 w-3" /> DT
      </span>
    ) : null}
    {isSimulated ? (
      <span
        title="Hôte/service de démo simulé"
        className="inline-flex items-center gap-0.5 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium text-slate-400 border border-slate-700"
      >
        <Radio className="h-2.5 w-2.5" /> SIM
      </span>
    ) : null}
  </span>
);

export function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const normalized = iso.includes('T') ? iso : iso.replace(' ', 'T') + 'Z';
  const dt = new Date(normalized);
  if (Number.isNaN(dt.getTime())) return iso;
  const diffSec = Math.max(0, Math.floor((Date.now() - dt.getTime()) / 1000));
  if (diffSec < 60) return `${diffSec}s`;
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min}m ${diffSec % 60}s`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ${min % 60}m`;
  const d = Math.floor(hr / 24);
  return `${d}j ${hr % 24}h`;
}

export function formatLocalTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const normalized = iso.includes('T') ? iso : iso.replace(' ', 'T') + 'Z';
  const dt = new Date(normalized);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleString('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export const EmptyBanner: React.FC<{ icon?: 'ok' | 'clock'; title: string; subtitle: string }> = ({
  icon = 'ok',
  title,
  subtitle,
}) => (
  <div className="flex flex-col items-center justify-center rounded-xl border border-slate-800/80 bg-slate-900/40 py-10 text-center">
    {icon === 'ok' ? (
      <ShieldAlert className="mb-2 h-8 w-8 text-emerald-400/70" />
    ) : (
      <Clock className="mb-2 h-8 w-8 text-slate-500" />
    )}
    <p className="text-sm font-medium text-slate-200">{title}</p>
    <p className="mt-1 text-xs text-slate-400">{subtitle}</p>
  </div>
);
