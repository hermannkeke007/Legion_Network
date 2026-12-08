import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  Download,
  FileText,
  HardDrive,
  Loader2,
  RefreshCw,
  Search,
  Server,
  XCircle,
} from 'lucide-react';
import { api } from '../api';
import type { HostInventoryItem } from '../types';
import { formatLocalTime, StatusBadge } from '../components/StatusBadge';

export const InventoryPage: React.FC = () => {
  const [items, setItems] = useState<HostInventoryItem[]>([]);
  const [snmpOkCount, setSnmpOkCount] = useState(0);
  const [vendors, setVendors] = useState<string[]>([]);
  const [scanning, setScanning] = useState(false);
  const [search, setSearch] = useState('');
  const [exportMsg, setExportMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = async () => {
    try {
      const res = await api.getInventory();
      setItems(res.items);
      setSnmpOkCount(res.snmp_ok_count);
      setVendors(res.vendors);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    load();
  }, []);

  const handleScan = async () => {
    setScanning(true);
    setExportMsg(null);
    try {
      const res = await api.scanInventory();
      setItems(res.items);
      setSnmpOkCount(res.snmp_ok_count);
      setVendors(res.vendors);
      setExportMsg({
        ok: true,
        text: `Scan SNMP terminé : ${res.snmp_ok_count}/${res.total} équipement(s) inventorié(s).`,
      });
    } catch (err) {
      setExportMsg({ ok: false, text: err instanceof Error ? err.message : 'Erreur scan SNMP' });
    } finally {
      setScanning(false);
    }
  };

  const handleExportCsv = async () => {
    setExportMsg(null);
    const filename = 'legion_network-inventaire.csv';
    const token = localStorage.getItem('legion_auth_token') || '';
    try {
      const resp = await fetch('/api/inventory/export.csv', {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const text = await resp.text();
      const bridge = (
        window as unknown as {
          pywebview?: {
            api?: {
              save_text_file?: (
                name: string,
                content: string
              ) => Promise<{ saved?: boolean; path?: string; error?: string }>;
            };
          };
        }
      ).pywebview;
      if (bridge?.api?.save_text_file) {
        const r = await bridge.api.save_text_file(filename, text);
        if (r?.saved) setExportMsg({ ok: true, text: `CSV enregistré : ${r.path}` });
      } else {
        const blob = new Blob([text], { type: 'text/csv;charset=utf-8;' });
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
      setExportMsg({ ok: false, text: err instanceof Error ? err.message : 'Erreur export CSV' });
    }
  };

  const handleExportPdf = async () => {
    setExportMsg(null);
    const filename = 'legion_network-inventaire.pdf';
    const token = localStorage.getItem('legion_auth_token') || '';
    try {
      const resp = await fetch('/api/inventory/export.pdf', {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const buf = await resp.arrayBuffer();
      const bridge = (
        window as unknown as {
          pywebview?: {
            api?: {
              save_binary_file?: (
                name: string,
                b64: string
              ) => Promise<{ saved?: boolean; path?: string; error?: string }>;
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
        const r = await bridge.api.save_binary_file(filename, btoa(bin));
        if (r?.saved) setExportMsg({ ok: true, text: `PDF enregistré : ${r.path}` });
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
      setExportMsg({ ok: false, text: err instanceof Error ? err.message : 'Erreur export PDF' });
    }
  };

  const q = search.trim().toLowerCase();
  const filtered = items.filter(
    (x) =>
      !q ||
      x.name.toLowerCase().includes(q) ||
      x.address.toLowerCase().includes(q) ||
      (x.vendor || '').toLowerCase().includes(q) ||
      (x.model || '').toLowerCase().includes(q) ||
      (x.os_version || '').toLowerCase().includes(q) ||
      (x.serial_number || '').toLowerCase().includes(q)
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-white">Inventaire Matériel & Santé du Parc (SNMP)</h1>
          <p className="text-xs text-slate-400">
            Collecte automatique des modèles, versions Cisco IOS / MikroTik RouterOS, numéros de série, uptime et ports
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            disabled={scanning}
            onClick={handleScan}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3.5 py-1.5 font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
          >
            {scanning ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
            {scanning ? 'Scan SNMP en cours...' : 'Scanner le parc SNMP'}
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-500"
          >
            <Download className="h-3.5 w-3.5" /> Export CSV
          </button>
          <button
            type="button"
            onClick={handleExportPdf}
            className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 font-semibold text-white hover:bg-rose-500"
          >
            <FileText className="h-3.5 w-3.5" /> Export PDF
          </button>
        </div>
      </div>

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

      {/* Summary KPIs */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-4">
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <Server className="h-4 w-4 text-sky-400" /> Équipements au parc
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-white">{items.length}</div>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-4">
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <Cpu className="h-4 w-4 text-emerald-400" /> Inventoriés SNMP OK
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-emerald-400">
            {snmpOkCount} / {items.length}
          </div>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-4">
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <HardDrive className="h-4 w-4 text-indigo-400" /> Constructeurs détectés
          </div>
          <div className="mt-2 truncate text-sm font-bold text-sky-300">
            {vendors.length > 0 ? vendors.join(' · ') : 'Clique sur « Scanner le parc SNMP »'}
          </div>
        </div>
      </div>

      {/* Table */}
      <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/75">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-4 py-3">
          <span className="text-sm font-semibold text-white">Fiche matérielle par équipement</span>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filtrer hôte, modèle, version, série..."
              className="w-60 rounded-lg border border-slate-700 bg-slate-950 py-1.5 pl-8 pr-3 text-xs text-slate-200 outline-none focus:border-sky-500"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 bg-slate-950/80 text-[11px] uppercase text-slate-400">
                <th className="px-4 py-2.5">Équipement</th>
                <th className="px-3 py-2.5">Statut</th>
                <th className="px-3 py-2.5">Constructeur / Modèle</th>
                <th className="px-3 py-2.5">Version OS</th>
                <th className="px-3 py-2.5">N° Série</th>
                <th className="px-3 py-2.5">Uptime</th>
                <th className="px-3 py-2.5">CPU</th>
                <th className="px-3 py-2.5">Ports</th>
                <th className="px-3 py-2.5">SNMP</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {filtered.map((x) => (
                <tr key={x.host_id} className="hover:bg-slate-800/35">
                  <td className="px-4 py-2.5">
                    <div className="font-semibold text-white">{x.name}</div>
                    <div className="font-mono text-[10px] text-sky-400">{x.address}</div>
                  </td>
                  <td className="px-3 py-2.5">
                    <StatusBadge status={x.status} compact />
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="font-medium text-slate-200">{x.vendor || x.os_type || '—'}</div>
                    <div className="text-[11px] text-slate-400">{x.model || '—'}</div>
                  </td>
                  <td className="px-3 py-2.5 font-mono text-[11px] text-slate-300">
                    {x.os_version || '—'}
                  </td>
                  <td className="px-3 py-2.5 font-mono text-[11px] text-slate-400">
                    {x.serial_number || '—'}
                  </td>
                  <td className="px-3 py-2.5 font-mono text-[11px] text-emerald-300">
                    {x.uptime_human || '—'}
                  </td>
                  <td className="px-3 py-2.5 font-mono text-[11px] text-slate-300">
                    {x.cpu_pct != null ? `${x.cpu_pct}%` : '—'}
                  </td>
                  <td className="px-3 py-2.5 font-mono text-[11px] text-slate-300">
                    {x.interface_count != null ? x.interface_count : '—'}
                  </td>
                  <td className="px-3 py-2.5">
                    {x.snmp_ok === 1 ? (
                      <span
                        title={x.scanned_at ? `Scanné le ${formatLocalTime(x.scanned_at)}` : ''}
                        className="inline-flex items-center gap-1 text-emerald-400"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" /> OK
                      </span>
                    ) : (
                      <span
                        title={x.error_detail || 'Clique sur Scanner le parc SNMP'}
                        className="inline-flex items-center gap-1 text-slate-500"
                      >
                        <XCircle className="h-3.5 w-3.5" /> {x.scanned_at ? 'Timeout' : 'En attente'}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={9} className="py-8 text-center text-slate-500">
                    Aucun équipement correspondant.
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
