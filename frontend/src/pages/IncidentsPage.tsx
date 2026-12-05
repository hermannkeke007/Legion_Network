import React, { useEffect, useState } from 'react';
import { CheckCircle2, Clock, MessageSquare, Trash2, Wrench } from 'lucide-react';
import { api } from '../api';
import type { CommentItem, DowntimeItem, Incident } from '../types';
import { AcknowledgeModal } from '../components/Modals';
import { EmptyBanner, formatLocalTime, formatRelativeTime, StatusBadge } from '../components/StatusBadge';

interface IncidentsPageProps {
  onSelectService: (id: number) => void;
  onRefreshGlobal: () => void;
}

export const IncidentsPage: React.FC<IncidentsPageProps> = ({
  onSelectService,
  onRefreshGlobal,
}) => {
  const [tab, setTab] = useState<'incidents' | 'downtimes' | 'comments'>('incidents');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [downtimes, setDowntimes] = useState<DowntimeItem[]>([]);
  const [comments, setComments] = useState<CommentItem[]>([]);
  const [ackTarget, setAckTarget] = useState<Incident | null>(null);

  const load = async () => {
    const [incs, dts, cms] = await Promise.all([
      api.listIncidents(statusFilter),
      api.listDowntimes(),
      api.listComments(),
    ]);
    setIncidents(incs);
    setDowntimes(dts);
    setComments(cms);
  };

  useEffect(() => {
    load();
  }, [statusFilter]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-white">Incidents, Downtimes & Commentaires</h1>
          <p className="text-xs text-slate-400">
            Cycle de vie des alertes, acquittements opérateurs et fenêtres de maintenance
          </p>
        </div>
        <div className="flex items-center gap-1 rounded-xl border border-slate-800 bg-slate-900 p-1 text-xs">
          <button
            onClick={() => setTab('incidents')}
            className={`rounded-lg px-3 py-1.5 font-medium ${
              tab === 'incidents' ? 'bg-sky-600 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            Incidents ({incidents.length})
          </button>
          <button
            onClick={() => setTab('downtimes')}
            className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 font-medium ${
              tab === 'downtimes' ? 'bg-purple-600 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            <Wrench className="h-3.5 w-3.5" /> Downtimes ({downtimes.filter((d) => !d.cancelled).length})
          </button>
          <button
            onClick={() => setTab('comments')}
            className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 font-medium ${
              tab === 'comments' ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            <MessageSquare className="h-3.5 w-3.5" /> Commentaires ({comments.length})
          </button>
        </div>
      </div>

      {tab === 'incidents' && (
        <div className="space-y-3">
          <div className="flex items-center gap-2 text-xs">
            {['ALL', 'OPEN', 'ACKNOWLEDGED', 'RESOLVED'].map((st) => (
              <button
                key={st}
                onClick={() => setStatusFilter(st)}
                className={`rounded-lg px-2.5 py-1 font-medium ${
                  statusFilter === st
                    ? 'bg-slate-700 text-white'
                    : 'border border-slate-800 bg-slate-900 text-slate-400 hover:text-white'
                }`}
              >
                {st === 'ALL' ? 'Tous' : st}
              </button>
            ))}
          </div>

          {incidents.length === 0 ? (
            <EmptyBanner title="Aucun incident" subtitle="Aucun événement trouvé pour ce filtre." />
          ) : (
            <div className="space-y-2.5">
              {incidents.map((inc) => (
                <div
                  key={inc.id}
                  className="rounded-xl border border-slate-800 bg-slate-900/80 p-4 text-xs"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusBadge status={inc.severity} compact />
                        <StatusBadge status={inc.status} compact />
                        <button
                          onClick={() => inc.service_id && onSelectService(inc.service_id)}
                          className="font-semibold text-white hover:text-sky-300"
                        >
                          {inc.summary}
                        </button>
                      </div>
                      <p className="mt-1.5 font-mono text-[11px] text-slate-400">{inc.output}</p>
                      {inc.ack_comment && (
                        <div className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-sky-500/25 bg-sky-500/10 px-2.5 py-1 text-[11px] text-sky-300">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          <span>
                            Acquitté par <strong>{inc.acknowledged_by}</strong> : {inc.ack_comment}
                          </span>
                        </div>
                      )}
                    </div>

                    <div className="flex flex-col items-end gap-2">
                      <div className="text-right font-mono text-[11px] text-slate-400">
                        <div>Début : {formatLocalTime(inc.started_at)}</div>
                        {inc.resolved_at ? (
                          <div className="text-emerald-400">
                            Résolu : {formatLocalTime(inc.resolved_at)}
                          </div>
                        ) : (
                          <div className="text-amber-400">
                            En cours ({formatRelativeTime(inc.started_at)})
                          </div>
                        )}
                      </div>
                      {inc.status === 'OPEN' && (
                        <button
                          onClick={() => setAckTarget(inc)}
                          className="inline-flex items-center gap-1 rounded-lg border border-sky-500/40 bg-sky-500/15 px-2.5 py-1 font-medium text-sky-300 hover:bg-sky-500/25"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" /> Acquitter
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'downtimes' && (
        <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/75">
          {downtimes.length === 0 ? (
            <div className="p-6">
              <EmptyBanner
                icon="clock"
                title="Aucune fenêtre de maintenance"
                subtitle="Planifiez un Downtime depuis un hôte ou le panneau détail d'un service."
              />
            </div>
          ) : (
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 bg-slate-950/70 text-[11px] uppercase text-slate-400">
                  <th className="px-4 py-3">Cible</th>
                  <th className="px-4 py-3">Motif</th>
                  <th className="px-4 py-3">Auteur</th>
                  <th className="px-4 py-3">Fenêtre</th>
                  <th className="px-4 py-3">État</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {downtimes.map((dt) => (
                  <tr key={dt.id}>
                    <td className="px-4 py-3 font-semibold text-white">
                      {dt.host_name}
                      {dt.service_name ? ` / ${dt.service_name}` : ' (Tout l’hôte)'}
                    </td>
                    <td className="px-4 py-3 text-slate-300">{dt.reason}</td>
                    <td className="px-4 py-3 text-slate-400">{dt.author}</td>
                    <td className="px-4 py-3 font-mono text-[11px] text-slate-400">
                      {formatLocalTime(dt.start_time)} → {formatLocalTime(dt.end_time)}
                    </td>
                    <td className="px-4 py-3">
                      {dt.cancelled ? (
                        <span className="rounded bg-slate-800 px-2 py-0.5 text-[10px] text-slate-400">
                          Annulé
                        </span>
                      ) : dt.is_active ? (
                        <span className="rounded bg-purple-500/20 px-2 py-0.5 text-[10px] font-bold text-purple-300">
                          ACTIF
                        </span>
                      ) : (
                        <span className="rounded bg-slate-800 px-2 py-0.5 text-[10px] text-slate-300">
                          Terminé / Planifié
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {!dt.cancelled && (
                        <button
                          onClick={async () => {
                            await api.cancelDowntime(dt.id);
                            await load();
                            onRefreshGlobal();
                          }}
                          className="inline-flex items-center gap-1 rounded border border-rose-500/30 px-2 py-1 text-[11px] text-rose-400 hover:bg-rose-500/15"
                        >
                          <Trash2 className="h-3 w-3" /> Annuler
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {tab === 'comments' && (
        <div className="space-y-2.5">
          {comments.length === 0 ? (
            <EmptyBanner
              icon="clock"
              title="Aucun commentaire"
              subtitle="Les notes et acquittements saisis par les opérateurs apparaissent ici."
            />
          ) : (
            comments.map((c) => (
              <div
                key={c.id}
                className="flex items-start justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/75 p-3.5 text-xs"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-white">{c.author}</span>
                    {c.is_ack ? (
                      <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] text-sky-300">
                        ACK
                      </span>
                    ) : null}
                    <span className="text-slate-400">
                      sur <strong>{c.host_name}</strong>
                      {c.service_name ? ` / ${c.service_name}` : ''}
                    </span>
                  </div>
                  <p className="mt-1 text-slate-300">{c.content}</p>
                </div>
                <span className="flex items-center gap-1 font-mono text-[11px] text-slate-500">
                  <Clock className="h-3 w-3" /> {formatLocalTime(c.created_at)}
                </span>
              </div>
            ))
          )}
        </div>
      )}

      {ackTarget && (
        <AcknowledgeModal
          targetLabel={ackTarget.summary}
          onConfirm={async (author, comment) => {
            await api.acknowledgeIncident(ackTarget.id, author, comment);
            await load();
            onRefreshGlobal();
          }}
          onClose={() => setAckTarget(null)}
        />
      )}
    </div>
  );
};
