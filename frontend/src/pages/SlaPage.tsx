import React, { useEffect, useState } from 'react';
import { Download, ShieldCheck } from 'lucide-react';
import { api } from '../api';
import type { SlaReport } from '../types';
import { CheckTypeBadge, StatusBadge } from '../components/StatusBadge';

export const SlaPage: React.FC<{ onSelectService: (id: number) => void }> = ({
  onSelectService,
}) => {
  const [periodHours, setPeriodHours] = useState(24);
  const [slaTarget, setSlaTarget] = useState(99.5);
  const [report, setReport] = useState<SlaReport | null>(null);

  useEffect(() => {
    api.getSla(periodHours, slaTarget).then(setReport).catch(() => {});
  }, [periodHours, slaTarget]);

  const exportUrl = `/api/sla/export.csv?period_hours=${periodHours}&sla_target=${slaTarget}`;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-white">Rapports de Disponibilité & SLA</h1>
          <p className="text-xs text-slate-400">
            Suivi de conformité contractuelle, temps d'indisponibilité et MTTR (style Centreon MBI)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900 p-1">
            {[
              { h: 24, label: '24h' },
              { h: 168, label: '7 jours' },
              { h: 720, label: '30 jours' },
            ].map((p) => (
              <button
                key={p.h}
                onClick={() => setPeriodHours(p.h)}
                className={`rounded-md px-2.5 py-1 font-medium ${
                  periodHours === p.h ? 'bg-sky-600 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          <select
            value={slaTarget}
            onChange={(e) => setSlaTarget(Number(e.target.value))}
            className="rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-slate-200 outline-none"
          >
            <option value={99.0}>Objectif SLA : 99.0%</option>
            <option value={99.5}>Objectif SLA : 99.5%</option>
            <option value={99.9}>Objectif SLA : 99.9%</option>
          </select>

          <a
            href={exportUrl}
            download
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-500"
          >
            <Download className="h-3.5 w-3.5" /> Export CSV
          </a>
        </div>
      </div>

      {report && (
        <>
          {/* Summary KPIs */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-4">
              <div className="text-xs text-slate-400">Disponibilité Globale</div>
              <div
                className={`mt-2 font-mono text-2xl font-bold ${
                  report.summary.global_availability_pct >= slaTarget
                    ? 'text-emerald-400'
                    : 'text-amber-400'
                }`}
              >
                {report.summary.global_availability_pct.toFixed(2)}%
              </div>
              <div className="mt-1 text-[11px] text-slate-500">Objectif : {slaTarget}%</div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-4">
              <div className="text-xs text-slate-400">Conformité Services</div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="font-mono text-2xl font-bold text-white">
                  {report.summary.compliant_services}/{report.summary.total_services}
                </span>
                <ShieldCheck className="h-4 w-4 text-emerald-400" />
              </div>
              <div className="mt-1 text-[11px] text-slate-500">Services ≥ {slaTarget}%</div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-4">
              <div className="text-xs text-slate-400">Incidents sur la période</div>
              <div className="mt-2 font-mono text-2xl font-bold text-white">
                {report.summary.total_incidents}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">HARD state alerts</div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-4">
              <div className="text-xs text-slate-400">MTTR Moyen</div>
              <div className="mt-2 font-mono text-2xl font-bold text-sky-400">
                {report.summary.avg_mttr_minutes} min
              </div>
              <div className="mt-1 text-[11px] text-slate-500">Temps moyen de résolution</div>
            </div>
          </div>

          {/* Service SLA Table */}
          <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/75">
            <div className="border-b border-slate-800 px-4 py-3 text-sm font-semibold text-white">
              Disponibilité détaillée par Service
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-800 bg-slate-950/80 text-[11px] uppercase text-slate-400">
                    <th className="px-4 py-2.5">Hôte / Service</th>
                    <th className="px-3 py-2.5">Sonde</th>
                    <th className="px-3 py-2.5">Statut</th>
                    <th className="px-4 py-2.5 w-56">Disponibilité</th>
                    <th className="px-3 py-2.5">Indispo (min)</th>
                    <th className="px-3 py-2.5">Moy. Métrique</th>
                    <th className="px-3 py-2.5">SLA</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {report.services.map((s) => (
                    <tr
                      key={s.service_id}
                      onClick={() => onSelectService(s.service_id)}
                      className="cursor-pointer hover:bg-slate-800/40"
                    >
                      <td className="px-4 py-2.5">
                        <span className="font-semibold text-white">{s.host_name}</span>
                        <span className="mx-1 text-slate-600">/</span>
                        <span className="text-sky-300">{s.service_name}</span>
                        <div className="text-[11px] text-slate-500">{s.host_group}</div>
                      </td>
                      <td className="px-3 py-2.5">
                        <CheckTypeBadge type={s.check_type} />
                      </td>
                      <td className="px-3 py-2.5">
                        <StatusBadge status={s.current_status} compact />
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="flex items-center justify-between font-mono text-[11px]">
                          <span className={s.sla_compliant ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold'}>
                            {s.availability_pct.toFixed(2)}%
                          </span>
                          <span className="text-slate-500">{s.total_checks} checks</span>
                        </div>
                        <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                          <div
                            className={`h-full ${s.sla_compliant ? 'bg-emerald-500' : 'bg-rose-500'}`}
                            style={{ width: `${Math.min(100, s.availability_pct)}%` }}
                          />
                        </div>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-slate-300">{s.downtime_minutes}m</td>
                      <td className="px-3 py-2.5 font-mono text-slate-300">
                        {s.avg_metric != null ? `${s.avg_metric} ${s.unit}` : '—'}
                      </td>
                      <td className="px-3 py-2.5">
                        {s.sla_compliant ? (
                          <span className="rounded border border-emerald-500/30 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-400">
                            CONFORME
                          </span>
                        ) : (
                          <span className="rounded border border-rose-500/30 bg-rose-500/15 px-2 py-0.5 text-[10px] font-bold text-rose-400">
                            HORS SLA
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
