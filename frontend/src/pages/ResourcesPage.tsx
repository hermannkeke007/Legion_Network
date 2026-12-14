import React, { useEffect, useState } from 'react';
import { CheckCircle2, Filter, Play, Plus, Trash2, X } from 'lucide-react';
import { api } from '../api';
import type { Host, Service } from '../types';
import {
  CheckTypeBadge,
  formatRelativeTime,
  StateFlags,
  StatusBadge,
} from '../components/StatusBadge';

interface ResourcesPageProps {
  services: Service[];
  hosts: Host[];
  initialFilterStatus?: string;
  globalSearch: string;
  onSelectService: (id: number) => void;
  onOpenAddService: () => void;
  onRefresh: () => void;
}

export const ResourcesPage: React.FC<ResourcesPageProps> = ({
  services,
  hosts,
  initialFilterStatus,
  globalSearch,
  onSelectService,
  onOpenAddService,
  onRefresh,
}) => {
  const [statusFilter, setStatusFilter] = useState<string>(initialFilterStatus || 'ALL');
  const [typeFilter, setTypeFilter] = useState<string>('ALL');
  const [groupFilter, setGroupFilter] = useState<string>('ALL');
  const [checkingId, setCheckingId] = useState<number | null>(null);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [bulkBusy, setBulkBusy] = useState<string | null>(null);

  useEffect(() => {
    if (initialFilterStatus) setStatusFilter(initialFilterStatus);
  }, [initialFilterStatus]);

  const groups = Array.from(new Set(hosts.map((h) => h.host_group))).sort();

  const filtered = services.filter((s) => {
    if (statusFilter === 'UNHANDLED') {
      if (!['CRITICAL', 'WARNING', 'UNKNOWN'].includes(s.status) || s.acknowledged || s.in_downtime) {
        return false;
      }
    } else if (statusFilter !== 'ALL' && s.status !== statusFilter) {
      return false;
    }

    if (typeFilter !== 'ALL' && s.check_type !== typeFilter) return false;
    if (groupFilter !== 'ALL' && s.host_group !== groupFilter) return false;

    if (globalSearch.trim()) {
      const q = globalSearch.toLowerCase();
      const hay = `${s.host_name} ${s.host_address} ${s.name} ${s.output} ${s.host_group || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const handleForceCheck = async (e: React.MouseEvent, id: number) => {
    e.stopPropagation();
    setCheckingId(id);
    try {
      await api.forceServiceCheck(id);
      onRefresh();
    } finally {
      setCheckingId(null);
    }
  };

  const visibleIds = filtered.map((s) => s.id);
  const allVisibleSelected =
    visibleIds.length > 0 && visibleIds.every((id) => selectedIds.includes(id));

  const toggleAllVisible = () => {
    if (allVisibleSelected) {
      setSelectedIds((prev) => prev.filter((id) => !visibleIds.includes(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
    }
  };

  const toggleOne = (e: React.MouseEvent, id: number) => {
    e.stopPropagation();
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleBulkCheck = async () => {
    if (selectedIds.length === 0) return;
    setBulkBusy('check');
    try {
      await Promise.all(selectedIds.map((id) => api.forceServiceCheck(id).catch(() => {})));
      onRefresh();
    } finally {
      setBulkBusy(null);
    }
  };

  const handleBulkAck = async () => {
    if (selectedIds.length === 0) return;
    setBulkBusy('ack');
    try {
      await Promise.all(
        selectedIds.map((id) =>
          api.acknowledgeService(id, 'admin', 'Acquittement groupé').catch(() => {})
        )
      );
      setSelectedIds([]);
      onRefresh();
    } finally {
      setBulkBusy(null);
    }
  };

  const handleBulkDelete = async () => {
    if (selectedIds.length === 0) return;
    if (!confirm(`Supprimer définitivement ${selectedIds.length} service(s) sélectionné(s) ?`)) return;
    setBulkBusy('delete');
    try {
      await Promise.all(selectedIds.map((id) => api.deleteService(id).catch(() => {})));
      setSelectedIds([]);
      onRefresh();
    } finally {
      setBulkBusy(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Centreon Resource Status Filter Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/80 p-3.5">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Filter className="h-4 w-4 text-slate-400" />
          {[
            { id: 'ALL', label: `Tous (${services.length})` },
            { id: 'UNHANDLED', label: 'Non traités' },
            { id: 'CRITICAL', label: 'CRITICAL' },
            { id: 'WARNING', label: 'WARNING' },
            { id: 'OK', label: 'OK' },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setStatusFilter(tab.id)}
              className={`rounded-lg px-2.5 py-1.5 font-medium transition ${
                statusFilter === tab.id
                  ? 'bg-sky-600 text-white shadow-sm'
                  : 'border border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700 hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}

          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-slate-200 outline-none focus:border-sky-500"
          >
            <option value="ALL">Toutes sondes</option>
            <option value="ping">PING</option>
            <option value="tcp">TCP</option>
            <option value="http">HTTP/HTTPS</option>
            <option value="snmp">SNMP</option>
            <option value="ssl">SSL/TLS</option>
            <option value="dns">DNS</option>
          </select>

          <select
            value={groupFilter}
            onChange={(e) => setGroupFilter(e.target.value)}
            className="rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-slate-200 outline-none focus:border-sky-500"
          >
            <option value="ALL">Tous groupes</option>
            {groups.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </select>
        </div>

        <button
          onClick={onOpenAddService}
          className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-500"
        >
          <Plus className="h-3.5 w-3.5" /> Nouveau Service
        </button>
      </div>

      {/* Bulk Action Bar (appears when 1+ services are checked) */}
      {selectedIds.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-500/40 bg-sky-500/10 px-4 py-2.5 text-xs">
          <div className="flex items-center gap-2 font-semibold text-sky-200">
            <span>{selectedIds.length} service(s) sélectionné(s)</span>
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900/70 px-2 py-0.5 text-[11px] font-normal text-slate-300 hover:text-white"
            >
              <X className="h-3 w-3" /> Effacer
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={bulkBusy !== null}
              onClick={handleBulkCheck}
              className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-slate-900 px-3 py-1.5 font-semibold text-sky-300 hover:bg-sky-500/20 disabled:opacity-50"
            >
              <Play className={`h-3.5 w-3.5 ${bulkBusy === 'check' ? 'animate-spin' : ''}`} />
              {bulkBusy === 'check' ? 'Contrôle...' : 'Forcer Check'}
            </button>
            <button
              type="button"
              disabled={bulkBusy !== null}
              onClick={handleBulkAck}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-slate-900 px-3 py-1.5 font-semibold text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              {bulkBusy === 'ack' ? 'Acquittement...' : 'Acquitter (ACK)'}
            </button>
            <button
              type="button"
              disabled={bulkBusy !== null}
              onClick={handleBulkDelete}
              className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              {bulkBusy === 'delete' ? 'Suppression...' : `Supprimer (${selectedIds.length})`}
            </button>
          </div>
        </div>
      )}

      {/* Resource Table */}
      <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/70">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 bg-slate-950/80 text-[11px] uppercase tracking-wider text-slate-400">
                <th className="w-9 px-3 py-3">
                  <input
                    type="checkbox"
                    checked={allVisibleSelected}
                    onChange={toggleAllVisible}
                    title="Tout sélectionner / désélectionner"
                    className="h-3.5 w-3.5 cursor-pointer accent-sky-500"
                  />
                </th>
                <th className="px-4 py-3">Statut</th>
                <th className="px-4 py-3">Ressource (Hôte / Service)</th>
                <th className="px-3 py-3">Type</th>
                <th className="px-3 py-3">Métrique</th>
                <th className="px-4 py-3">Sortie du plugin</th>
                <th className="px-3 py-3">Tentative</th>
                <th className="px-3 py-3">Durée</th>
                <th className="px-3 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {filtered.map((svc) => {
                const isChecked = selectedIds.includes(svc.id);
                return (
                <tr
                  key={svc.id}
                  onClick={() => onSelectService(svc.id)}
                  className={`cursor-pointer transition ${
                    isChecked ? 'bg-sky-500/10 hover:bg-sky-500/15' : 'hover:bg-slate-800/50'
                  }`}
                >
                  <td
                    className="w-9 px-3 py-3"
                    onClick={(e) => toggleOne(e, svc.id)}
                  >
                    <input
                      type="checkbox"
                      checked={isChecked}
                      onChange={() => {}}
                      className="h-3.5 w-3.5 cursor-pointer accent-sky-500"
                    />
                  </td>
                  <td className="whitespace-nowrap px-4 py-3">
                    <StatusBadge status={svc.status} compact />
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-white">{svc.host_name}</span>
                      <span className="text-slate-600">/</span>
                      <span className="font-medium text-sky-300">{svc.name}</span>
                      <StateFlags
                        acknowledged={svc.acknowledged}
                        inDowntime={svc.in_downtime}
                        isSimulated={svc.is_simulated || svc.host_simulated ? 1 : 0}
                      />
                    </div>
                    <div className="font-mono text-[11px] text-slate-500">
                      {svc.host_address} • {svc.host_group}
                    </div>
                  </td>
                  <td className="whitespace-nowrap px-3 py-3">
                    <CheckTypeBadge type={svc.check_type} />
                  </td>
                  <td className="whitespace-nowrap px-3 py-3 font-mono font-semibold text-slate-200">
                    {svc.metric_value != null ? `${svc.metric_value} ${svc.unit}` : '—'}
                  </td>
                  <td className="max-w-xs truncate px-4 py-3 font-mono text-[11px] text-slate-400">
                    {svc.output}
                  </td>
                  <td className="whitespace-nowrap px-3 py-3 font-mono text-[11px] text-slate-400">
                    {svc.current_attempt}/{svc.max_check_attempts}{' '}
                    <span className={svc.state_type === 'SOFT' ? 'text-amber-400' : 'text-slate-500'}>
                      ({svc.state_type})
                    </span>
                  </td>
                  <td className="whitespace-nowrap px-3 py-3 font-mono text-[11px] text-slate-400">
                    {formatRelativeTime(svc.last_state_change)}
                  </td>
                  <td className="whitespace-nowrap px-3 py-3 text-right">
                    <button
                      onClick={(e) => handleForceCheck(e, svc.id)}
                      disabled={checkingId === svc.id}
                      title="Forcer l'exécution immédiate"
                      className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800/80 px-2 py-1 text-[11px] text-slate-200 hover:border-sky-500/50 hover:text-sky-300 disabled:opacity-50"
                    >
                      <Play className={`h-3 w-3 ${checkingId === svc.id ? 'animate-spin' : ''}`} />
                      Check
                    </button>
                  </td>
                </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-slate-500">
                    Aucune ressource ne correspond aux filtres actifs.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
