import React, { useEffect, useState } from 'react';
import { CalendarClock, Download, FileText, Mail, Save, ShieldCheck } from 'lucide-react';
import { api } from '../api';
import type { NotificationChannel, SlaReport } from '../types';
import { CheckTypeBadge, StatusBadge } from '../components/StatusBadge';

export const SlaPage: React.FC<{ onSelectService: (id: number) => void }> = ({
  onSelectService,
}) => {
  const [periodHours, setPeriodHours] = useState(24);
  const [slaTarget, setSlaTarget] = useState(99.5);
  const [report, setReport] = useState<SlaReport | null>(null);
  const [exporting, setExporting] = useState<'csv' | 'pdf' | 'email' | null>(null);
  const [exportMsg, setExportMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [showSchedule, setShowSchedule] = useState(false);
  const [emailChannels, setEmailChannels] = useState<NotificationChannel[]>([]);
  const [schedEnabled, setSchedEnabled] = useState(false);
  const [schedFreq, setSchedFreq] = useState<'daily' | 'weekly'>('weekly');
  const [schedDay, setSchedDay] = useState(0);
  const [schedHour, setSchedHour] = useState(8);
  const [schedChannelId, setSchedChannelId] = useState<number>(0);
  const [schedStatus, setSchedStatus] = useState('');

  useEffect(() => {
    api.getSla(periodHours, slaTarget).then(setReport).catch(() => {});
  }, [periodHours, slaTarget]);

  useEffect(() => {
    api.listChannels().then((chs) => setEmailChannels(chs.filter((c) => c.channel_type === 'email'))).catch(() => {});
    api.getSlaSchedule().then((s) => {
      setSchedEnabled(Boolean(s.enabled));
      setSchedFreq(s.frequency || 'weekly');
      setSchedDay(Number(s.day_of_week ?? 0));
      setSchedHour(Number(s.hour ?? 8));
      setSchedChannelId(Number(s.channel_id || 0));
      setSchedStatus(s.last_status ? `${s.last_status} (${s.last_run_at || ''})` : '');
    }).catch(() => {});
  }, []);

  const handleSendPdfEmail = async () => {
    setExporting('email');
    setExportMsg(null);
    try {
      const res = await api.sendSlaEmail({
        period_hours: periodHours,
        sla_target: slaTarget,
        channel_id: schedChannelId || null,
      });
      setExportMsg({
        ok: true,
        text: `Rapport PDF envoyé par e-mail à ${res.to_email || res.channel_name} (${res.filename}).`,
      });
    } catch (err) {
      setExportMsg({
        ok: false,
        text: err instanceof Error ? err.message : "Échec de l'envoi par e-mail",
      });
    } finally {
      setExporting(null);
    }
  };

  const handleSaveSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.updateSlaSchedule({
        enabled: schedEnabled,
        frequency: schedFreq,
        day_of_week: schedDay,
        hour: schedHour,
        minute: 0,
        period_hours: periodHours,
        sla_target: slaTarget,
        channel_id: schedChannelId || null,
      });
      setExportMsg({
        ok: true,
        text: schedEnabled
          ? `Envoi automatique PDF activé (${schedFreq === 'daily' ? 'tous les jours' : 'chaque semaine'} à ${String(schedHour).padStart(2, '0')}h00).`
          : 'Envoi automatique PDF désactivé.',
      });
      setShowSchedule(false);
    } catch (err) {
      setExportMsg({ ok: false, text: err instanceof Error ? err.message : 'Erreur planification' });
    }
  };

  const exportUrl = `/api/sla/export.csv?period_hours=${periodHours}&sla_target=${slaTarget}`;
  const exportPdfUrl = `/api/sla/export.pdf?period_hours=${periodHours}&sla_target=${slaTarget}`;

  const handleExportCsv = async () => {
    setExporting('csv');
    setExportMsg(null);
    const filename = `legion_network-sla-${periodHours}h.csv`;
    const token = localStorage.getItem('legion_auth_token') || '';
    try {
      const resp = await fetch(exportUrl, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!resp.ok) throw new Error(`Erreur HTTP ${resp.status}`);
      const csvText = await resp.text();

      const bridge = (
        window as unknown as {
          pywebview?: {
            api?: {
              save_text_file?: (
                name: string,
                content: string
              ) => Promise<{ saved?: boolean; cancelled?: boolean; path?: string; error?: string }>;
            };
          };
        }
      ).pywebview;

      if (bridge?.api?.save_text_file) {
        const res = await bridge.api.save_text_file(filename, csvText);
        if (res?.saved) {
          setExportMsg({ ok: true, text: `CSV enregistré : ${res.path}` });
        } else if (res?.error) {
          setExportMsg({ ok: false, text: `Erreur d'enregistrement : ${res.error}` });
        }
      } else {
        const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        setExportMsg({ ok: true, text: `CSV téléchargé (${filename})` });
      }
    } catch (err) {
      setExportMsg({
        ok: false,
        text: err instanceof Error ? err.message : "Échec de l'export CSV",
      });
    } finally {
      setExporting(null);
    }
  };

  const handleExportPdf = async () => {
    setExporting('pdf');
    setExportMsg(null);
    const filename = `legion_network-sla-${periodHours}h.pdf`;
    const token = localStorage.getItem('legion_auth_token') || '';
    try {
      const resp = await fetch(exportPdfUrl, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!resp.ok) throw new Error(`Erreur HTTP ${resp.status}`);
      const buf = await resp.arrayBuffer();

      const bridge = (
        window as unknown as {
          pywebview?: {
            api?: {
              save_binary_file?: (
                name: string,
                base64Data: string
              ) => Promise<{ saved?: boolean; cancelled?: boolean; path?: string; error?: string }>;
            };
          };
        }
      ).pywebview;

      if (bridge?.api?.save_binary_file) {
        const bytes = new Uint8Array(buf);
        let bin = '';
        for (let i = 0; i < bytes.length; i += 0x8000) {
          bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        }
        const b64 = btoa(bin);
        const res = await bridge.api.save_binary_file(filename, b64);
        if (res?.saved) {
          setExportMsg({ ok: true, text: `PDF enregistré : ${res.path}` });
        } else if (res?.error) {
          setExportMsg({ ok: false, text: `Erreur d'enregistrement : ${res.error}` });
        }
      } else {
        const blob = new Blob([buf], { type: 'application/pdf' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        setExportMsg({ ok: true, text: `PDF téléchargé (${filename})` });
      }
    } catch (err) {
      setExportMsg({
        ok: false,
        text: err instanceof Error ? err.message : "Échec de l'export PDF",
      });
    } finally {
      setExporting(null);
    }
  };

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

          <button
            type="button"
            disabled={exporting !== null}
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" /> {exporting === 'csv' ? 'Export...' : 'Export CSV'}
          </button>

          <button
            type="button"
            disabled={exporting !== null}
            onClick={handleExportPdf}
            className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
          >
            <FileText className="h-3.5 w-3.5" /> {exporting === 'pdf' ? 'Export...' : 'Export PDF'}
          </button>

          <button
            type="button"
            disabled={exporting !== null}
            onClick={handleSendPdfEmail}
            title="Envoyer immédiatement ce rapport SLA en pièce jointe PDF par e-mail"
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
          >
            <Mail className="h-3.5 w-3.5" /> {exporting === 'email' ? 'Envoi...' : 'Envoyer PDF'}
          </button>

          <button
            type="button"
            onClick={() => setShowSchedule((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 font-medium ${
              schedEnabled
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
            }`}
          >
            <CalendarClock className="h-3.5 w-3.5" />
            {schedEnabled ? 'Auto ON' : 'Planifier'}
          </button>
        </div>
      </div>

      {showSchedule && (
        <form
          onSubmit={handleSaveSchedule}
          className="flex flex-wrap items-end gap-3 rounded-xl border border-sky-500/35 bg-slate-900/90 p-4 text-xs"
        >
          <label className="flex items-center gap-2 font-semibold text-slate-200">
            <input
              type="checkbox"
              checked={schedEnabled}
              onChange={(e) => setSchedEnabled(e.target.checked)}
            />
            Activer l'envoi automatique PDF par e-mail
          </label>
          <select
            value={schedFreq}
            onChange={(e) => setSchedFreq(e.target.value as 'daily' | 'weekly')}
            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-200"
          >
            <option value="weekly">Hebdomadaire</option>
            <option value="daily">Quotidien</option>
          </select>
          {schedFreq === 'weekly' && (
            <select
              value={schedDay}
              onChange={(e) => setSchedDay(Number(e.target.value))}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-200"
            >
              {['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'].map((d, i) => (
                <option key={d} value={i}>{d}</option>
              ))}
            </select>
          )}
          <div className="flex items-center gap-1">
            <span className="text-slate-400">à</span>
            <input
              type="number"
              min={0}
              max={23}
              value={schedHour}
              onChange={(e) => setSchedHour(Number(e.target.value))}
              className="w-16 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 font-mono text-slate-100"
            />
            <span className="text-slate-400">h00</span>
          </div>
          {emailChannels.length > 0 && (
            <select
              value={schedChannelId}
              onChange={(e) => setSchedChannelId(Number(e.target.value))}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-200"
            >
              <option value={0}>Canal E-mail actif par défaut</option>
              {emailChannels.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          )}
          <button
            type="submit"
            className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-500"
          >
            <Save className="h-3.5 w-3.5" /> Enregistrer
          </button>
          {schedStatus && <span className="text-[11px] text-slate-400">Dernier envoi : {schedStatus}</span>}
        </form>
      )}

      {exportMsg && (
        <div
          className={`rounded-lg border px-3.5 py-2 text-xs ${
            exportMsg.ok
              ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
              : 'border-rose-500/35 bg-rose-500/10 text-rose-300'
          }`}
        >
          {exportMsg.text}
        </div>
      )}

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
