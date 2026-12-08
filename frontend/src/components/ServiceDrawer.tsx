import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  MessageSquarePlus,
  Play,
  Save,
  SlidersHorizontal,
  Trash2,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import { api } from '../api';
import type { MetricsResponse, Service } from '../types';
import { MetricChart } from './MetricChart';
import { AcknowledgeModal, DowntimeModal } from './Modals';
import {
  CheckTypeBadge,
  formatLocalTime,
  formatRelativeTime,
  StateFlags,
  StatusBadge,
} from './StatusBadge';

interface ServiceDrawerProps {
  serviceId: number | null;
  onClose: () => void;
  onChanged: () => void;
}

export const ServiceDrawer: React.FC<ServiceDrawerProps> = ({ serviceId, onClose, onChanged }) => {
  const [service, setService] = useState<Service | null>(null);
  const [metrics, setMetrics] = useState<MetricsResponse | null>(null);
  const [hours, setHours] = useState(24);
  const [checking, setChecking] = useState(false);
  const [showAck, setShowAck] = useState(false);
  const [showDowntime, setShowDowntime] = useState(false);
  const [showEditSettings, setShowEditSettings] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [editCheckInterval, setEditCheckInterval] = useState(30);
  const [editRetryInterval, setEditRetryInterval] = useState(10);
  const [editMaxAttempts, setEditMaxAttempts] = useState(3);
  const [editWarn, setEditWarn] = useState('');
  const [editCrit, setEditCrit] = useState('');
  const [editUnit, setEditUnit] = useState('');
  const [settingsMsg, setSettingsMsg] = useState('');
  const [commentText, setCommentText] = useState('');

  const load = async () => {
    if (!serviceId) return;
    try {
      const [svc, met] = await Promise.all([
        api.getService(serviceId),
        api.getServiceMetrics(serviceId, hours),
      ]);
      setService(svc);
      setMetrics(met);
    } catch {
      setService(null);
    }
  };

  useEffect(() => {
    if (serviceId) load();
  }, [serviceId, hours]);

  if (!serviceId || !service) return null;

  const isSim = Boolean(service.is_simulated || service.host_simulated);

  const handleForceCheck = async () => {
    setChecking(true);
    try {
      await api.forceServiceCheck(service.id);
      await load();
      onChanged();
    } finally {
      setChecking(false);
    }
  };

  const handleSimProfile = async (profile: 'healthy' | 'warning' | 'critical') => {
    setChecking(true);
    try {
      await api.setSimProfile(service.id, profile);
      await load();
      onChanged();
    } finally {
      setChecking(false);
    }
  };

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commentText.trim()) return;
    await api.addComment(service.host_id, service.id, 'admin', commentText.trim());
    setCommentText('');
    await load();
    onChanged();
  };

  const openSettingsEditor = () => {
    if (!service) return;
    setEditCheckInterval(service.check_interval || 30);
    setEditRetryInterval(service.retry_interval || 10);
    setEditMaxAttempts(service.max_check_attempts || 3);
    setEditWarn(service.warning_threshold != null ? String(service.warning_threshold) : '');
    setEditCrit(service.critical_threshold != null ? String(service.critical_threshold) : '');
    setEditUnit(service.unit || '');
    setSettingsMsg('');
    setShowEditSettings((v) => !v);
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!service) return;
    setSavingSettings(true);
    setSettingsMsg('');
    try {
      await api.updateService(service.id, {
        check_interval: Math.max(2, Number(editCheckInterval) || 30),
        retry_interval: Math.max(2, Number(editRetryInterval) || 10),
        max_check_attempts: Math.max(1, Math.min(10, Number(editMaxAttempts) || 3)),
        warning_threshold: editWarn.trim() === '' ? null : Number(editWarn),
        critical_threshold: editCrit.trim() === '' ? null : Number(editCrit),
        unit: editUnit.trim(),
      });
      setShowEditSettings(false);
      setSettingsMsg('Délais & seuils enregistrés.');
      await load();
      onChanged();
    } catch (err) {
      setSettingsMsg(err instanceof Error ? err.message : 'Erreur de sauvegarde');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleDelete = async () => {
    if (!confirm(`Supprimer le service "${service.name}" ?`)) return;
    await api.deleteService(service.id);
    onChanged();
    onClose();
  };

  return (
    <div className="fixed inset-y-0 right-0 z-40 flex w-full max-w-2xl flex-col border-l border-slate-800 bg-slate-900 shadow-2xl">
      {/* Header */}
      <div className="flex items-start justify-between gap-3 border-b border-slate-800 px-5 py-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={service.status} />
            <CheckTypeBadge type={service.check_type} />
            <StateFlags
              acknowledged={service.acknowledged}
              inDowntime={service.in_downtime}
              isSimulated={isSim ? 1 : 0}
            />
          </div>
          <h2 className="mt-2 truncate text-base font-bold text-white">
            {service.host_name} <span className="text-slate-500">/</span> {service.name}
          </h2>
          <p className="font-mono text-xs text-slate-400">
            {service.host_address} • {service.host_group} • Tentative {service.current_attempt}/
            {service.max_check_attempts} ({service.state_type})
          </p>
        </div>
        <button
          onClick={onClose}
          className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Quick Action Bar (Centreon-style) */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-800 bg-slate-950/60 px-5 py-2.5 text-xs">
        <button
          onClick={handleForceCheck}
          disabled={checking}
          className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
        >
          <Play className="h-3.5 w-3.5" />
          {checking ? 'Exécution...' : 'Forcer Check'}
        </button>

        {service.status !== 'OK' && !service.acknowledged && (
          <button
            onClick={() => setShowAck(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/15 px-3 py-1.5 font-medium text-sky-300 hover:bg-sky-500/25"
          >
            <CheckCircle2 className="h-3.5 w-3.5" /> Acquitter
          </button>
        )}

        {service.acknowledged ? (
          <button
            onClick={async () => {
              await api.unacknowledgeService(service.id);
              await load();
              onChanged();
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-slate-300 hover:text-white"
          >
            Retirer ACK
          </button>
        ) : null}

        <button
          onClick={() => setShowDowntime(true)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-purple-500/40 bg-purple-500/15 px-3 py-1.5 font-medium text-purple-300 hover:bg-purple-500/25"
        >
          <Wrench className="h-3.5 w-3.5" /> Downtime
        </button>

        <button
          type="button"
          onClick={openSettingsEditor}
          className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 font-medium ${
            showEditSettings
              ? 'border-emerald-500/50 bg-emerald-500/20 text-emerald-300'
              : 'border-slate-700 bg-slate-800 text-slate-200 hover:border-sky-500/40 hover:text-sky-300'
          }`}
        >
          <SlidersHorizontal className="h-3.5 w-3.5" /> Seuils & Délais
        </button>

        {isSim && (
          <div className="ml-auto flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900 px-2 py-1">
            <Zap className="h-3 w-3 text-amber-400" />
            <span className="text-[11px] text-slate-400">Simuler:</span>
            <button
              onClick={() => handleSimProfile('healthy')}
              className="rounded px-1.5 py-0.5 text-[10px] font-bold text-emerald-400 hover:bg-emerald-500/20"
            >
              OK
            </button>
            <button
              onClick={() => handleSimProfile('warning')}
              className="rounded px-1.5 py-0.5 text-[10px] font-bold text-amber-400 hover:bg-amber-500/20"
            >
              WARN
            </button>
            <button
              onClick={() => handleSimProfile('critical')}
              className="rounded px-1.5 py-0.5 text-[10px] font-bold text-rose-400 hover:bg-rose-500/20"
            >
              CRIT
            </button>
          </div>
        )}

        <button
          onClick={handleDelete}
          title="Supprimer le service"
          className="ml-auto rounded-lg border border-rose-500/30 p-1.5 text-rose-400 hover:bg-rose-500/15"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>

      {settingsMsg && (
        <div className="border-b border-emerald-500/30 bg-emerald-500/10 px-5 py-2 text-xs text-emerald-300">
          {settingsMsg}
        </div>
      )}

      {showEditSettings && (
        <form
          onSubmit={handleSaveSettings}
          className="space-y-3 border-b border-slate-800 bg-slate-950/90 px-5 py-3.5 text-xs"
        >
          <div className="font-semibold text-sky-300">Modifier les seuils & délais de la sonde</div>
          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="mb-1 block text-[11px] text-slate-400">Intervalle normal (s)</label>
              <input
                type="number"
                min={2}
                max={3600}
                value={editCheckInterval}
                onChange={(e) => setEditCheckInterval(Number(e.target.value))}
                className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-slate-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-slate-400">Retry si erreur (s)</label>
              <input
                type="number"
                min={2}
                max={600}
                value={editRetryInterval}
                onChange={(e) => setEditRetryInterval(Number(e.target.value))}
                className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-slate-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-slate-400">Tentatives (SOFT→HARD)</label>
              <input
                type="number"
                min={1}
                max={10}
                value={editMaxAttempts}
                onChange={(e) => setEditMaxAttempts(Number(e.target.value))}
                className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-slate-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-amber-400">Seuil Warning</label>
              <input
                type="number"
                step="any"
                value={editWarn}
                onChange={(e) => setEditWarn(e.target.value)}
                placeholder="Vide = aucun"
                className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-slate-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-rose-400">Seuil Critical</label>
              <input
                type="number"
                step="any"
                value={editCrit}
                onChange={(e) => setEditCrit(e.target.value)}
                placeholder="Vide = aucun"
                className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-slate-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-slate-400">Unité</label>
              <input
                value={editUnit}
                onChange={(e) => setEditUnit(e.target.value)}
                placeholder="ms, %, Mbps..."
                className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-slate-100"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowEditSettings(false)}
              className="rounded border border-slate-700 px-3 py-1 text-slate-400 hover:text-white"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={savingSettings}
              className="inline-flex items-center gap-1 rounded bg-emerald-600 px-3 py-1 font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" /> {savingSettings ? 'Enregistrement...' : 'Enregistrer'}
            </button>
          </div>
        </form>
      )}

      {/* Body */}
      <div className="flex-1 space-y-5 overflow-y-auto p-5">
        {/* Plugin Output */}
        <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5">
          <div className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Sortie du plugin (Status Information)
          </div>
          <p className="font-mono text-xs text-slate-100">{service.output}</p>
          <div className="mt-3 grid grid-cols-3 gap-3 border-t border-slate-800/80 pt-3 text-xs">
            <div>
              <div className="text-[11px] text-slate-500">Dernier check</div>
              <div className="font-mono text-slate-300">{formatLocalTime(service.last_check)}</div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500">Durée d'état</div>
              <div className="font-mono text-slate-300">{formatRelativeTime(service.last_state_change)}</div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500">Métrique courante</div>
              <div className="font-mono font-semibold text-sky-300">
                {service.metric_value != null ? `${service.metric_value} ${service.unit}` : '—'}
              </div>
            </div>
          </div>
        </div>

        {/* Historical Metric Graph */}
        <div>
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Graphique des métriques
            </h3>
            <div className="flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-950 p-0.5 text-[11px]">
              {[1, 6, 24, 168].map((h) => (
                <button
                  key={h}
                  onClick={() => setHours(h)}
                  className={`rounded-md px-2 py-1 font-medium transition ${
                    hours === h ? 'bg-sky-600 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {h === 168 ? '7j' : `${h}h`}
                </button>
              ))}
            </div>
          </div>
          <MetricChart data={metrics} height={210} />
        </div>

        {/* Comments & Audit Trail */}
        <div>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
            Commentaires & Acquittements ({service.comments?.length ?? 0})
          </h3>
          <form onSubmit={handleAddComment} className="mb-3 flex gap-2">
            <input
              value={commentText}
              onChange={(e) => setCommentText(e.target.value)}
              placeholder="Ajouter une note d'exploitation..."
              className="flex-1 rounded-lg border border-slate-800 bg-slate-950 px-3 py-1.5 text-xs text-slate-200 outline-none focus:border-sky-500"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
            >
              <MessageSquarePlus className="h-3.5 w-3.5" /> Ajouter
            </button>
          </form>

          <div className="space-y-2">
            {(service.comments || []).length === 0 ? (
              <p className="text-xs text-slate-500">Aucun commentaire enregistré.</p>
            ) : (
              (service.comments || []).map((c) => (
                <div
                  key={c.id}
                  className="rounded-lg border border-slate-800 bg-slate-950/50 px-3 py-2 text-xs"
                >
                  <div className="flex items-center justify-between text-[11px] text-slate-400">
                    <span className="font-semibold text-slate-200">
                      {c.author}
                      {c.is_ack ? (
                        <span className="ml-1.5 rounded bg-sky-500/20 px-1.5 py-0.5 text-[10px] text-sky-300">
                          ACK
                        </span>
                      ) : null}
                    </span>
                    <span className="font-mono">{formatLocalTime(c.created_at)}</span>
                  </div>
                  <p className="mt-1 text-slate-300">{c.content}</p>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {showAck && (
        <AcknowledgeModal
          targetLabel={`${service.host_name} / ${service.name}`}
          onConfirm={async (author, comment) => {
            await api.acknowledgeService(service.id, author, comment);
            await load();
            onChanged();
          }}
          onClose={() => setShowAck(false)}
        />
      )}

      {showDowntime && (
        <DowntimeModal
          targetLabel={`${service.host_name} / ${service.name}`}
          hostId={service.host_id}
          serviceId={service.id}
          onSaved={async () => {
            await load();
            onChanged();
          }}
          onClose={() => setShowDowntime(false)}
        />
      )}
    </div>
  );
};
