import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Compass,
  Download,
  Layers,
  Loader2,
  Network,
  Radar,
  Search,
} from 'lucide-react';
import { api } from '../api';
import type {
  DiscoveredDevice,
  Host,
  HostTemplate,
  LocalSubnet,
  SnmpInterfaceItem,
} from '../types';
import { CheckTypeBadge, StatusBadge } from '../components/StatusBadge';

interface DiscoveryPageProps {
  hosts: Host[];
  onImported: () => void;
}

export const DiscoveryPage: React.FC<DiscoveryPageProps> = ({ hosts, onImported }) => {
  const [subTab, setSubTab] = useState<'scanner' | 'interfaces' | 'templates'>('scanner');
  const [templates, setTemplates] = useState<HostTemplate[]>([]);
  const [localSubnets, setLocalSubnets] = useState<LocalSubnet[]>([]);

  // --- CIDR Scanner state ---
  const [target, setTarget] = useState('');
  const [snmpCommunity, setSnmpCommunity] = useState('public');
  const [snmpVersion, setSnmpVersion] = useState<'1' | '2c'>('2c');
  const [probePorts, setProbePorts] = useState(true);
  const [probeSnmp, setProbeSnmp] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState('');
  const [scanMeta, setScanMeta] = useState<{ scanned: number; found: number; sec: number } | null>(null);
  const [devices, setDevices] = useState<DiscoveredDevice[]>([]);
  const [selectedIps, setSelectedIps] = useState<Record<string, boolean>>({});
  const [customNames, setCustomNames] = useState<Record<string, string>>({});
  const [customTemplates, setCustomTemplates] = useState<Record<string, string>>({});
  const [importing, setImporting] = useState(false);
  const [banner, setBanner] = useState('');

  // --- SNMP Interface Discovery state ---
  const [ifHostId, setIfHostId] = useState<number>(hosts[0]?.id || 0);
  const [ifTargetIp, setIfTargetIp] = useState(hosts[0]?.address || '');
  const [ifCommunity, setIfCommunity] = useState(hosts[0]?.snmp_community || 'public');
  const [ifPort, setIfPort] = useState(hosts[0]?.snmp_port || 161);
  const [ifVersion, setIfVersion] = useState<'1' | '2c'>(hosts[0]?.snmp_version || '2c');
  const [ifLoading, setIfLoading] = useState(false);
  const [ifError, setIfError] = useState('');
  const [ifDeviceInfo, setIfDeviceInfo] = useState<{ sys_name: string; sys_descr: string } | null>(null);
  const [interfaces, setInterfaces] = useState<SnmpInterfaceItem[]>([]);
  const [ifChecks, setIfChecks] = useState<Record<string, { status: boolean; traffic: boolean }>>({});

  // --- Template Quick Apply state ---
  const [applyHostId, setApplyHostId] = useState<number>(hosts[0]?.id || 0);

  useEffect(() => {
    api.listTemplates().then(setTemplates).catch(() => {});
    api.getLocalSubnets().then((subs) => {
      setLocalSubnets(subs);
      if (subs.length > 0 && !target) {
        setTarget(subs[0].cidr);
      }
    }).catch(() => {});
  }, []);

  useEffect(() => {
    if (hosts.length > 0 && !ifHostId) {
      setIfHostId(hosts[0].id);
      setIfTargetIp(hosts[0].address);
      setIfCommunity(hosts[0].snmp_community);
      setIfPort(hosts[0].snmp_port);
      setIfVersion(hosts[0].snmp_version);
      setApplyHostId(hosts[0].id);
    }
  }, [hosts, ifHostId]);

  const handleScan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!target.trim()) return;
    setScanning(true);
    setScanError('');
    setBanner('');
    try {
      const res = await api.scanSubnet({
        target: target.trim(),
        snmp_community: snmpCommunity,
        snmp_version: snmpVersion,
        snmp_port: 161,
        probe_snmp: probeSnmp,
        probe_ports: probePorts,
      });
      setDevices(res.devices);
      setScanMeta({ scanned: res.scanned_count, found: res.found_count, sec: res.duration_sec });
      const sel: Record<string, boolean> = {};
      const names: Record<string, string> = {};
      const tpls: Record<string, string> = {};
      res.devices.forEach((d) => {
        sel[d.address] = !d.already_monitored;
        names[d.address] = d.suggested_name;
        tpls[d.address] = d.suggested_template;
      });
      setSelectedIps(sel);
      setCustomNames(names);
      setCustomTemplates(tpls);
    } catch (err) {
      setScanError(err instanceof Error ? err.message : 'Erreur lors du scan');
    } finally {
      setScanning(false);
    }
  };

  const handleBulkImport = async () => {
    const chosen = devices.filter((d) => selectedIps[d.address] && !d.already_monitored);
    if (!chosen.length) return;
    setImporting(true);
    setBanner('');
    try {
      const payload = chosen.map((d) => ({
        name: customNames[d.address] || d.suggested_name,
        address: d.address,
        alias: d.sys_descr ? d.sys_descr.slice(0, 140) : d.hostname || d.address,
        host_group: d.host_group,
        os_type: d.os_type,
        snmp_community: snmpCommunity,
        snmp_version: snmpVersion,
        snmp_port: 161,
        template_id: customTemplates[d.address] || d.suggested_template,
      }));
      const res = await api.importDiscoveredHosts(payload);
      setBanner(
        `${res.imported_count} équipement(s) importé(s) avec leurs sondes automatiques${
          res.skipped_count ? ` (${res.skipped_count} ignoré(s))` : ''
        }.`
      );
      setDevices((prev) =>
        prev.map((d) =>
          selectedIps[d.address] ? { ...d, already_monitored: true } : d
        )
      );
      onImported();
    } catch (err) {
      setScanError(err instanceof Error ? err.message : "Erreur à l'import");
    } finally {
      setImporting(false);
    }
  };

  const handleDiscoverInterfaces = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ifTargetIp.trim()) return;
    setIfLoading(true);
    setIfError('');
    setBanner('');
    try {
      const res = await api.discoverSnmpInterfaces({
        host: ifTargetIp.trim(),
        community: ifCommunity,
        port: ifPort,
        version: ifVersion,
      });
      setIfDeviceInfo({ sys_name: res.sys_name, sys_descr: res.sys_descr });
      setInterfaces(res.interfaces);
      const map: Record<string, { status: boolean; traffic: boolean }> = {};
      res.interfaces.forEach((iface) => {
        map[iface.if_index] = { status: iface.oper_code === 1, traffic: false };
      });
      setIfChecks(map);
    } catch (err) {
      setIfError(err instanceof Error ? err.message : 'Échec de découverte IF-MIB');
      setInterfaces([]);
    } finally {
      setIfLoading(false);
    }
  };

  const handleImportInterfaces = async () => {
    if (!ifHostId) {
      setIfError("Sélectionne d'abord un hôte supervisé auquel rattacher ces interfaces.");
      return;
    }
    const items = interfaces
      .filter((i) => ifChecks[i.if_index]?.status || ifChecks[i.if_index]?.traffic)
      .map((i) => ({
        if_index: i.if_index,
        name: i.name,
        alias: i.alias,
        monitor_status: Boolean(ifChecks[i.if_index]?.status),
        monitor_traffic: Boolean(ifChecks[i.if_index]?.traffic),
      }));
    if (!items.length) return;
    setIfLoading(true);
    try {
      const res = await api.importSnmpInterfaces(ifHostId, items);
      setBanner(
        `${res.created_count} sonde(s) d'interface SNMP ajoutée(s) à l'hôte${
          res.skipped_count ? ` (${res.skipped_count} déjà existante(s))` : ''
        }.`
      );
      onImported();
    } catch (err) {
      setIfError(err instanceof Error ? err.message : "Erreur d'import des interfaces");
    } finally {
      setIfLoading(false);
    }
  };

  const handleApplyTemplate = async (tpl: HostTemplate) => {
    if (!applyHostId) return;
    const res = await api.applyTemplate(applyHostId, tpl.id);
    setBanner(
      `Template "${tpl.name}" appliqué : ${res.created_services.length} service(s) créé(s)${
        res.skipped_services.length ? `, ${res.skipped_services.length} déjà présent(s)` : ''
      }.`
    );
    onImported();
  };

  const selectedCount = devices.filter((d) => selectedIps[d.address] && !d.already_monitored).length;
  const selectedIfCount = interfaces.filter(
    (i) => ifChecks[i.if_index]?.status || ifChecks[i.if_index]?.traffic
  ).length;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-white">Découverte & Automatisation Réseau</h1>
          <p className="text-xs text-slate-400">
            Scanne tes sous-réseaux, découvre automatiquement les interfaces SNMP (IF-MIB) et applique des templates Centreon
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-xl border border-slate-800 bg-slate-900 p-1 text-xs">
          <button
            onClick={() => setSubTab('scanner')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium ${
              subTab === 'scanner' ? 'bg-sky-600 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            <Radar className="h-3.5 w-3.5" /> Scanner CIDR
          </button>
          <button
            onClick={() => setSubTab('interfaces')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium ${
              subTab === 'interfaces' ? 'bg-fuchsia-600 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            <Network className="h-3.5 w-3.5" /> Interfaces SNMP (IF-MIB)
          </button>
          <button
            onClick={() => setSubTab('templates')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium ${
              subTab === 'templates' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            <Layers className="h-3.5 w-3.5" /> Templates ({templates.length})
          </button>
        </div>
      </div>

      {banner && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{banner}</span>
        </div>
      )}

      {/* TAB 1: CIDR AUTO-DISCOVERY SCANNER */}
      {subTab === 'scanner' && (
        <div className="space-y-4">
          <form
            onSubmit={handleScan}
            className="space-y-3.5 rounded-xl border border-slate-800 bg-slate-900/80 p-5 text-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-semibold text-white">
                <Compass className="h-4 w-4 text-sky-400" />
                Scanner un sous-réseau ou une plage IP
              </div>
              {localSubnets.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-slate-400">Réseaux locaux détectés :</span>
                  {localSubnets.map((sub) => (
                    <button
                      key={sub.cidr}
                      type="button"
                      onClick={() => setTarget(sub.cidr)}
                      title={`${sub.adapter} (IP locale ${sub.local_ip})`}
                      className="rounded-md border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 font-mono text-[11px] text-sky-300 hover:bg-sky-500/20"
                    >
                      {sub.cidr}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
              <div className="md:col-span-5">
                <label className="mb-1 block text-slate-400">Sous-réseau CIDR ou plage IP *</label>
                <input
                  required
                  value={target}
                  onChange={(e) => setTarget(e.target.value)}
                  placeholder="ex: 192.168.1.0/24 ou 192.168.1.1-50"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100 outline-none focus:border-sky-500"
                />
              </div>
              <div className="md:col-span-3">
                <label className="mb-1 block text-slate-400">Communauté SNMP</label>
                <input
                  value={snmpCommunity}
                  onChange={(e) => setSnmpCommunity(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100 outline-none focus:border-sky-500"
                />
              </div>
              <div className="md:col-span-2">
                <label className="mb-1 block text-slate-400">Version SNMP</label>
                <select
                  value={snmpVersion}
                  onChange={(e) => setSnmpVersion(e.target.value as '1' | '2c')}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-slate-100 outline-none"
                >
                  <option value="2c">SNMP v2c</option>
                  <option value="1">SNMP v1</option>
                </select>
              </div>
              <div className="md:col-span-2 flex items-end">
                <button
                  type="submit"
                  disabled={scanning}
                  className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-sky-600 px-3 py-2 font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
                >
                  {scanning ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" /> Scan...
                    </>
                  ) : (
                    <>
                      <Search className="h-3.5 w-3.5" /> Scanner
                    </>
                  )}
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-5 text-slate-300">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={probePorts}
                  onChange={(e) => setProbePorts(e.target.checked)}
                />
                Scanner les ports courants (22, 53, 80, 443, 445, 3389…)
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={probeSnmp}
                  onChange={(e) => setProbeSnmp(e.target.checked)}
                />
                Identifier les équipements via SNMP (sysDescr / sysName)
              </label>
            </div>
          </form>

          {scanError && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300">
              {scanError}
            </div>
          )}

          {scanMeta && (
            <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/75">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-4 py-3 text-xs">
                <div className="text-slate-300">
                  <strong>{scanMeta.found}</strong> équipement(s) actif(s) trouvé(s) sur{' '}
                  <span className="font-mono">{scanMeta.scanned}</span> IP scannées en{' '}
                  <span className="font-mono">{scanMeta.sec}s</span>
                </div>
                <button
                  onClick={handleBulkImport}
                  disabled={importing || selectedCount === 0}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 font-semibold text-white hover:bg-emerald-500 disabled:opacity-40"
                >
                  <Download className="h-3.5 w-3.5" />
                  {importing
                    ? 'Import...'
                    : `Importer ${selectedCount} équipement(s) sélectionné(s)`}
                </button>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-800 bg-slate-950/70 text-[11px] uppercase text-slate-400">
                      <th className="px-3 py-2.5 w-10"></th>
                      <th className="px-3 py-2.5">Adresse IP / MAC</th>
                      <th className="px-3 py-2.5">Nom d'hôte</th>
                      <th className="px-3 py-2.5">OS Détecté & Indices</th>
                      <th className="px-3 py-2.5">Ports & SNMP</th>
                      <th className="px-3 py-2.5">Template appliqué</th>
                      <th className="px-3 py-2.5">État</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {devices.map((d) => (
                      <tr key={d.address} className="hover:bg-slate-800/40">
                        <td className="px-3 py-2.5">
                          <input
                            type="checkbox"
                            disabled={d.already_monitored}
                            checked={Boolean(selectedIps[d.address]) && !d.already_monitored}
                            onChange={(e) =>
                              setSelectedIps((prev) => ({ ...prev, [d.address]: e.target.checked }))
                            }
                          />
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5">
                          <div className="font-mono font-semibold text-sky-300">{d.address}</div>
                          {d.mac_address ? (
                            <div className="font-mono text-[10px] text-slate-400">
                              {d.mac_address}
                              {d.vendor ? ` • ${d.vendor}` : ''}
                            </div>
                          ) : (
                            <div className="font-mono text-[10px] text-slate-500">
                              {d.latency_ms != null ? `${d.latency_ms} ms` : 'TCP'}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2.5">
                          <input
                            disabled={d.already_monitored}
                            value={customNames[d.address] ?? d.suggested_name}
                            onChange={(e) =>
                              setCustomNames((prev) => ({ ...prev, [d.address]: e.target.value }))
                            }
                            className="w-36 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100 disabled:opacity-50"
                          />
                          {d.latency_ms != null && d.mac_address && (
                            <div className="mt-0.5 font-mono text-[10px] text-slate-500">
                              Ping {d.latency_ms} ms
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="flex items-center gap-1.5">
                            <span className="font-semibold text-white">{d.os_type}</span>
                            {d.confidence != null && (
                              <span
                                className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                                  d.confidence >= 85
                                    ? 'bg-emerald-500/15 text-emerald-400'
                                    : d.confidence >= 70
                                    ? 'bg-amber-500/15 text-amber-400'
                                    : 'bg-slate-800 text-slate-400'
                                }`}
                              >
                                {d.confidence}%
                              </span>
                            )}
                          </div>
                          {d.evidence && d.evidence.length > 0 && (
                            <div className="mt-1 flex flex-wrap gap-1">
                              {d.evidence.slice(0, 3).map((ev, idx) => (
                                <span
                                  key={idx}
                                  className="rounded border border-slate-800 bg-slate-950/70 px-1.5 py-0.5 font-mono text-[10px] text-slate-400"
                                >
                                  {ev}
                                </span>
                              ))}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="flex flex-wrap gap-1">
                            {d.snmp_reachable && (
                              <span className="rounded bg-fuchsia-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-fuchsia-300 border border-fuchsia-500/30">
                                SNMP
                              </span>
                            )}
                            {d.open_ports.map((p) => (
                              <span
                                key={p}
                                className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300"
                              >
                                {p}
                              </span>
                            ))}
                            {!d.snmp_reachable && d.open_ports.length === 0 && (
                              <span className="text-[11px] text-slate-500">ICMP uniquement</span>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-2.5">
                          <select
                            disabled={d.already_monitored}
                            value={customTemplates[d.address] ?? d.suggested_template}
                            onChange={(e) =>
                              setCustomTemplates((prev) => ({ ...prev, [d.address]: e.target.value }))
                            }
                            className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-200 disabled:opacity-50"
                          >
                            {templates.map((t) => (
                              <option key={t.id} value={t.id}>
                                {t.name}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5">
                          {d.already_monitored ? (
                            <span className="rounded bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-400">
                              Déjà supervisé
                            </span>
                          ) : (
                            <span className="rounded bg-sky-500/15 px-2 py-0.5 text-[10px] font-semibold text-sky-300">
                              Nouveau
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                    {devices.length === 0 && (
                      <tr>
                        <td colSpan={7} className="py-8 text-center text-slate-500">
                          Aucun hôte actif détecté sur cette plage.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: SNMP IF-MIB INTERFACE DISCOVERY */}
      {subTab === 'interfaces' && (
        <div className="space-y-4">
          <form
            onSubmit={handleDiscoverInterfaces}
            className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/80 p-5 text-xs"
          >
            <div className="flex items-center gap-2 font-semibold text-white">
              <Network className="h-4 w-4 text-fuchsia-400" />
              Découverte automatique des interfaces réseau (IF-MIB)
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
              <div className="md:col-span-3">
                <label className="mb-1 block text-slate-400">Hôte supervisé (rattachement)</label>
                <select
                  value={ifHostId}
                  onChange={(e) => {
                    const id = Number(e.target.value);
                    setIfHostId(id);
                    const found = hosts.find((h) => h.id === id);
                    if (found) {
                      setIfTargetIp(found.address);
                      setIfCommunity(found.snmp_community);
                      setIfPort(found.snmp_port);
                      setIfVersion(found.snmp_version);
                    }
                  }}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-slate-100 outline-none"
                >
                  <option value={0}>-- Saisie IP libre --</option>
                  {hosts.map((h) => (
                    <option key={h.id} value={h.id}>
                      {h.name} ({h.address})
                    </option>
                  ))}
                </select>
              </div>
              <div className="md:col-span-3">
                <label className="mb-1 block text-slate-400">IP Équipement SNMP *</label>
                <input
                  required
                  value={ifTargetIp}
                  onChange={(e) => setIfTargetIp(e.target.value)}
                  placeholder="ex: 192.168.1.1"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100 outline-none focus:border-fuchsia-500"
                />
              </div>
              <div className="md:col-span-2">
                <label className="mb-1 block text-slate-400">Communauté</label>
                <input
                  value={ifCommunity}
                  onChange={(e) => setIfCommunity(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100 outline-none focus:border-fuchsia-500"
                />
              </div>
              <div className="md:col-span-1">
                <label className="mb-1 block text-slate-400">Port</label>
                <input
                  type="number"
                  value={ifPort}
                  onChange={(e) => setIfPort(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-2 font-mono text-slate-100"
                />
              </div>
              <div className="md:col-span-1">
                <label className="mb-1 block text-slate-400">Ver.</label>
                <select
                  value={ifVersion}
                  onChange={(e) => setIfVersion(e.target.value as '1' | '2c')}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-2 text-slate-100"
                >
                  <option value="2c">v2c</option>
                  <option value="1">v1</option>
                </select>
              </div>
              <div className="md:col-span-2 flex items-end">
                <button
                  type="submit"
                  disabled={ifLoading}
                  className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-fuchsia-600 px-3 py-2 font-semibold text-white hover:bg-fuchsia-500 disabled:opacity-50"
                >
                  {ifLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
                  Découvrir
                </button>
              </div>
            </div>
          </form>

          {ifError && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 font-mono text-xs text-rose-300">
              {ifError}
            </div>
          )}

          {interfaces.length > 0 && (
            <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/75">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-4 py-3 text-xs">
                <div>
                  <div className="font-semibold text-white">
                    {ifDeviceInfo?.sys_name || ifTargetIp} — {interfaces.length} interface(s) découverte(s)
                  </div>
                  {ifDeviceInfo?.sys_descr && (
                    <div className="max-w-xl truncate text-[11px] text-slate-400">
                      {ifDeviceInfo.sys_descr}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const next: Record<string, { status: boolean; traffic: boolean }> = {};
                      interfaces.forEach((i) => {
                        next[i.if_index] = { status: i.oper_code === 1, traffic: false };
                      });
                      setIfChecks(next);
                    }}
                    className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-[11px] text-slate-200 hover:bg-slate-700"
                  >
                    Interfaces UP uniquement
                  </button>
                  <button
                    type="button"
                    onClick={handleImportInterfaces}
                    disabled={ifLoading || selectedIfCount === 0 || !ifHostId}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 font-semibold text-white hover:bg-emerald-500 disabled:opacity-40"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Superviser {selectedIfCount} interface(s)
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-800 bg-slate-950/70 text-[11px] uppercase text-slate-400">
                      <th className="px-3 py-2.5">Idx</th>
                      <th className="px-3 py-2.5">Interface (ifDescr)</th>
                      <th className="px-3 py-2.5">Description (ifAlias)</th>
                      <th className="px-3 py-2.5">Admin</th>
                      <th className="px-3 py-2.5">Opérationnel</th>
                      <th className="px-3 py-2.5">Débit</th>
                      <th className="px-3 py-2.5 text-center">Superviser Statut</th>
                      <th className="px-3 py-2.5 text-center">Superviser Trafic</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {interfaces.map((iface) => (
                      <tr key={iface.if_index} className="hover:bg-slate-800/40">
                        <td className="px-3 py-2 font-mono text-slate-400">{iface.if_index}</td>
                        <td className="px-3 py-2 font-mono font-semibold text-white">{iface.name}</td>
                        <td className="px-3 py-2 text-slate-400">{iface.alias || '—'}</td>
                        <td className="px-3 py-2 font-mono text-[11px] text-slate-400">
                          {iface.admin_status}
                        </td>
                        <td className="px-3 py-2">
                          <StatusBadge
                            status={iface.oper_code === 1 ? 'UP' : 'DOWN'}
                            compact
                          />
                        </td>
                        <td className="px-3 py-2 font-mono text-slate-300">{iface.speed_label}</td>
                        <td className="px-3 py-2 text-center">
                          <input
                            type="checkbox"
                            checked={Boolean(ifChecks[iface.if_index]?.status)}
                            onChange={(e) =>
                              setIfChecks((prev) => ({
                                ...prev,
                                [iface.if_index]: {
                                  status: e.target.checked,
                                  traffic: Boolean(prev[iface.if_index]?.traffic),
                                },
                              }))
                            }
                          />
                        </td>
                        <td className="px-3 py-2 text-center">
                          <input
                            type="checkbox"
                            checked={Boolean(ifChecks[iface.if_index]?.traffic)}
                            onChange={(e) =>
                              setIfChecks((prev) => ({
                                ...prev,
                                [iface.if_index]: {
                                  status: Boolean(prev[iface.if_index]?.status),
                                  traffic: e.target.checked,
                                },
                              }))
                            }
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: CENTREON-STYLE HOST TEMPLATES CATALOG */}
      {subTab === 'templates' && (
        <div className="space-y-4">
          {hosts.length > 0 && (
            <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-800 bg-slate-900/80 px-4 py-3 text-xs">
              <span className="text-slate-400">Appliquer un template à l'hôte :</span>
              <select
                value={applyHostId}
                onChange={(e) => setApplyHostId(Number(e.target.value))}
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-slate-100 outline-none"
              >
                {hosts.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.name} ({h.address})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {templates.map((tpl) => (
              <div
                key={tpl.id}
                className="flex flex-col justify-between rounded-xl border border-slate-800 bg-slate-900/80 p-4 text-xs"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="rounded bg-slate-800 px-2 py-0.5 text-[10px] font-semibold text-sky-300">
                        {tpl.category}
                      </span>
                      <h3 className="mt-2 text-sm font-bold text-white">{tpl.name}</h3>
                    </div>
                    <span className="font-mono text-[11px] text-slate-400">
                      {tpl.services.length} sonde(s)
                    </span>
                  </div>
                  <p className="mt-1.5 text-slate-400">{tpl.description}</p>

                  <div className="mt-3 space-y-1.5 border-t border-slate-800/80 pt-3">
                    {tpl.services.map((s) => (
                      <div key={s.name} className="flex items-center justify-between text-[11px]">
                        <span className="font-mono text-slate-200">{s.name}</span>
                        <CheckTypeBadge type={s.check_type} />
                      </div>
                    ))}
                  </div>
                </div>

                {hosts.length > 0 && (
                  <button
                    onClick={() => handleApplyTemplate(tpl)}
                    className="mt-4 w-full rounded-lg border border-emerald-500/35 bg-emerald-500/15 py-2 font-semibold text-emerald-300 transition hover:bg-emerald-500/25"
                  >
                    Appliquer à l’hôte sélectionné
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
