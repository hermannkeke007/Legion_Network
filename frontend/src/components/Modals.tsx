import React, { useEffect, useState } from 'react';
import { Loader2, Sparkles, X } from 'lucide-react';
import { api } from '../api';
import type { CheckType, FingerprintResult, Host, HostTemplate, SnmpPreset, SshCredential } from '../types';

const ModalShell: React.FC<{ title: string; onClose: () => void; children: React.ReactNode }> = ({
  title,
  onClose,
  children,
}) => (
  <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm">
    <div className="w-full max-w-lg rounded-2xl border border-slate-800 bg-slate-900 shadow-2xl">
      <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
        <h3 className="text-sm font-semibold text-white">{title}</h3>
        <button onClick={onClose} className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white">
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="max-h-[80vh] overflow-y-auto p-5">{children}</div>
    </div>
  </div>
);

export const HostModal: React.FC<{
  onClose: () => void;
  onSaved: () => void;
}> = ({ onClose, onSaved }) => {
  const [name, setName] = useState('');
  const [alias, setAlias] = useState('');
  const [address, setAddress] = useState('');
  const [hostGroup, setHostGroup] = useState('Core Servers');
  const [osType, setOsType] = useState('Linux');
  const [snmpCommunity, setSnmpCommunity] = useState('public');
  const [snmpVersion, setSnmpVersion] = useState<'1' | '2c'>('2c');
  const [snmpPort, setSnmpPort] = useState(161);
  const [checkInterval, setCheckInterval] = useState(30);
  const [isSimulated, setIsSimulated] = useState(false);
  const [templateId, setTemplateId] = useState('generic_ping');
  const [templates, setTemplates] = useState<HostTemplate[]>([]);
  const [sshCredentialId, setSshCredentialId] = useState<number>(0);
  const [sshCredentials, setSshCredentials] = useState<SshCredential[]>([]);
  const [directSshUser, setDirectSshUser] = useState('');
  const [directSshPass, setDirectSshPass] = useState('');
  const [directSshEnable, setDirectSshEnable] = useState('');
  const [directSshPort, setDirectSshPort] = useState(22);
  const [detecting, setDetecting] = useState(false);
  const [fpResult, setFpResult] = useState<FingerprintResult | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api.listTemplates().then(setTemplates).catch(() => {});
    api.listSshCredentials().then(setSshCredentials).catch(() => {});
  }, []);

  const handleAutoDetect = async () => {
    if (!address.trim()) {
      setError("Saisis d'abord une adresse IP ou un nom d'hôte pour lancer la détection.");
      return;
    }
    setError('');
    setDetecting(true);
    try {
      const res = await api.fingerprintHost({
        address: address.trim(),
        snmp_community: snmpCommunity,
        snmp_version: snmpVersion,
        snmp_port: snmpPort,
      });
      setFpResult(res);
      setOsType(res.os_type);
      setHostGroup(res.host_group);
      setTemplateId(res.suggested_template);
      if (!name.trim() && res.suggested_name) {
        setName(res.suggested_name);
      }
      if (!alias.trim() && (res.sys_descr || res.http_title || res.vendor)) {
        setAlias((res.sys_descr || res.http_title || `${res.os_type} (${res.vendor})`).slice(0, 140));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors de la détection OS');
    } finally {
      setDetecting(false);
    }
  };

  const selectedTemplate = templates.find((t) => t.id === templateId);

  const handleTemplateChange = (id: string) => {
    setTemplateId(id);
    const tpl = templates.find((t) => t.id === id);
    if (tpl) {
      setHostGroup(tpl.host_group);
      setOsType(tpl.os_type);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      const created = await api.createHost({
        name,
        alias,
        address,
        host_group: hostGroup,
        os_type: osType,
        snmp_community: snmpCommunity,
        snmp_version: snmpVersion,
        snmp_port: snmpPort,
        ssh_credential_id: sshCredentialId || null,
        check_interval: checkInterval,
        is_simulated: isSimulated,
        template_id: templateId,
      });
      if (!sshCredentialId && directSshUser.trim()) {
        await api.saveHostSshCredentials(created.id, {
          username: directSshUser.trim(),
          password: directSshPass,
          enable_password: directSshEnable,
          port: directSshPort,
        });
      }
      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors de la création');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell title="Ajouter un hôte à superviser" onClose={onClose}>
      <form onSubmit={submit} className="space-y-3.5 text-xs">
        {error && (
          <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-rose-300">
            {error}
          </div>
        )}
        <div>
          <label className="mb-1 block text-slate-400">Modèle / Template Centreon</label>
          <select
            value={templateId}
            onChange={(e) => handleTemplateChange(e.target.value)}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
          >
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} ({t.services.length} sondes auto)
              </option>
            ))}
          </select>
          {selectedTemplate && (
            <p className="mt-1 text-[11px] text-slate-400">
              Sondes créées : {selectedTemplate.services.map((s) => s.name).join(', ')}
            </p>
          )}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="mb-1 block text-slate-400">Nom de l'hôte *</label>
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="ex: sw-access-02"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
            />
          </div>
          <div>
            <label className="mb-1 block text-slate-400">Adresse IP / FQDN *</label>
            <div className="flex gap-1.5">
              <input
                required
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="ex: 192.168.1.1"
                className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100 outline-none focus:border-sky-500"
              />
              <button
                type="button"
                onClick={handleAutoDetect}
                disabled={detecting || !address.trim()}
                title="Détecter automatiquement l'OS, la MAC, les ports et le template"
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-sky-500/40 bg-sky-500/15 px-2.5 py-2 font-semibold text-sky-300 transition hover:bg-sky-500/25 disabled:opacity-40"
              >
                {detecting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                <span>OS</span>
              </button>
            </div>
          </div>
        </div>
        {fpResult && (
          <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-2.5 text-[11px]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-emerald-300">
                Détecté : {fpResult.os_type} ({fpResult.confidence}%)
              </span>
              {fpResult.mac_address && (
                <span className="font-mono text-slate-300">
                  {fpResult.mac_address} {fpResult.vendor ? `• ${fpResult.vendor}` : ''}
                </span>
              )}
            </div>
            {fpResult.evidence.length > 0 && (
              <div className="mt-1.5 flex flex-wrap gap-1">
                {fpResult.evidence.map((ev, i) => (
                  <span
                    key={i}
                    className="rounded border border-slate-700 bg-slate-950/70 px-1.5 py-0.5 font-mono text-[10px] text-slate-300"
                  >
                    {ev}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}
        <div>
          <label className="mb-1 block text-slate-400">Alias / Description</label>
          <input
            value={alias}
            onChange={(e) => setAlias(e.target.value)}
            placeholder="ex: Switch Cisco Distribution Étage 2"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="mb-1 block text-slate-400">Groupe d'hôtes</label>
            <input
              value={hostGroup}
              onChange={(e) => setHostGroup(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
            />
          </div>
          <div>
            <label className="mb-1 block text-slate-400">OS / Plateforme</label>
            <input
              value={osType}
              onChange={(e) => setOsType(e.target.value)}
              placeholder="Linux, Windows, Cisco IOS..."
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
            />
          </div>
        </div>
        <div className="grid grid-cols-3 gap-3">
          <div>
            <label className="mb-1 block text-slate-400">SNMP Community</label>
            <input
              value={snmpCommunity}
              onChange={(e) => setSnmpCommunity(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100 outline-none focus:border-sky-500"
            />
          </div>
          <div>
            <label className="mb-1 block text-slate-400">Version SNMP</label>
            <select
              value={snmpVersion}
              onChange={(e) => setSnmpVersion(e.target.value as '1' | '2c')}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
            >
              <option value="2c">SNMP v2c</option>
              <option value="1">SNMP v1</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-slate-400">Intervalle (s)</label>
            <input
              type="number"
              min={5}
              max={3600}
              value={checkInterval}
              onChange={(e) => setCheckInterval(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
            />
          </div>
        </div>

        <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-950/60 p-3">
          <label className="block font-medium text-emerald-300">
            Identifiants SSH propres à cet équipement (optionnel — chiffrés localement)
          </label>
          <select
            value={sshCredentialId}
            onChange={(e) => setSshCredentialId(Number(e.target.value))}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-slate-100 outline-none focus:border-emerald-500"
          >
            <option value={0}>Saisir un mot de passe individuel ci-dessous (ou aucun)</option>
            {sshCredentials.map((c) => (
              <option key={c.id} value={c.id}>
                🔒 Utiliser le profil existant : {c.name} ({c.username})
              </option>
            ))}
          </select>
          {sshCredentialId === 0 && (
            <div className="grid grid-cols-2 gap-2">
              <input
                value={directSshUser}
                onChange={(e) => setDirectSshUser(e.target.value)}
                placeholder="Utilisateur SSH (ex: admin)"
                className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-slate-100"
              />
              <input
                type="number"
                value={directSshPort}
                onChange={(e) => setDirectSshPort(Number(e.target.value))}
                placeholder="Port 22"
                className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-slate-100"
              />
              <input
                type="password"
                value={directSshPass}
                onChange={(e) => setDirectSshPass(e.target.value)}
                placeholder="Mot de passe SSH"
                className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100"
              />
              <input
                type="password"
                value={directSshEnable}
                onChange={(e) => setDirectSshEnable(e.target.value)}
                placeholder="Mot de passe Enable (opt.)"
                className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100"
              />
            </div>
          )}
        </div>

        <label className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-950/60 p-2.5 text-slate-300">
          <input
            type="checkbox"
            checked={isSimulated}
            onChange={(e) => setIsSimulated(e.target.checked)}
            className="rounded border-slate-700 bg-slate-900"
          />
          <span>Mode simulé (démo sans matériel physique sur cette IP)</span>
        </label>

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-700 px-3.5 py-2 text-slate-300 hover:bg-slate-800"
          >
            Annuler
          </button>
          <button
            type="submit"
            disabled={saving}
            className="rounded-lg bg-sky-600 px-4 py-2 font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
          >
            {saving ? 'Création...' : 'Créer l’hôte + appliquer le template'}
          </button>
        </div>
      </form>
    </ModalShell>
  );
};

export const ServiceModal: React.FC<{
  hosts: Host[];
  defaultHostId?: number;
  onClose: () => void;
  onSaved: () => void;
}> = ({ hosts, defaultHostId, onClose, onSaved }) => {
  const [hostId, setHostId] = useState<number>(defaultHostId || hosts[0]?.id || 0);
  const [name, setName] = useState('');
  const [checkType, setCheckType] = useState<CheckType>('tcp');
  const [port, setPort] = useState(443);
  const [url, setUrl] = useState('https://');
  const [expectedStatus, setExpectedStatus] = useState(200);
  const [keyword, setKeyword] = useState('');
  const [oid, setOid] = useState('1.3.6.1.2.1.1.3.0');
  const [snmpLabel, setSnmpLabel] = useState('System Uptime');
  const [sslHost, setSslHost] = useState('');
  const [dnsDomain, setDnsDomain] = useState('');
  const [dnsExpectedIp, setDnsExpectedIp] = useState('');
  const [warning, setWarning] = useState<string>('150');
  const [critical, setCritical] = useState<string>('500');
  const [unit, setUnit] = useState('ms');
  const [interval, setInterval] = useState(30);
  const [presets, setPresets] = useState<SnmpPreset[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api.getSnmpPresets().then(setPresets).catch(() => {});
  }, []);

  const applyPreset = (p: SnmpPreset) => {
    setOid(p.oid);
    setSnmpLabel(p.label);
    if (!name) setName(`SNMP-${p.id}`);
    setUnit(p.unit);
    setWarning(p.warning != null ? String(p.warning) : '');
    setCritical(p.critical != null ? String(p.critical) : '');
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    let config: Record<string, unknown> = {};
    if (checkType === 'ping') config = { count: 2, timeout: 2 };
    if (checkType === 'tcp') config = { port: Number(port), timeout: 3 };
    if (checkType === 'http') {
      config = { url, expected_status: Number(expectedStatus), keyword, timeout: 5 };
    }
    if (checkType === 'snmp') {
      config = { oid, label: snmpLabel || name };
    }
    if (checkType === 'ssl') {
      config = { hostname: sslHost.trim() || undefined, port: Number(port) || 443, timeout: 5 };
    }
    if (checkType === 'dns') {
      config = { domain: dnsDomain.trim() || undefined, expected_ip: dnsExpectedIp.trim() };
    }

    try {
      await api.createService({
        host_id: Number(hostId),
        name,
        check_type: checkType,
        config,
        check_interval: Number(interval),
        warning_threshold: warning !== '' ? Number(warning) : null,
        critical_threshold: critical !== '' ? Number(critical) : null,
        unit,
      });
      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur création service');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell title="Ajouter un service de supervision" onClose={onClose}>
      <form onSubmit={submit} className="space-y-3.5 text-xs">
        {error && (
          <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-rose-300">
            {error}
          </div>
        )}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="mb-1 block text-slate-400">Hôte parent *</label>
            <select
              required
              value={hostId}
              onChange={(e) => setHostId(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
            >
              {hosts.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name} ({h.address})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-slate-400">Type de sonde *</label>
            <select
              value={checkType}
              onChange={(e) => {
                const t = e.target.value as CheckType;
                setCheckType(t);
                if (t === 'snmp') {
                  setUnit('%');
                  setWarning('75');
                  setCritical('90');
                } else if (t === 'ssl') {
                  setPort(443);
                  setUnit('days');
                  setWarning('30');
                  setCritical('7');
                } else {
                  setUnit('ms');
                  setWarning(t === 'http' ? '500' : '150');
                  setCritical(t === 'http' ? '1500' : '500');
                }
              }}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
            >
              <option value="ping">PING (ICMP Latence & Perte)</option>
              <option value="tcp">TCP (Port ouvert & temps connexion)</option>
              <option value="http">HTTP / HTTPS (Code, Latence, Mot-clé)</option>
              <option value="snmp">SNMP v1/v2c (OID équipement réseau)</option>
              <option value="ssl">SSL / TLS (Expiration certificat en jours)</option>
              <option value="dns">DNS (Résolution & latence)</option>
            </select>
          </div>
        </div>

        <div>
          <label className="mb-1 block text-slate-400">Nom du service *</label>
          <input
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={checkType === 'snmp' ? 'ex: SNMP-CPU-5m' : checkType === 'http' ? 'ex: HTTPS-API-Health' : 'ex: TCP-SSH-22'}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
          />
        </div>

        {checkType === 'tcp' && (
          <div>
            <label className="mb-1 block text-slate-400">Port TCP *</label>
            <input
              type="number"
              min={1}
              max={65535}
              value={port}
              onChange={(e) => setPort(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100 outline-none focus:border-sky-500"
            />
          </div>
        )}

        {checkType === 'http' && (
          <div className="space-y-2.5">
            <div>
              <label className="mb-1 block text-slate-400">URL cible *</label>
              <input
                required
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://mon-service.local/health"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100 outline-none focus:border-sky-500"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-slate-400">Code HTTP attendu</label>
                <input
                  type="number"
                  value={expectedStatus}
                  onChange={(e) => setExpectedStatus(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100 outline-none focus:border-sky-500"
                />
              </div>
              <div>
                <label className="mb-1 block text-slate-400">Mot-clé attendu (optionnel)</label>
                <input
                  value={keyword}
                  onChange={(e) => setKeyword(e.target.value)}
                  placeholder="ex: ok"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
                />
              </div>
            </div>
          </div>
        )}

        {checkType === 'snmp' && (
          <div className="space-y-2.5">
            <div>
              <label className="mb-1 block text-slate-400">Modèles OID rapides</label>
              <div className="flex flex-wrap gap-1.5">
                {presets.slice(0, 6).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => applyPreset(p)}
                    className="rounded-md border border-slate-700 bg-slate-800/80 px-2 py-1 text-[11px] text-sky-300 hover:border-sky-500/50 hover:bg-slate-800"
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-slate-400">OID SNMP *</label>
                <input
                  required
                  value={oid}
                  onChange={(e) => setOid(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100 outline-none focus:border-sky-500"
                />
              </div>
              <div>
                <label className="mb-1 block text-slate-400">Libellé métrique</label>
                <input
                  value={snmpLabel}
                  onChange={(e) => setSnmpLabel(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
                />
              </div>
            </div>
          </div>
        )}

        {checkType === 'ssl' && (
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-slate-400">Nom d'hôte SNI (optionnel)</label>
              <input
                value={sslHost}
                onChange={(e) => setSslHost(e.target.value)}
                placeholder="Laisse vide = adresse hôte"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-slate-400">Port TLS</label>
              <input
                type="number"
                value={port}
                onChange={(e) => setPort(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100"
              />
            </div>
          </div>
        )}

        {checkType === 'dns' && (
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-slate-400">Domaine à résoudre</label>
              <input
                value={dnsDomain}
                onChange={(e) => setDnsDomain(e.target.value)}
                placeholder="ex: intranet.corp.local"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-slate-400">IP attendue (optionnel)</label>
              <input
                value={dnsExpectedIp}
                onChange={(e) => setDnsExpectedIp(e.target.value)}
                placeholder="ex: 192.168.1.10"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100"
              />
            </div>
          </div>
        )}

        <div className="grid grid-cols-4 gap-2.5">
          <div>
            <label className="mb-1 block text-amber-400">Seuil Warn</label>
            <input
              type="number"
              step="any"
              value={warning}
              onChange={(e) => setWarning(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 font-mono text-slate-100 outline-none focus:border-amber-500"
            />
          </div>
          <div>
            <label className="mb-1 block text-rose-400">Seuil Crit</label>
            <input
              type="number"
              step="any"
              value={critical}
              onChange={(e) => setCritical(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 font-mono text-slate-100 outline-none focus:border-rose-500"
            />
          </div>
          <div>
            <label className="mb-1 block text-slate-400">Unité</label>
            <input
              value={unit}
              onChange={(e) => setUnit(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 font-mono text-slate-100 outline-none focus:border-sky-500"
            />
          </div>
          <div>
            <label className="mb-1 block text-slate-400">Freq (s)</label>
            <input
              type="number"
              min={5}
              value={interval}
              onChange={(e) => setInterval(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 font-mono text-slate-100 outline-none focus:border-sky-500"
            />
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-700 px-3.5 py-2 text-slate-300 hover:bg-slate-800"
          >
            Annuler
          </button>
          <button
            type="submit"
            disabled={saving}
            className="rounded-lg bg-sky-600 px-4 py-2 font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
          >
            {saving ? 'Ajout...' : 'Ajouter le service'}
          </button>
        </div>
      </form>
    </ModalShell>
  );
};

export const AcknowledgeModal: React.FC<{
  targetLabel: string;
  onConfirm: (author: string, comment: string) => Promise<void>;
  onClose: () => void;
}> = ({ targetLabel, onConfirm, onClose }) => {
  const [author, setAuthor] = useState('admin');
  const [comment, setComment] = useState('Incident pris en charge — investigation en cours');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await onConfirm(author, comment);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalShell title={`Acquitter : ${targetLabel}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3 text-xs">
        <div>
          <label className="mb-1 block text-slate-400">Opérateur</label>
          <input
            required
            value={author}
            onChange={(e) => setAuthor(e.target.value)}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
          />
        </div>
        <div>
          <label className="mb-1 block text-slate-400">Commentaire d'acquittement</label>
          <textarea
            required
            rows={3}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
          />
        </div>
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="rounded-lg border border-slate-700 px-3 py-2 text-slate-300">
            Annuler
          </button>
          <button
            type="submit"
            disabled={busy}
            className="rounded-lg bg-sky-600 px-4 py-2 font-semibold text-white hover:bg-sky-500"
          >
            {busy ? 'Envoi...' : 'Confirmer l’acquittement'}
          </button>
        </div>
      </form>
    </ModalShell>
  );
};

export const DowntimeModal: React.FC<{
  targetLabel: string;
  hostId: number;
  serviceId: number | null;
  onSaved: () => void;
  onClose: () => void;
}> = ({ targetLabel, hostId, serviceId, onSaved, onClose }) => {
  const [author, setAuthor] = useState('admin');
  const [reason, setReason] = useState('Maintenance planifiée');
  const [duration, setDuration] = useState(60);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.createDowntime({
        host_id: hostId,
        service_id: serviceId,
        author,
        reason,
        duration_minutes: duration,
      });
      onSaved();
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalShell title={`Planifier un Downtime : ${targetLabel}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3 text-xs">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="mb-1 block text-slate-400">Opérateur</label>
            <input
              required
              value={author}
              onChange={(e) => setAuthor(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-purple-500"
            />
          </div>
          <div>
            <label className="mb-1 block text-slate-400">Durée (minutes)</label>
            <input
              type="number"
              min={5}
              max={43200}
              value={duration}
              onChange={(e) => setDuration(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100 outline-none focus:border-purple-500"
            />
          </div>
        </div>
        <div>
          <label className="mb-1 block text-slate-400">Motif de la maintenance</label>
          <textarea
            required
            rows={2}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-purple-500"
          />
        </div>
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="rounded-lg border border-slate-700 px-3 py-2 text-slate-300">
            Annuler
          </button>
          <button
            type="submit"
            disabled={busy}
            className="rounded-lg bg-purple-600 px-4 py-2 font-semibold text-white hover:bg-purple-500"
          >
            {busy ? 'Planification...' : 'Activer le Downtime'}
          </button>
        </div>
      </form>
    </ModalShell>
  );
};
