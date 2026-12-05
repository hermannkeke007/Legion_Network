import React, { useState } from 'react';
import { Play, Plus, Server, Terminal, Trash2, Wrench } from 'lucide-react';
import { api } from '../api';
import type { Host } from '../types';
import { DowntimeModal } from '../components/Modals';
import { formatRelativeTime, StateFlags, StatusBadge } from '../components/StatusBadge';

interface HostsPageProps {
  hosts: Host[];
  globalSearch: string;
  onOpenAddHost: () => void;
  onOpenAddServiceForHost: (hostId: number) => void;
  onOpenSsh: (address: string) => void;
  onRefresh: () => void;
}

export const HostsPage: React.FC<HostsPageProps> = ({
  hosts,
  globalSearch,
  onOpenAddHost,
  onOpenAddServiceForHost,
  onOpenSsh,
  onRefresh,
}) => {
  const [checkingHostId, setCheckingHostId] = useState<number | null>(null);
  const [downtimeHost, setDowntimeHost] = useState<Host | null>(null);

  const filtered = hosts.filter((h) => {
    if (!globalSearch.trim()) return true;
    const q = globalSearch.toLowerCase();
    return `${h.name} ${h.alias} ${h.address} ${h.host_group} ${h.os_type}`.toLowerCase().includes(q);
  });

  const handleForceHostCheck = async (id: number) => {
    setCheckingHostId(id);
    try {
      await api.forceHostCheck(id);
      onRefresh();
    } finally {
      setCheckingHostId(null);
    }
  };

  const handleDelete = async (h: Host) => {
    if (!confirm(`Supprimer l'hôte "${h.name}" et tous ses services associés ?`)) return;
    await api.deleteHost(h.id);
    onRefresh();
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-white">Hôtes & Équipements</h1>
          <p className="text-xs text-slate-400">
            Gérez vos serveurs, routeurs, switchs, firewalls et services supervisés
          </p>
        </div>
        <button
          onClick={onOpenAddHost}
          className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-sky-500"
        >
          <Plus className="h-4 w-4" /> Ajouter un Hôte
        </button>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {filtered.map((h) => (
          <div
            key={h.id}
            className="flex flex-col justify-between rounded-xl border border-slate-800 bg-slate-900/80 p-4 transition hover:border-slate-700"
          >
            <div>
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-800 bg-slate-950 text-sky-400">
                    <Server className="h-4 w-4" />
                  </div>
                  <div>
                    <div className="flex items-center gap-1.5">
                      <h3 className="text-sm font-bold text-white">{h.name}</h3>
                      <StateFlags
                        acknowledged={h.acknowledged}
                        inDowntime={h.in_downtime}
                        isSimulated={h.is_simulated}
                      />
                    </div>
                    <div className="font-mono text-xs text-slate-400">{h.address}</div>
                  </div>
                </div>
                <StatusBadge status={h.status} compact />
              </div>

              <p className="mt-2.5 text-xs text-slate-300">{h.alias}</p>
              <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                <span className="rounded bg-slate-800 px-2 py-0.5">{h.host_group}</span>
                <span className="rounded bg-slate-800 px-2 py-0.5">{h.os_type}</span>
                <span className="rounded bg-slate-800 px-2 py-0.5 font-mono">
                  SNMP v{h.snmp_version} :{h.snmp_port}
                </span>
              </div>

              <div className="mt-3 rounded-lg border border-slate-800/80 bg-slate-950/60 px-3 py-2 text-[11px]">
                <div className="flex items-center justify-between text-slate-400">
                  <span>Services ({h.service_count ?? 0})</span>
                  <div className="flex items-center gap-1.5 font-mono font-semibold">
                    <span className="text-emerald-400">{h.ok_count ?? 0} OK</span>
                    {(h.warn_count ?? 0) > 0 && (
                      <span className="text-amber-400">{h.warn_count} W</span>
                    )}
                    {(h.crit_count ?? 0) > 0 && (
                      <span className="text-rose-400">{h.crit_count} C</span>
                    )}
                  </div>
                </div>
                <p className="mt-1 truncate font-mono text-slate-500">{h.output}</p>
              </div>
            </div>

            <div className="mt-3.5 flex items-center justify-between border-t border-slate-800/80 pt-3 text-xs">
              <span className="font-mono text-[11px] text-slate-500">
                Check il y a {formatRelativeTime(h.last_check)}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => onOpenSsh(h.address)}
                  title="Ouvrir une console SSH vers cet équipement"
                  className="inline-flex items-center gap-1 rounded-md border border-emerald-500/35 bg-emerald-500/10 px-2 py-1 text-[11px] font-semibold text-emerald-400 hover:bg-emerald-500/20"
                >
                  <Terminal className="h-3 w-3" /> SSH
                </button>
                <button
                  onClick={() => onOpenAddServiceForHost(h.id)}
                  className="rounded-md border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-sky-300 hover:border-sky-500/50"
                >
                  + Service
                </button>
                <button
                  onClick={() => handleForceHostCheck(h.id)}
                  disabled={checkingHostId === h.id}
                  title="Forcer tous les checks de cet hôte"
                  className="rounded-md border border-slate-700 bg-slate-800 p-1.5 text-slate-300 hover:text-white disabled:opacity-50"
                >
                  <Play className={`h-3 w-3 ${checkingHostId === h.id ? 'animate-spin' : ''}`} />
                </button>
                <button
                  onClick={() => setDowntimeHost(h)}
                  title="Planifier un Downtime sur l'hôte"
                  className="rounded-md border border-slate-700 bg-slate-800 p-1.5 text-purple-300 hover:border-purple-500/50"
                >
                  <Wrench className="h-3 w-3" />
                </button>
                <button
                  onClick={() => handleDelete(h)}
                  title="Supprimer l'hôte"
                  className="rounded-md border border-slate-800 p-1.5 text-rose-400 hover:bg-rose-500/15"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>

      {downtimeHost && (
        <DowntimeModal
          targetLabel={`Hôte ${downtimeHost.name}`}
          hostId={downtimeHost.id}
          serviceId={null}
          onSaved={onRefresh}
          onClose={() => setDowntimeHost(null)}
        />
      )}
    </div>
  );
};
