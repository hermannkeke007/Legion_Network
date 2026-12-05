import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  MessageSquarePlus,
  Play,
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
