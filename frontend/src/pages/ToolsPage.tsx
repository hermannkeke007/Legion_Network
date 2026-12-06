import React, { useEffect, useState } from 'react';
import {
  Globe,
  Loader2,
  Play,
  Radio,
  Route,
  ScanSearch,
  ShieldCheck,
  Square,
  Trash2,
  Wrench,
} from 'lucide-react';
import { api } from '../api';
import type { Host, SyslogMessage } from '../types';
import { formatLocalTime } from '../components/StatusBadge';

interface ToolsPageProps {
  hosts: Host[];
}

const SEV_BADGE: Record<string, string> = {
  EMERG: 'bg-rose-600/25 text-rose-300 border-rose-500/40',
  ALERT: 'bg-rose-600/25 text-rose-300 border-rose-500/40',
  CRIT: 'bg-rose-500/20 text-rose-400 border-rose-500/35',
  ERR: 'bg-rose-500/15 text-rose-400 border-rose-500/30',
  WARNING: 'bg-amber-500/15 text-amber-400 border-amber-500/30',
  NOTICE: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  INFO: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
  DEBUG: 'bg-slate-800 text-slate-400 border-slate-700',
};

export const ToolsPage: React.FC<ToolsPageProps> = ({ hosts }) => {
  const [subTab, setSubTab] = useState<'diag' | 'syslog'>('diag');
  const [target, setTarget] = useState(hosts[0]?.address || '1.1.1.1');
  const [sslPort, setSslPort] = useState(443);
  const [busyTool, setBusyTool] = useState<string | null>(null);
  const [diagError, setDiagError] = useState('');

  // Diagnostic results
  const [traceRes, setTraceRes] = useState<{
    target: string;
    duration_sec: number;
    hops: Array<{ hop: number; ip: string; rtt_ms: number | null; raw: string }>;
    raw_output: string;
  } | null>(null);
  const [scanRes, setScanRes] = useState<{
    target: string;
    scanned: number;
    open_count: number;
    duration_sec: number;
    open_ports: Array<{ port: number; service: string; latency_ms: number | null }>;
  } | null>(null);
  const [dnsRes, setDnsRes] = useState<{
    target: string;
    ipv4: string[];
    ipv6: string[];
    ptr: string;
    duration_ms: number;
  } | null>(null);
  const [sslRes, setSslRes] = useState<{
    hostname: string;
    port: number;
    subject: string;
    issuer: string;
    expires_at: string;
    days_left: number;
    tls_version: string;
    cipher: string;
    verified: boolean;
    sans: string[];
  } | null>(null);

  // Syslog state
  const [syslogStatus, setSyslogStatus] = useState({ running: false, port: 1514, received_count: 0 });
  const [syslogPortInput, setSyslogPortInput] = useState(1514);
  const [syslogSev, setSyslogSev] = useState('ALL');
  const [syslogSearch, setSyslogSearch] = useState('');
  const [syslogMsgs, setSyslogMsgs] = useState<SyslogMessage[]>([]);
  const [syslogErr, setSyslogErr] = useState('');

  const loadSyslog = async () => {
    try {
      const res = await api.listSyslog(syslogSev, syslogSearch);
      setSyslogStatus(res.status);
      setSyslogMsgs(res.messages);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    if (subTab === 'syslog') {
      loadSyslog();
      const t = setInterval(loadSyslog, 4000);
      return () => clearInterval(t);
    }
  }, [subTab, syslogSev, syslogSearch]);

  const runTool = async (kind: 'trace' | 'ports' | 'dns' | 'ssl') => {
    if (!target.trim()) return;
    setBusyTool(kind);
    setDiagError('');
    try {
      if (kind === 'trace') {
        setTraceRes(await api.runTraceroute(target.trim()));
      } else if (kind === 'ports') {
        setScanRes(await api.runPortScan(target.trim()));
      } else if (kind === 'dns') {
        setDnsRes(await api.runDnsLookup(target.trim()));
      } else if (kind === 'ssl') {
        setSslRes(await api.runSslInspect(target.trim(), sslPort));
      }
    } catch (err) {
      setDiagError(err instanceof Error ? err.message : 'Erreur de diagnostic');
    } finally {
      setBusyTool(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-white">Outils de Diagnostic & Récepteur Syslog</h1>
          <p className="text-xs text-slate-400">
            Traceroute, Scan de ports, Inspecteur SSL/TLS, DNS Lookup et réception temps réel des logs routeurs Syslog (UDP)
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-xl border border-slate-800 bg-slate-900 p-1 text-xs">
          <button
            onClick={() => setSubTab('diag')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium ${
              subTab === 'diag' ? 'bg-sky-600 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            <Wrench className="h-3.5 w-3.5" /> Diagnostic Réseau
          </button>
          <button
            onClick={() => setSubTab('syslog')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium ${
              subTab === 'syslog' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            <Radio className="h-3.5 w-3.5" /> Récepteur Syslog
          </button>
        </div>
      </div>

      {/* TAB 1: DIAGNOSTIC TOOLBOX */}
      {subTab === 'diag' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-4 text-xs space-y-3">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
              {hosts.length > 0 && (
                <div className="md:col-span-3">
                  <label className="mb-1 block text-slate-400">Hôte supervisé</label>
                  <select
                    value={hosts.some((h) => h.address === target) ? target : ''}
                    onChange={(e) => e.target.value && setTarget(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-slate-100"
                  >
                    <option value="">-- Cible libre --</option>
                    {hosts.map((h) => (
                      <option key={h.id} value={h.address}>
                        {h.name} ({h.address})
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div className={hosts.length > 0 ? 'md:col-span-7' : 'md:col-span-10'}>
                <label className="mb-1 block text-slate-400">Adresse IP ou Domaine cible *</label>
                <input
                  value={target}
                  onChange={(e) => setTarget(e.target.value)}
                  placeholder="ex: 192.168.1.1, 1.1.1.1, google.com"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100 outline-none focus:border-sky-500"
                />
              </div>
              <div className="md:col-span-2">
                <label className="mb-1 block text-slate-400">Port SSL/TLS</label>
                <input
                  type="number"
                  value={sslPort}
                  onChange={(e) => setSslPort(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                onClick={() => runTool('trace')}
                disabled={busyTool !== null}
                className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3.5 py-2 font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
              >
                {busyTool === 'trace' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Route className="h-3.5 w-3.5" />}
                Traceroute
              </button>
              <button
                onClick={() => runTool('ports')}
                disabled={busyTool !== null}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
              >
                {busyTool === 'ports' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ScanSearch className="h-3.5 w-3.5" />}
                Scan de ports (26)
              </button>
              <button
                onClick={() => runTool('ssl')}
                disabled={busyTool !== null}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                {busyTool === 'ssl' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5" />}
                Inspecter SSL/TLS
              </button>
              <button
                onClick={() => runTool('dns')}
                disabled={busyTool !== null}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 font-semibold text-slate-100 hover:bg-slate-700 disabled:opacity-50"
              >
                {busyTool === 'dns' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Globe className="h-3.5 w-3.5" />}
                DNS Lookup
              </button>
            </div>
          </div>

          {diagError && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300">
              {diagError}
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* Port Scan Results */}
            {scanRes && (
              <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-4 text-xs">
                <div className="mb-3 flex items-center justify-between">
                  <span className="font-bold text-white">Scan de ports : {scanRes.target}</span>
                  <span className="font-mono text-emerald-400">
                    {scanRes.open_count} ouvert(s) / {scanRes.scanned} ({scanRes.duration_sec}s)
                  </span>
                </div>
                {scanRes.open_ports.length === 0 ? (
                  <p className="text-slate-400">Aucun port courant ouvert détecté.</p>
                ) : (
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {scanRes.open_ports.map((p) => (
                      <div
                        key={p.port}
                        className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-2"
                      >
                        <div className="font-mono font-bold text-emerald-300">
                          {p.port}/tcp ({p.service})
                        </div>
                        <div className="font-mono text-[10px] text-slate-400">{p.latency_ms} ms</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* SSL Certificate Inspector */}
            {sslRes && (
              <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-4 text-xs space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-white">
                    Certificat SSL/TLS : {sslRes.hostname}:{sslRes.port}
                  </span>
                  <span
                    className={`rounded px-2 py-0.5 font-mono font-bold ${
                      sslRes.days_left <= 7
                        ? 'bg-rose-500/20 text-rose-400'
                        : sslRes.days_left <= 30
                        ? 'bg-amber-500/20 text-amber-400'
                        : 'bg-emerald-500/20 text-emerald-400'
                    }`}
                  >
                    {sslRes.days_left} jours restants
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2 rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-[11px]">
                  <div><span className="text-slate-500">Sujet :</span> <strong className="text-slate-200">{sslRes.subject}</strong></div>
                  <div><span className="text-slate-500">Émetteur :</span> <strong className="text-slate-200">{sslRes.issuer}</strong></div>
                  <div><span className="text-slate-500">Expire le :</span> <span className="font-mono text-sky-300">{sslRes.expires_at}</span></div>
                  <div><span className="text-slate-500">Protocole :</span> <span className="font-mono text-slate-200">{sslRes.tls_version} ({sslRes.cipher})</span></div>
                </div>
              </div>
            )}

            {/* DNS Lookup */}
            {dnsRes && (
              <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-4 text-xs space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-white">DNS Lookup : {dnsRes.target}</span>
                  <span className="font-mono text-sky-300">{dnsRes.duration_ms} ms</span>
                </div>
                <div className="space-y-1 font-mono text-[11px] text-slate-300">
                  <div>IPv4 : {dnsRes.ipv4.join(', ') || '—'}</div>
                  <div>IPv6 : {dnsRes.ipv6.join(', ') || '—'}</div>
                  <div>Reverse PTR : {dnsRes.ptr || '—'}</div>
                </div>
              </div>
            )}

            {/* Traceroute Results */}
            {traceRes && (
              <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-4 text-xs lg:col-span-2">
                <div className="mb-3 flex items-center justify-between">
                  <span className="font-bold text-white">Traceroute vers {traceRes.target}</span>
                  <span className="font-mono text-slate-400">
                    {traceRes.hops.length} saut(s) en {traceRes.duration_sec}s
                  </span>
                </div>
                <div className="overflow-x-auto rounded-lg border border-slate-800 bg-slate-950/70">
                  <table className="w-full text-left font-mono text-[11px]">
                    <thead>
                      <tr className="border-b border-slate-800 text-slate-400">
                        <th className="px-3 py-2">Saut</th>
                        <th className="px-3 py-2">IP Routeur</th>
                        <th className="px-3 py-2">RTT moyen</th>
                        <th className="px-3 py-2">Détail</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {traceRes.hops.map((h) => (
                        <tr key={h.hop}>
                          <td className="px-3 py-1.5 text-slate-400">#{h.hop}</td>
                          <td className="px-3 py-1.5 font-semibold text-sky-300">{h.ip}</td>
                          <td className="px-3 py-1.5 text-emerald-400">
                            {h.rtt_ms != null ? `${h.rtt_ms} ms` : '*'}
                          </td>
                          <td className="px-3 py-1.5 text-slate-500">{h.raw}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: REAL-TIME UDP SYSLOG RECEIVER */}
      {subTab === 'syslog' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-4 text-xs space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span
                  className={`h-2.5 w-2.5 rounded-full ${
                    syslogStatus.running ? 'bg-emerald-400 shadow-[0_0_8px_#34d399]' : 'bg-slate-600'
                  }`}
                />
                <span className="font-semibold text-white">
                  Serveur Syslog UDP {syslogStatus.running ? `actif sur le port ${syslogStatus.port}` : 'arrêté'}
                </span>
                <span className="font-mono text-slate-400">({syslogMsgs.length} messages affichés)</span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="number"
                  value={syslogPortInput}
                  onChange={(e) => setSyslogPortInput(Number(e.target.value))}
                  className="w-20 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 font-mono text-slate-100"
                  title="Port UDP Syslog (1514 sans droits admin, ou 514)"
                />
                {syslogStatus.running ? (
                  <button
                    onClick={async () => {
                      await api.stopSyslog();
                      await loadSyslog();
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-3 py-1.5 font-semibold text-white hover:bg-rose-500"
                  >
                    <Square className="h-3 w-3" /> Arrêter
                  </button>
                ) : (
                  <button
                    onClick={async () => {
                      setSyslogErr('');
                      try {
                        await api.startSyslog(syslogPortInput);
                        await loadSyslog();
                      } catch (err) {
                        setSyslogErr(err instanceof Error ? err.message : 'Erreur démarrage Syslog');
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-500"
                  >
                    <Play className="h-3 w-3" /> Démarrer
                  </button>
                )}

                <button
                  onClick={async () => {
                    await api.sendTestSyslog();
                    await loadSyslog();
                  }}
                  className="rounded-lg border border-sky-500/40 bg-sky-500/15 px-3 py-1.5 font-semibold text-sky-300 hover:bg-sky-500/25"
                >
                  Test UDP
                </button>
                <button
                  onClick={async () => {
                    await api.clearSyslog();
                    await loadSyslog();
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-slate-300 hover:text-white"
                >
                  <Trash2 className="h-3.5 w-3.5" /> Vider
                </button>
              </div>
            </div>

            {syslogErr && (
              <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-2 text-rose-300">
                {syslogErr}
              </div>
            )}

            <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5 font-mono text-[11px] text-slate-300">
              <span className="text-slate-500">Commande Cisco IOS pour envoyer les logs ici : </span>
              <span className="text-emerald-300">
                logging host &lt;IP_DE_CE_PC&gt; transport udp port {syslogStatus.port}
              </span>
              <span className="text-slate-500"> • </span>
              <span className="text-sky-300">logging trap informational</span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {['ALL', 'HIGH', 'WARNING', 'INFO'].map((s) => (
                <button
                  key={s}
                  onClick={() => setSyslogSev(s)}
                  className={`rounded-lg px-2.5 py-1 font-medium ${
                    syslogSev === s
                      ? 'bg-sky-600 text-white'
                      : 'border border-slate-800 bg-slate-950 text-slate-400 hover:text-white'
                  }`}
                >
                  {s === 'ALL' ? 'Tous' : s === 'HIGH' ? 'Critiques & Erreurs' : s}
                </button>
              ))}
              <input
                value={syslogSearch}
                onChange={(e) => setSyslogSearch(e.target.value)}
                placeholder="Filtrer par IP, interface, mot-clé..."
                className="ml-auto w-60 rounded-lg border border-slate-800 bg-slate-950 px-3 py-1 text-slate-200 outline-none focus:border-sky-500"
              />
            </div>
          </div>

          <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/75">
            <div className="max-h-[460px] overflow-auto">
              <table className="w-full text-left font-mono text-[11px]">
                <thead>
                  <tr className="border-b border-slate-800 bg-slate-950/80 text-slate-400">
                    <th className="px-3 py-2.5">Date</th>
                    <th className="px-3 py-2.5">Source</th>
                    <th className="px-3 py-2.5">Sévérité</th>
                    <th className="px-3 py-2.5">Message Syslog</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {syslogMsgs.map((m) => (
                    <tr key={m.id} className="hover:bg-slate-800/40">
                      <td className="whitespace-nowrap px-3 py-2 text-slate-500">
                        {formatLocalTime(m.received_at)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2">
                        <span className="font-semibold text-sky-300">{m.host_name || m.source_ip}</span>
                        {m.host_name && <span className="ml-1 text-slate-500">({m.source_ip})</span>}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2">
                        <span
                          className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${
                            SEV_BADGE[m.severity_label] || SEV_BADGE.INFO
                          }`}
                        >
                          {m.severity_label}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-slate-200">{m.message}</td>
                    </tr>
                  ))}
                  {syslogMsgs.length === 0 && (
                    <tr>
                      <td colSpan={4} className="py-10 text-center font-sans text-xs text-slate-500">
                        Aucun message Syslog reçu. Cliquez sur « Test UDP » ou configurez un routeur pour envoyer ses logs vers ce PC.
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
