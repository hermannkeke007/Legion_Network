import React, { useEffect, useState } from 'react';
import { Network, Play, Terminal } from 'lucide-react';
import { api } from '../api';
import type { Service, SnmpPreset } from '../types';
import { StateFlags, StatusBadge } from '../components/StatusBadge';

interface SnmpPageProps {
  services: Service[];
  onSelectService: (id: number) => void;
}

export const SnmpPage: React.FC<SnmpPageProps> = ({ services, onSelectService }) => {
  const snmpServices = services.filter((s) => s.check_type === 'snmp');
  const [presets, setPresets] = useState<SnmpPreset[]>([]);

  // Interactive SNMP GET / WALK Tester
  const [host, setHost] = useState('');
  const [port, setPort] = useState(161);
  const [community, setCommunity] = useState('public');
  const [version, setVersion] = useState<'1' | '2c'>('2c');
  const [oid, setOid] = useState('1.3.6.1.2.1.1');
  const [mode, setMode] = useState<'get' | 'walk'>('walk');
  const [simulated, setSimulated] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [varbinds, setVarbinds] = useState<Array<{ oid: string; type: string; value: unknown }>>([]);

  useEffect(() => {
    api.getSnmpPresets().then(setPresets).catch(() => {});
  }, []);

  const runQuery = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await api.querySnmp({
        host,
        port,
        community,
        version,
        oid,
        mode,
        simulated,
      });
      setVarbinds(res.varbinds || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Échec de la requête SNMP');
      setVarbinds([]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-lg font-bold text-white">Supervision Réseau & Explorateur SNMP</h1>
        <p className="text-xs text-slate-400">
          Surveillance des équipements Cisco, FortiGate, Switchs/Routeurs & console SNMP v1/v2c GET / WALK en direct
        </p>
      </div>

      {/* Live SNMP Monitored Metrics */}
      <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 xl:grid-cols-3">
        {snmpServices.map((s) => (
          <div
            key={s.id}
            onClick={() => onSelectService(s.id)}
            className="cursor-pointer rounded-xl border border-slate-800 bg-slate-900/80 p-4 transition hover:border-fuchsia-500/40"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <Network className="h-4 w-4 text-fuchsia-400" />
                <span className="text-xs font-bold text-white">{s.host_name}</span>
                <StateFlags
                  acknowledged={s.acknowledged}
                  inDowntime={s.in_downtime}
                  isSimulated={s.is_simulated || s.host_simulated ? 1 : 0}
                />
              </div>
              <StatusBadge status={s.status} compact />
            </div>
            <div className="mt-2 text-sm font-semibold text-fuchsia-300">{s.name}</div>
            <div className="mt-1 font-mono text-2xl font-bold text-white">
              {s.metric_value != null ? `${s.metric_value} ${s.unit}` : '—'}
            </div>
            <div className="mt-2 truncate font-mono text-[11px] text-slate-400">
              OID: {String(s.config?.oid || '—')}
            </div>
            <div className="mt-1 truncate font-mono text-[11px] text-slate-500">{s.output}</div>
          </div>
        ))}
      </div>

      {/* Interactive SNMP Console */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-5">
        <div className="mb-4 flex items-center gap-2">
          <Terminal className="h-4 w-4 text-fuchsia-400" />
          <h2 className="text-sm font-semibold text-white">Console SNMP GET / WALK (UDP réel ou Démo)</h2>
        </div>

        <form onSubmit={runQuery} className="grid grid-cols-1 gap-3 text-xs md:grid-cols-12">
          <div className="md:col-span-3">
            <label className="mb-1 block text-slate-400">IP Équipement</label>
            <input
              required
              value={host}
              onChange={(e) => setHost(e.target.value)}
              placeholder="192.168.1.1 ou 10.0.1.1"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100 outline-none focus:border-fuchsia-500"
            />
          </div>
          <div className="md:col-span-2">
            <label className="mb-1 block text-slate-400">Communauté</label>
            <input
              value={community}
              onChange={(e) => setCommunity(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100 outline-none focus:border-fuchsia-500"
            />
          </div>
          <div className="md:col-span-1">
            <label className="mb-1 block text-slate-400">Port</label>
            <input
              type="number"
              value={port}
              onChange={(e) => setPort(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 font-mono text-slate-100 outline-none focus:border-fuchsia-500"
            />
          </div>
          <div className="md:col-span-1">
            <label className="mb-1 block text-slate-400">Ver.</label>
            <select
              value={version}
              onChange={(e) => setVersion(e.target.value as '1' | '2c')}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-2 text-slate-100 outline-none"
            >
              <option value="2c">v2c</option>
              <option value="1">v1</option>
            </select>
          </div>
          <div className="md:col-span-3">
            <label className="mb-1 block text-slate-400">OID cible</label>
            <input
              required
              value={oid}
              onChange={(e) => setOid(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100 outline-none focus:border-fuchsia-500"
            />
          </div>
          <div className="md:col-span-2 flex items-end gap-2">
            <select
              value={mode}
              onChange={(e) => setMode(e.target.value as 'get' | 'walk')}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 font-semibold uppercase text-slate-100 outline-none"
            >
              <option value="get">GET</option>
              <option value="walk">WALK</option>
            </select>
            <button
              type="submit"
              disabled={loading}
              className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg bg-fuchsia-600 px-3 py-2 font-semibold text-white hover:bg-fuchsia-500 disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5" /> {loading ? '...' : 'Exécuter'}
            </button>
          </div>

          <div className="md:col-span-12 flex flex-wrap items-center justify-between gap-3 pt-1">
            <label className="flex items-center gap-2 text-slate-300">
              <input
                type="checkbox"
                checked={simulated}
                onChange={(e) => setSimulated(e.target.checked)}
                className="rounded border-slate-700 bg-slate-950"
              />
              <span>
                Interroger la MIB de démonstration intégrée (décochez pour envoyer de vrais paquets UDP SNMP sur votre réseau / lab EVE-NG)
              </span>
            </label>
          </div>
        </form>

        {/* Quick OID presets */}
        <div className="mt-3 flex flex-wrap gap-1.5 border-t border-slate-800 pt-3">
          <span className="self-center text-[11px] text-slate-500">OID rapides :</span>
          <button
            type="button"
            onClick={() => {
              setOid('1.3.6.1.2.1.1');
              setMode('walk');
            }}
            className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-slate-300 hover:border-fuchsia-500/50"
          >
            MIB-II System (WALK)
          </button>
          <button
            type="button"
            onClick={() => {
              setOid('1.3.6.1.2.1.2.2.1');
              setMode('walk');
            }}
            className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-slate-300 hover:border-fuchsia-500/50"
          >
            IF-MIB Interfaces (WALK)
          </button>
          {presets.slice(0, 6).map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => {
                setOid(p.oid);
                setMode('get');
              }}
              className="rounded border border-slate-800 bg-slate-950/70 px-2 py-1 text-[11px] text-fuchsia-300 hover:border-fuchsia-500/50"
            >
              {p.label}
            </button>
          ))}
        </div>

        {error && (
          <div className="mt-4 rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 font-mono text-xs text-rose-300">
            {error}
          </div>
        )}

        {varbinds.length > 0 && (
          <div className="mt-4 overflow-hidden rounded-lg border border-slate-800 bg-slate-950">
            <table className="w-full text-left font-mono text-xs">
              <thead>
                <tr className="border-b border-slate-800 bg-slate-900/80 text-[11px] text-slate-400">
                  <th className="px-3.5 py-2">OID</th>
                  <th className="px-3.5 py-2">Type ASN.1</th>
                  <th className="px-3.5 py-2">Valeur</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {varbinds.map((vb, idx) => (
                  <tr key={`${vb.oid}-${idx}`} className="hover:bg-slate-900/50">
                    <td className="px-3.5 py-2 text-fuchsia-300">{vb.oid}</td>
                    <td className="px-3.5 py-2 text-slate-400">{vb.type}</td>
                    <td className="px-3.5 py-2 text-emerald-300">{String(vb.value)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
