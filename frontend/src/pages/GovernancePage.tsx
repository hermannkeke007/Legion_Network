import React, { useEffect, useState } from 'react';
import {
  Activity,
  CalendarClock,
  ClipboardList,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Users,
} from 'lucide-react';
import { api } from '../api';
import type { Host, Service } from '../types';
import { formatLocalTime } from '../components/StatusBadge';

interface GovernancePageProps {
  hosts: Host[];
  services: Service[];
}

const SERIES_COLORS = ['#38bdf8', '#10b981', '#f59e0b', '#f43f5e', '#a855f7', '#ec4899'];
const DAYS_FR = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'];

export const GovernancePage: React.FC<GovernancePageProps> = ({ hosts, services }) => {
  const [section, setSection] = useState<'compare' | 'users' | 'maintenance' | 'audit'>('compare');
  const [feedback, setFeedback] = useState('');

  // 1. Multi-Host Compare state
  const [selectedIds, setSelectedIds] = useState<number[]>(() =>
    services.slice(0, 4).map((s) => s.id)
  );
  const [compareHours, setCompareHours] = useState<number>(24);
  const [compareData, setCompareData] = useState<
    Array<{
      service_id: number;
      label: string;
      unit: string;
      avg: number | null;
      max: number | null;
      min: number | null;
      points: Array<{ checked_at: string; value: number; status: string }>;
    }>
  >([]);

  // 2. RBAC Users state
  const [users, setUsers] = useState<
    Array<{ id: number; username: string; role: 'admin' | 'operator' | 'viewer'; enabled: number; created_at: string }>
  >([]);
  const [newUser, setNewUser] = useState('');
  const [newPass, setNewPass] = useState('');
  const [newRole, setNewRole] = useState<'admin' | 'operator' | 'viewer'>('operator');

  // 3. Recurring Maintenances state
  const [recurring, setRecurring] = useState<
    Array<{
      id: number;
      name: string;
      host_id: number;
      host_name: string;
      service_name: string | null;
      day_of_week: number;
      start_hhmm: string;
      duration_minutes: number;
      reason: string;
      last_applied_date: string;
    }>
  >([]);
  const [recName, setRecName] = useState('Maintenance hebdomadaire');
  const [recHostId, setRecHostId] = useState<number>(hosts[0]?.id || 0);
  const [recDow, setRecDow] = useState<number>(6); // Sunday
  const [recTime, setRecTime] = useState('02:00');
  const [recDur, setRecDur] = useState(60);
  const [recReason, setRecReason] = useState('Mises à jour & sauvegardes planifiées');

  // 4. Audit Logs state
  const [auditLogs, setAuditLogs] = useState<
    Array<{
      id: number;
      username: string;
      role: string;
      action: string;
      target: string;
      ip_address: string;
      status_code: number;
      created_at: string;
    }>
  >([]);
  const [auditSearch, setAuditSearch] = useState('');

  useEffect(() => {
    if (selectedIds.length === 0 && services.length > 0) {
      setSelectedIds(services.slice(0, 4).map((s) => s.id));
    }
  }, [services]);

  useEffect(() => {
    if (!recHostId && hosts.length > 0) setRecHostId(hosts[0].id);
  }, [hosts, recHostId]);

  const loadCompare = async () => {
    if (selectedIds.length === 0) {
      setCompareData([]);
      return;
    }
    const res = await api.compareServices(selectedIds, compareHours).catch(() => ({ hours: compareHours, series: [] }));
    setCompareData(res.series);
  };

  const loadGovernance = async () => {
    const [us, recs, logs] = await Promise.all([
      api.listUsers().catch(() => []),
      api.listRecurringDowntimes().catch(() => []),
      api.listAuditLogs(auditSearch).catch(() => []),
    ]);
    setUsers(us);
    setRecurring(recs);
    setAuditLogs(logs);
  };

  useEffect(() => {
    loadCompare();
  }, [selectedIds, compareHours]);

  useEffect(() => {
    loadGovernance();
  }, [auditSearch]);

  const toggleServiceId = (id: number) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : prev.length < 6 ? [...prev, id] : prev
    );
  };

  // Build SVG polylines for multi-series comparison
  const allValues = compareData.flatMap((s) => s.points.map((p) => p.value));
  const maxVal = Math.max(1, ...(allValues.length ? allValues : [10]));
  const minVal = Math.min(0, ...(allValues.length ? allValues : [0]));
  const span = Math.max(0.1, maxVal - minVal);
  const W = 860;
  const H = 240;
  const PAD = 32;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-white">Gouvernance, Comparateur & Audit</h1>
          <p className="text-xs text-slate-400">
            Graphiques comparatifs multi-hôtes, rôles utilisateurs (RBAC), maintenances récurrentes et journal d'activité
          </p>
        </div>
        <button
          onClick={() => {
            loadCompare();
            loadGovernance();
          }}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
        >
          <RefreshCw className="h-3.5 w-3.5" /> Actualiser
        </button>
      </div>

      {feedback && (
        <div className="flex items-center justify-between rounded-lg border border-sky-500/30 bg-sky-500/10 px-4 py-2 text-xs text-sky-200">
          <span>{feedback}</span>
          <button onClick={() => setFeedback('')} className="ml-3 text-sky-300 hover:text-white">
            ✕
          </button>
        </div>
      )}

      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-2 text-xs">
        {[
          { id: 'compare', label: 'Comparateur Multi-Hôtes', icon: <Activity className="h-3.5 w-3.5" /> },
          { id: 'users', label: `Utilisateurs & RBAC (${users.length})`, icon: <Users className="h-3.5 w-3.5" /> },
          { id: 'maintenance', label: `Maintenances Récurrentes (${recurring.length})`, icon: <CalendarClock className="h-3.5 w-3.5" /> },
          { id: 'audit', label: `Journal d'Audit (${auditLogs.length})`, icon: <ClipboardList className="h-3.5 w-3.5" /> },
        ].map((t) => (
          <button
            key={t.id}
            onClick={() => setSection(t.id as typeof section)}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 font-semibold transition ${
              section === t.id
                ? 'bg-sky-600 text-white'
                : 'border border-slate-800 bg-slate-900 text-slate-300 hover:bg-slate-800'
            }`}
          >
            {t.icon}
            {t.label}
          </button>
        ))}
      </div>

      {/* SECTION 1: MULTI-HOST COMPARISON CHART */}
      {section === 'compare' && (
        <div className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/80 p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="font-semibold text-white">
              Superposition de métriques (sélectionne jusqu'à 6 services)
            </div>
            <div className="flex items-center gap-1.5">
              {[6, 24, 168].map((h) => (
                <button
                  key={h}
                  onClick={() => setCompareHours(h)}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-semibold ${
                    compareHours === h
                      ? 'bg-sky-600 text-white'
                      : 'border border-slate-700 bg-slate-950 text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  {h === 168 ? '7 jours' : `${h}h`}
                </button>
              ))}
            </div>
          </div>

          {/* Service picker chips */}
          <div className="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950/70 p-2">
            {services.map((s) => {
              const idx = selectedIds.indexOf(s.id);
              const active = idx >= 0;
              return (
                <button
                  key={s.id}
                  onClick={() => toggleServiceId(s.id)}
                  className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] transition ${
                    active
                      ? 'border-sky-500/60 bg-slate-800 text-white'
                      : 'border-slate-800 bg-slate-900/60 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {active && (
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: SERIES_COLORS[idx % SERIES_COLORS.length] }}
                    />
                  )}
                  <span>
                    {s.host_name} / {s.name}
                  </span>
                </button>
              );
            })}
          </div>

          {/* SVG Multi-line Chart */}
          <div className="rounded-lg border border-slate-800 bg-slate-950 p-3">
            {compareData.every((s) => s.points.length === 0) ? (
              <div className="py-12 text-center text-slate-500">
                Aucune donnée numérique sur cette période pour les services sélectionnés.
              </div>
            ) : (
              <svg viewBox={`0 0 ${W} ${H}`} className="h-60 w-full">
                {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
                  const y = PAD + frac * (H - PAD * 2);
                  const val = (maxVal - frac * span).toFixed(1);
                  return (
                    <g key={frac}>
                      <line x1={PAD} y1={y} x2={W - 12} y2={y} stroke="#1e293b" strokeDasharray="3 3" />
                      <text x={4} y={y + 3} fill="#64748b" fontSize="9">
                        {val}
                      </text>
                    </g>
                  );
                })}
                {compareData.map((s, sIdx) => {
                  if (s.points.length < 2) return null;
                  const color = SERIES_COLORS[sIdx % SERIES_COLORS.length];
                  const pts = s.points
                    .map((p, i) => {
                      const x = PAD + (i / Math.max(1, s.points.length - 1)) * (W - PAD - 12);
                      const y = H - PAD - ((p.value - minVal) / span) * (H - PAD * 2);
                      return `${x.toFixed(1)},${y.toFixed(1)}`;
                    })
                    .join(' ');
                  return (
                    <polyline
                      key={s.service_id}
                      fill="none"
                      stroke={color}
                      strokeWidth={2}
                      strokeLinejoin="round"
                      points={pts}
                    />
                  );
                })}
              </svg>
            )}
          </div>

          {/* Legend & stats */}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {compareData.map((s, idx) => (
              <div
                key={s.service_id}
                className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2"
              >
                <div className="flex items-center gap-2 truncate">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: SERIES_COLORS[idx % SERIES_COLORS.length] }}
                  />
                  <span className="truncate font-semibold text-slate-200">{s.label}</span>
                </div>
                <span className="ml-2 shrink-0 font-mono text-[11px] text-slate-400">
                  moy {s.avg ?? '-'} / max {s.max ?? '-'} {s.unit}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* SECTION 2: MULTI-USER RBAC */}
      {section === 'users' && (
        <div className="space-y-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await api.createUser({ username: newUser, password: newPass, role: newRole });
                setNewUser('');
                setNewPass('');
                setFeedback(`Compte "${newUser}" (${newRole}) créé.`);
                await loadGovernance();
              } catch (err) {
                setFeedback(`Erreur : ${err instanceof Error ? err.message : String(err)}`);
              }
            }}
            className="grid grid-cols-1 gap-3 rounded-xl border border-slate-800 bg-slate-900/80 p-4 text-xs md:grid-cols-4"
          >
            <div>
              <label className="mb-1 block text-slate-400">Identifiant *</label>
              <input
                required
                value={newUser}
                onChange={(e) => setNewUser(e.target.value)}
                placeholder="ex: noc-operator"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-slate-400">Mot de passe *</label>
              <input
                required
                type="password"
                minLength={4}
                value={newPass}
                onChange={(e) => setNewPass(e.target.value)}
                placeholder="••••••••"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-slate-400">Rôle RBAC</label>
              <select
                value={newRole}
                onChange={(e) => setNewRole(e.target.value as typeof newRole)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
              >
                <option value="admin">Admin (accès complet)</option>
                <option value="operator">Opérateur (acquitter + checks + downtimes)</option>
                <option value="viewer">Lecture seule (NOC / Wallboard)</option>
              </select>
            </div>
            <div className="flex items-end">
              <button
                type="submit"
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-sky-600 px-3 py-2 font-semibold text-white hover:bg-sky-500"
              >
                <Plus className="h-4 w-4" /> Ajouter le compte
              </button>
            </div>
          </form>

          <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/75 text-xs">
            <div className="flex items-center gap-2 border-b border-slate-800 px-4 py-3 font-semibold text-white">
              <ShieldCheck className="h-4 w-4 text-emerald-400" /> Comptes configurés ({users.length})
            </div>
            <table className="w-full text-left">
              <thead>
                <tr className="border-b border-slate-800 bg-slate-950/60 text-[11px] uppercase text-slate-400">
                  <th className="px-4 py-2.5">Utilisateur</th>
                  <th className="px-3 py-2.5">Rôle</th>
                  <th className="px-3 py-2.5">Créé le</th>
                  <th className="px-4 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {users.map((u) => (
                  <tr key={u.id}>
                    <td className="px-4 py-2.5 font-semibold text-white">{u.username}</td>
                    <td className="px-3 py-2.5">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                          u.role === 'admin'
                            ? 'bg-rose-500/20 text-rose-300'
                            : u.role === 'operator'
                              ? 'bg-amber-500/20 text-amber-300'
                              : 'bg-sky-500/20 text-sky-300'
                        }`}
                      >
                        {u.role}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-slate-400">{formatLocalTime(u.created_at)}</td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        onClick={async () => {
                          await api.deleteUser(u.id);
                          await loadGovernance();
                        }}
                        className="rounded border border-slate-800 p-1.5 text-rose-400 hover:bg-rose-500/15"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
                {users.length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-4 py-6 text-center text-slate-500">
                      Aucun utilisateur RBAC créé pour l'instant.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SECTION 3: RECURRING MAINTENANCE WINDOWS */}
      {section === 'maintenance' && (
        <div className="space-y-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!recHostId) return;
              await api.createRecurringDowntime({
                name: recName,
                host_id: recHostId,
                day_of_week: recDow,
                start_hhmm: recTime,
                duration_minutes: recDur,
                reason: recReason,
              });
              setFeedback(`Plage récurrente "${recName}" planifiée.`);
              await loadGovernance();
            }}
            className="grid grid-cols-1 gap-3 rounded-xl border border-slate-800 bg-slate-900/80 p-4 text-xs md:grid-cols-6"
          >
            <div className="md:col-span-2">
              <label className="mb-1 block text-slate-400">Nom de la plage *</label>
              <input
                required
                value={recName}
                onChange={(e) => setRecName(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-slate-400">Équipement *</label>
              <select
                value={recHostId}
                onChange={(e) => setRecHostId(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
              >
                {hosts.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-slate-400">Jour</label>
              <select
                value={recDow}
                onChange={(e) => setRecDow(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
              >
                <option value={-1}>Tous les jours</option>
                {DAYS_FR.map((d, idx) => (
                  <option key={d} value={idx}>
                    {d}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-slate-400">Heure & Durée (min)</label>
              <div className="flex gap-1.5">
                <input
                  type="time"
                  value={recTime}
                  onChange={(e) => setRecTime(e.target.value)}
                  className="w-24 rounded-lg border border-slate-700 bg-slate-950 px-2 py-2 text-slate-100"
                />
                <input
                  type="number"
                  min={5}
                  max={1440}
                  value={recDur}
                  onChange={(e) => setRecDur(Number(e.target.value) || 60)}
                  className="w-20 rounded-lg border border-slate-700 bg-slate-950 px-2 py-2 font-mono text-slate-100"
                />
              </div>
            </div>
            <div className="flex items-end">
              <button
                type="submit"
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 font-semibold text-white hover:bg-emerald-500"
              >
                <Plus className="h-4 w-4" /> Planifier
              </button>
            </div>
            <div className="md:col-span-6">
              <input
                value={recReason}
                onChange={(e) => setRecReason(e.target.value)}
                placeholder="Motif de la maintenance"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-slate-200"
              />
            </div>
          </form>

          <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/75 text-xs">
            <table className="w-full text-left">
              <thead>
                <tr className="border-b border-slate-800 bg-slate-950/60 text-[11px] uppercase text-slate-400">
                  <th className="px-4 py-2.5">Plage</th>
                  <th className="px-3 py-2.5">Hôte</th>
                  <th className="px-3 py-2.5">Planification</th>
                  <th className="px-3 py-2.5">Dernière exécution</th>
                  <th className="px-4 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {recurring.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-2.5 font-semibold text-white">{r.name}</td>
                    <td className="px-3 py-2.5 text-sky-300">{r.host_name}</td>
                    <td className="px-3 py-2.5 font-mono text-slate-200">
                      {r.day_of_week === -1 ? 'Tous les jours' : DAYS_FR[r.day_of_week]} à {r.start_hhmm} ({r.duration_minutes} min)
                    </td>
                    <td className="px-3 py-2.5 text-slate-400">{r.last_applied_date || 'Jamais'}</td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        onClick={async () => {
                          await api.deleteRecurringDowntime(r.id);
                          await loadGovernance();
                        }}
                        className="rounded border border-slate-800 p-1.5 text-rose-400 hover:bg-rose-500/15"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
                {recurring.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-4 py-6 text-center text-slate-500">
                      Aucune plage de maintenance récurrente configurée.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SECTION 4: AUDIT LOG */}
      {section === 'audit' && (
        <div className="space-y-3">
          <div className="relative max-w-md">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-500" />
            <input
              value={auditSearch}
              onChange={(e) => setAuditSearch(e.target.value)}
              placeholder="Filtrer par utilisateur, méthode ou endpoint..."
              className="w-full rounded-lg border border-slate-700 bg-slate-950 py-2 pl-8 pr-3 text-xs text-slate-100 outline-none focus:border-sky-500"
            />
          </div>
          <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/75 text-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left">
                <thead>
                  <tr className="border-b border-slate-800 bg-slate-950/60 text-[11px] uppercase text-slate-400">
                    <th className="px-4 py-2.5">Date</th>
                    <th className="px-3 py-2.5">Utilisateur</th>
                    <th className="px-3 py-2.5">Action</th>
                    <th className="px-3 py-2.5">Cible</th>
                    <th className="px-3 py-2.5">IP</th>
                    <th className="px-3 py-2.5">Statut</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {auditLogs.map((l) => (
                    <tr key={l.id}>
                      <td className="px-4 py-2 text-slate-400">{formatLocalTime(l.created_at)}</td>
                      <td className="px-3 py-2 font-semibold text-white">
                        {l.username} <span className="text-[10px] text-slate-500">({l.role})</span>
                      </td>
                      <td className="px-3 py-2 font-mono text-sky-300">{l.action}</td>
                      <td className="px-3 py-2 font-mono text-slate-300">{l.target}</td>
                      <td className="px-3 py-2 font-mono text-slate-400">{l.ip_address || '-'}</td>
                      <td className="px-3 py-2 font-mono">
                        <span
                          className={
                            l.status_code < 300
                              ? 'text-emerald-400'
                              : l.status_code < 400
                                ? 'text-amber-300'
                                : 'text-rose-400'
                          }
                        >
                          {l.status_code}
                        </span>
                      </td>
                    </tr>
                  ))}
                  {auditLogs.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-4 py-6 text-center text-slate-500">
                        Aucune entrée dans le journal d'audit.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
