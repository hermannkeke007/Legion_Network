import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Copy,
  Download,
  KeyRound,
  Loader2,
  Lock,
  Play,
  Plus,
  ShieldCheck,
  Trash2,
  Workflow,
  XCircle,
} from 'lucide-react';
import { api } from '../api';
import type {
  AutomationPlaybook,
  AutomationRun,
  AutomationTargetResult,
  Host,
  SshCredential,
} from '../types';
import { formatLocalTime } from '../components/StatusBadge';
import { copyTextToClipboard } from '../utils/terminalClipboard';

interface AutomationPageProps {
  hosts: Host[];
}

export const AutomationPage: React.FC<AutomationPageProps> = ({ hosts }) => {
  const [subTab, setSubTab] = useState<'bulk' | 'vault' | 'history'>('bulk');
  const [credentials, setCredentials] = useState<SshCredential[]>([]);
  const [playbooks, setPlaybooks] = useState<AutomationPlaybook[]>([]);
  const [history, setHistory] = useState<AutomationRun[]>([]);

  // Bulk execution state
  const [selectedHostIds, setSelectedHostIds] = useState<Record<number, boolean>>({});
  const [hostCredOverrides, setHostCredOverrides] = useState<Record<number, number>>({});
  const [showIndividualCreds, setShowIndividualCreds] = useState(true);
  const [perTargetCreds, setPerTargetCreds] = useState<
    Record<string, { username: string; password: string; enable_password: string; port: number }>
  >({});
  const [savedToast, setSavedToast] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const copyWithFeedback = async (key: string, text: string) => {
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1600);
    }
  };

  const handleOutputCopySelection = async (
    e: React.MouseEvent<HTMLPreElement> | React.KeyboardEvent<HTMLPreElement>,
    key: string
  ) => {
    const sel = window.getSelection()?.toString() || '';
    if (!sel) return;
    e.preventDefault();
    await copyWithFeedback(key, sel);
  };
  const [groupFilter, setGroupFilter] = useState('ALL');
  const [extraIps, setExtraIps] = useState('');
  const [credentialId, setCredentialId] = useState<number>(0);
  const [manualUser, setManualUser] = useState('admin');
  const [manualPassword, setManualPassword] = useState('');
  const [manualEnable, setManualEnable] = useState('');
  const [port, setPort] = useState(22);
  const [deviceMode, setDeviceMode] = useState<'cisco' | 'linux'>('cisco');
  const [useEnable, setUseEnable] = useState(false);
  const [legacyCisco, setLegacyCisco] = useState(true);
  const [title, setTitle] = useState('Exécution groupée SSH');
  const [commands, setCommands] = useState('show ip interface brief\nshow version | include IOS|uptime');
  const [templateVarsText, setTemplateVarsText] = useState('ntp_server=192.168.1.10');
  const [running, setRunning] = useState(false);
  const [execError, setExecError] = useState('');
  const [lastResults, setLastResults] = useState<{
    total: number;
    ok: number;
    fail: number;
    ms: number;
    results: AutomationTargetResult[];
  } | null>(null);

  // Vault create form state
  const [cName, setCName] = useState('');
  const [cUser, setCUser] = useState('admin');
  const [cPass, setCPass] = useState('');
  const [cEnable, setCEnable] = useState('');
  const [cPort, setCPort] = useState(22);
  const [cMode, setCMode] = useState<'cisco' | 'linux'>('cisco');
  const [cDesc, setCDesc] = useState('');
  const [vaultMsg, setVaultMsg] = useState('');
  const [vaultError, setVaultError] = useState('');

  const loadAll = async () => {
    const [creds, pbs, hist] = await Promise.all([
      api.listSshCredentials().catch(() => []),
      api.listPlaybooks().catch(() => []),
      api.listAutomationHistory().catch(() => []),
    ]);
    setCredentials(creds);
    setPlaybooks(pbs);
    setHistory(hist);
    if (creds.length > 0 && credentialId === 0) {
      setCredentialId(creds[0].id);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const groups = Array.from(new Set(hosts.map((h) => h.host_group))).sort();
  const visibleHosts = hosts.filter((h) => groupFilter === 'ALL' || h.host_group === groupFilter);

  const extraIpList = extraIps
    .split(/[\n,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const updateRowCred = (
    key: string,
    field: 'username' | 'password' | 'enable_password' | 'port',
    val: string | number
  ) => {
    setPerTargetCreds((prev) => {
      const cur = prev[key] || { username: '', password: '', enable_password: '', port: 22 };
      return { ...prev, [key]: { ...cur, [field]: val } };
    });
  };

  const selectedTargets = [
    ...hosts
      .filter((h) => selectedHostIds[h.id])
      .map((h) => {
        const key = `host-${h.id}`;
        const inline = perTargetCreds[key];
        const hasInline = Boolean(inline?.username?.trim());
        return {
          host_id: h.id,
          name: h.name,
          address: h.address,
          port: hasInline ? inline.port || 22 : undefined,
          credential_id: hasInline
            ? null
            : hostCredOverrides[h.id] !== undefined
            ? hostCredOverrides[h.id] || null
            : h.ssh_credential_id || null,
          username: hasInline ? inline.username.trim() : undefined,
          password: hasInline ? inline.password : undefined,
          enable_password: hasInline ? inline.enable_password : undefined,
        };
      }),
    ...extraIpList.map((ip) => {
      const key = `ip-${ip}`;
      const inline = perTargetCreds[key];
      const hasInline = Boolean(inline?.username?.trim());
      return {
        name: ip,
        address: ip,
        port: hasInline ? inline.port || 22 : undefined,
        credential_id: null,
        username: hasInline ? inline.username.trim() : undefined,
        password: hasInline ? inline.password : undefined,
        enable_password: hasInline ? inline.enable_password : undefined,
      };
    }),
  ];

  const applyPlaybook = (pb: AutomationPlaybook) => {
    setTitle(pb.name);
    setDeviceMode(pb.device_mode);
    setUseEnable(pb.use_enable);
    setCommands(pb.commands);
  };

  const handleExecute = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedTargets.length === 0) {
      setExecError('Sélectionne au moins un équipement ou saisis au moins une adresse IP.');
      return;
    }
    setExecError('');
    setRunning(true);
    try {
      const parsedVars: Record<string, string> = {};
      templateVarsText
        .split(/[\n,;]+/)
        .map((s) => s.trim())
        .filter(Boolean)
        .forEach((pair) => {
          const idx = pair.indexOf('=');
          if (idx > 0) {
            parsedVars[pair.slice(0, idx).trim()] = pair.slice(idx + 1).trim();
          }
        });
      const res = await api.executeAutomation({
        title,
        targets: selectedTargets,
        commands,
        device_mode: deviceMode,
        credential_id: credentialId || null,
        username: manualUser,
        password: manualPassword,
        enable_password: manualEnable,
        port,
        use_enable: useEnable,
        legacy_cisco: legacyCisco,
        variables: parsedVars,
      });
      setLastResults({
        total: res.total_targets,
        ok: res.success_count,
        fail: res.failed_count,
        ms: res.duration_ms,
        results: res.results,
      });
      api.listAutomationHistory().then(setHistory).catch(() => {});
    } catch (err) {
      setExecError(err instanceof Error ? err.message : "Erreur d'exécution groupée");
    } finally {
      setRunning(false);
    }
  };

  const downloadReport = (results: AutomationTargetResult[], reportTitle: string) => {
    const lines = [
      `====================================================================`,
      `Legion_Network — Rapport d'Automatisation SSH : ${reportTitle}`,
      `Date : ${new Date().toLocaleString('fr-FR')}`,
      `====================================================================`,
      '',
    ];
    results.forEach((r) => {
      lines.push(`>>> ${r.name} (${r.address}) — ${r.success ? 'SUCCÈS' : 'ÉCHEC'} (${r.duration_ms} ms)`);
      if (r.error) lines.push(`ERREUR: ${r.error}`);
      if (r.output) lines.push(r.output);
      lines.push('\n--------------------------------------------------------------------\n');
    });
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `legion-automation-${Date.now()}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCreateCredential = async (e: React.FormEvent) => {
    e.preventDefault();
    setVaultError('');
    setVaultMsg('');
    try {
      const created = await api.createSshCredential({
        name: cName,
        username: cUser,
        password: cPass,
        enable_password: cEnable,
        port: cPort,
        device_mode: cMode,
        description: cDesc,
      });
      setCName('');
      setCPass('');
      setCEnable('');
      setCDesc('');
      setVaultMsg(`Profil "${created.name}" enregistré et chiffré dans le coffre local.`);
      setCredentialId(created.id);
      await loadAll();
    } catch (err) {
      setVaultError(err instanceof Error ? err.message : 'Erreur création profil');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-white">Automatisation & Coffre SSH</h1>
          <p className="text-xs text-slate-400">
            Exécute des commandes groupées en parallèle sur plusieurs routeurs/serveurs et gère tes profils SSH chiffrés
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-xl border border-slate-800 bg-slate-900 p-1 text-xs">
          <button
            onClick={() => setSubTab('bulk')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium ${
              subTab === 'bulk' ? 'bg-sky-600 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            <Workflow className="h-3.5 w-3.5" /> Exécution Groupée
          </button>
          <button
            onClick={() => setSubTab('vault')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium ${
              subTab === 'vault' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            <KeyRound className="h-3.5 w-3.5" /> Coffre SSH ({credentials.length})
          </button>
          <button
            onClick={() => setSubTab('history')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium ${
              subTab === 'history' ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            <Clock className="h-3.5 w-3.5" /> Historique ({history.length})
          </button>
        </div>
      </div>

      {/* TAB 1: BULK MULTI-ROUTER EXECUTION */}
      {subTab === 'bulk' && (
        <form onSubmit={handleExecute} className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Left column: Targets selection */}
          <div className="space-y-4 lg:col-span-5">
            <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-4 text-xs">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-white">
                  1. Équipements cibles ({selectedTargets.length} sélectionné(s))
                </span>
                {groups.length > 0 && (
                  <select
                    value={groupFilter}
                    onChange={(e) => setGroupFilter(e.target.value)}
                    className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-slate-200"
                  >
                    <option value="ALL">Tous les groupes</option>
                    {groups.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {visibleHosts.length > 0 ? (
                <>
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          const next = { ...selectedHostIds };
                          visibleHosts.forEach((h) => (next[h.id] = true));
                          setSelectedHostIds(next);
                        }}
                        className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-sky-300 hover:bg-slate-700"
                      >
                        Tout cocher ({visibleHosts.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedHostIds({})}
                        className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-slate-300 hover:bg-slate-700"
                      >
                        Tout décocher
                      </button>
                    </div>
                    <label className="flex cursor-pointer items-center gap-1.5 text-emerald-300">
                      <input
                        type="checkbox"
                        checked={showIndividualCreds}
                        onChange={(e) => setShowIndividualCreds(e.target.checked)}
                      />
                      <span>Mots de passe individuels</span>
                    </label>
                  </div>

                  {savedToast && (
                    <div className="mb-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] text-emerald-300">
                      {savedToast}
                    </div>
                  )}

                  <div className="max-h-72 divide-y divide-slate-800/70 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950/60">
                    {visibleHosts.map((h) => {
                      const key = `host-${h.id}`;
                      const checked = Boolean(selectedHostIds[h.id]);
                      const inline = perTargetCreds[key] || {
                        username: '',
                        password: '',
                        enable_password: '',
                        port: 22,
                      };
                      const effectiveCred =
                        hostCredOverrides[h.id] !== undefined
                          ? hostCredOverrides[h.id]
                          : h.ssh_credential_id || 0;
                      return (
                        <div key={h.id} className="px-3 py-2 hover:bg-slate-800/40">
                          <div className="flex items-center justify-between gap-2">
                            <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) =>
                                  setSelectedHostIds((prev) => ({ ...prev, [h.id]: e.target.checked }))
                                }
                              />
                              <div className="truncate">
                                <div className="font-semibold text-white">{h.name}</div>
                                <div className="font-mono text-[10px] text-slate-400">
                                  {h.address} • {h.os_type}
                                </div>
                              </div>
                            </label>
                            <select
                              value={effectiveCred}
                              onChange={(e) =>
                                setHostCredOverrides((prev) => ({
                                  ...prev,
                                  [h.id]: Number(e.target.value),
                                }))
                              }
                              title="Profil SSH du coffre pour cet équipement"
                              className="max-w-[135px] rounded border border-slate-700 bg-slate-900 px-1.5 py-1 text-[10px] text-emerald-300 outline-none"
                            >
                              <option value={0}>Par défaut</option>
                              {credentials.map((c) => (
                                <option key={c.id} value={c.id}>
                                  🔒 {c.name}
                                </option>
                              ))}
                            </select>
                          </div>

                          {checked && showIndividualCreds && (
                            <div className="mt-2 grid grid-cols-12 gap-1.5 pl-6">
                              <input
                                value={inline.username}
                                onChange={(e) => updateRowCred(key, 'username', e.target.value)}
                                placeholder="User SSH"
                                className="col-span-3 rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-[11px] text-slate-100 placeholder-slate-500 outline-none focus:border-emerald-500"
                              />
                              <input
                                type="password"
                                value={inline.password}
                                onChange={(e) => updateRowCred(key, 'password', e.target.value)}
                                placeholder="Mot de passe"
                                className="col-span-4 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-100 placeholder-slate-500 outline-none focus:border-emerald-500"
                              />
                              <input
                                type="password"
                                value={inline.enable_password}
                                onChange={(e) => updateRowCred(key, 'enable_password', e.target.value)}
                                placeholder="Enable (opt.)"
                                className="col-span-3 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-100 placeholder-slate-500 outline-none focus:border-emerald-500"
                              />
                              <button
                                type="button"
                                disabled={!inline.username.trim()}
                                onClick={async () => {
                                  const res = await api.saveHostSshCredentials(h.id, inline);
                                  setHostCredOverrides((prev) => ({ ...prev, [h.id]: res.ssh_credential_id }));
                                  setSavedToast(`MDP chiffré enregistré pour ${h.name} (${res.ssh_credential_name}).`);
                                  await loadAll();
                                }}
                                title="Enregistrer ce mot de passe chiffré sur cet hôte"
                                className="col-span-2 rounded border border-emerald-500/40 bg-emerald-500/15 px-1.5 py-1 text-[10px] font-semibold text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-40"
                              >
                                Sauv.
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </>
              ) : (
                <p className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-slate-400">
                  Aucun hôte dans l’inventaire pour l’instant. Tu peux saisir des adresses IP libres juste en dessous.
                </p>
              )}

              <div className="mt-3">
                <label className="mb-1 block text-slate-400">
                  Adresses IP supplémentaires (1 par ligne ou séparées par virgule)
                </label>
                <textarea
                  rows={3}
                  value={extraIps}
                  onChange={(e) => setExtraIps(e.target.value)}
                  placeholder={'192.168.1.1\n192.168.1.2\n192.168.1.3'}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 outline-none focus:border-sky-500"
                />
                {extraIpList.length > 0 && showIndividualCreds && (
                  <div className="mt-2 space-y-1.5 rounded-lg border border-slate-800 bg-slate-950/60 p-2">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Identifiants individuels pour les IP saisies (laisse vide pour utiliser le profil par défaut)
                    </div>
                    {extraIpList.map((ip) => {
                      const key = `ip-${ip}`;
                      const inline = perTargetCreds[key] || {
                        username: '',
                        password: '',
                        enable_password: '',
                        port: 22,
                      };
                      return (
                        <div key={ip} className="grid grid-cols-12 items-center gap-1.5">
                          <span className="col-span-3 truncate font-mono text-[11px] font-semibold text-sky-300">
                            {ip}
                          </span>
                          <input
                            value={inline.username}
                            onChange={(e) => updateRowCred(key, 'username', e.target.value)}
                            placeholder="User"
                            className="col-span-3 rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-[11px] text-slate-100 placeholder-slate-500"
                          />
                          <input
                            type="password"
                            value={inline.password}
                            onChange={(e) => updateRowCred(key, 'password', e.target.value)}
                            placeholder="Mot de passe"
                            className="col-span-3 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-100 placeholder-slate-500"
                          />
                          <input
                            type="password"
                            value={inline.enable_password}
                            onChange={(e) => updateRowCred(key, 'enable_password', e.target.value)}
                            placeholder="Enable"
                            className="col-span-3 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-100 placeholder-slate-500"
                          />
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Credentials selector */}
            <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-4 text-xs space-y-3">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 font-semibold text-white">
                  <Lock className="h-3.5 w-3.5 text-emerald-400" /> 2. Profil SSH par défaut (repli)
                </span>
                <button
                  type="button"
                  onClick={() => setSubTab('vault')}
                  className="text-[11px] font-medium text-sky-400 hover:text-sky-300"
                >
                  + Gérer le coffre
                </button>
              </div>

              <select
                value={credentialId}
                onChange={(e) => {
                  const id = Number(e.target.value);
                  setCredentialId(id);
                  const found = credentials.find((c) => c.id === id);
                  if (found) {
                    setDeviceMode(found.device_mode);
                    setPort(found.port);
                  }
                }}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-emerald-500"
              >
                <option value={0}>-- Saisie manuelle (non enregistrée) --</option>
                {credentials.map((c) => (
                  <option key={c.id} value={c.id}>
                    🔒 {c.name} ({c.username} • port {c.port})
                  </option>
                ))}
              </select>

              {credentialId === 0 && (
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="mb-1 block text-slate-400">Utilisateur *</label>
                    <input
                      value={manualUser}
                      onChange={(e) => setManualUser(e.target.value)}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-slate-400">Port SSH</label>
                    <input
                      type="number"
                      value={port}
                      onChange={(e) => setPort(Number(e.target.value))}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-slate-400">Mot de passe SSH</label>
                    <input
                      type="password"
                      value={manualPassword}
                      onChange={(e) => setManualPassword(e.target.value)}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-slate-400">Mot de passe Enable</label>
                    <input
                      type="password"
                      value={manualEnable}
                      onChange={(e) => setManualEnable(e.target.value)}
                      placeholder="Optionnel (Cisco)"
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100"
                    />
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Right column: Playbooks, Command Editor & Live Execution Output */}
          <div className="space-y-4 lg:col-span-7">
            <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-4 text-xs space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-white">3. Instructions & Playbooks</span>
                <div className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950 p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setDeviceMode('cisco')}
                    className={`rounded px-2.5 py-1 font-semibold ${
                      deviceMode === 'cisco' ? 'bg-sky-600 text-white' : 'text-slate-400'
                    }`}
                  >
                    Cisco IOS / Réseau
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeviceMode('linux')}
                    className={`rounded px-2.5 py-1 font-semibold ${
                      deviceMode === 'linux' ? 'bg-sky-600 text-white' : 'text-slate-400'
                    }`}
                  >
                    Linux / Serveur
                  </button>
                </div>
              </div>

              {/* Playbook presets */}
              <div className="flex flex-wrap gap-1.5">
                {playbooks.map((pb) => (
                  <button
                    key={pb.id}
                    type="button"
                    onClick={() => applyPlaybook(pb)}
                    title={pb.description}
                    className="rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1 text-[11px] text-sky-300 transition hover:border-sky-500/50 hover:bg-slate-800"
                  >
                    {pb.name}
                  </button>
                ))}
              </div>

              <div>
                <label className="mb-1 block text-slate-400">Nom de l'opération</label>
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-slate-100 outline-none focus:border-sky-500"
                />
              </div>

              <div>
                <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                  <label className="text-slate-400">
                    Commandes à envoyer en parallèle (supporte <code className="text-sky-300">{'{{ hostname }}'}</code>, <code className="text-sky-300">{'{{ ip }}'}</code>) *
                  </label>
                  <div className="flex flex-wrap gap-1">
                    {['{{ hostname }}', '{{ ip }}', '{{ group }}', '{{ ntp_server }}'].map((v) => (
                      <button
                        key={v}
                        type="button"
                        onClick={() => setCommands((prev) => `${prev}${prev.endsWith('\n') || !prev ? '' : ' '}${v}`)}
                        className="rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 font-mono text-[10px] text-sky-300 hover:border-sky-500"
                      >
                        +{v}
                      </button>
                    ))}
                  </div>
                </div>
                <textarea
                  required
                  spellCheck={false}
                  autoCorrect="off"
                  autoCapitalize="off"
                  rows={6}
                  value={commands}
                  onChange={(e) => setCommands(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-emerald-300 outline-none focus:border-sky-500"
                />
              </div>

              <div>
                <label className="mb-1 block text-slate-400">
                  Variables personnalisées (format <code className="font-mono">cle=valeur</code>, séparées par virgule)
                </label>
                <input
                  spellCheck={false}
                  value={templateVarsText}
                  onChange={(e) => setTemplateVarsText(e.target.value)}
                  placeholder="ex: ntp_server=192.168.1.10, vlan_id=100"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-200 outline-none focus:border-sky-500"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-4 text-slate-300">
                  {deviceMode === 'cisco' && (
                    <label className="flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={useEnable}
                        onChange={(e) => setUseEnable(e.target.checked)}
                      />
                      Passer en mode privilégié (<code className="font-mono">enable</code>)
                    </label>
                  )}
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={legacyCisco}
                      onChange={(e) => setLegacyCisco(e.target.checked)}
                    />
                    Compatibilité anciens Cisco IOS
                  </label>
                </div>

                <button
                  type="submit"
                  disabled={running || selectedTargets.length === 0}
                  className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-40"
                >
                  {running ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" /> Exécution en parallèle...
                    </>
                  ) : (
                    <>
                      <Play className="h-4 w-4" /> Exécuter sur {selectedTargets.length} équipement(s)
                    </>
                  )}
                </button>
              </div>
            </div>

            {execError && (
              <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300">
                {execError}
              </div>
            )}

            {/* Execution Results */}
            {lastResults && (
              <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/80 p-4 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="font-semibold text-white">Résultats d'exécution</span>
                    <span className="rounded bg-emerald-500/15 px-2 py-0.5 font-mono font-bold text-emerald-400">
                      {lastResults.ok} Succès
                    </span>
                    {lastResults.fail > 0 && (
                      <span className="rounded bg-rose-500/15 px-2 py-0.5 font-mono font-bold text-rose-400">
                        {lastResults.fail} Échec(s)
                      </span>
                    )}
                    <span className="font-mono text-slate-400">{lastResults.ms} ms total</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => downloadReport(lastResults.results, title)}
                    className="inline-flex items-center gap-1 rounded-lg border border-sky-500/40 bg-sky-500/15 px-2.5 py-1 text-[11px] font-semibold text-sky-300 hover:bg-sky-500/25"
                  >
                    <Download className="h-3.5 w-3.5" /> Télécharger rapport (.txt)
                  </button>
                </div>

                <div className="space-y-2.5">
                  {lastResults.results.map((r, i) => (
                    <div
                      key={`${r.address}-${i}`}
                      className="overflow-hidden rounded-lg border border-slate-800 bg-slate-950/80"
                    >
                      <div className="select-none flex items-center justify-between gap-2 border-b border-slate-800/80 px-3 py-2">
                        <div className="flex items-center gap-2">
                          {r.success ? (
                            <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                          ) : (
                            <XCircle className="h-4 w-4 text-rose-400" />
                          )}
                          <span className="font-semibold text-white">{r.name}</span>
                          <span className="font-mono text-[11px] text-slate-400">({r.address})</span>
                          {r.credential_used && (
                            <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300">
                              🔒 {r.credential_used}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[11px] text-slate-500">{r.duration_ms} ms</span>
                          {r.output && (
                            <button
                              type="button"
                              onClick={() => {
                                const sel = window.getSelection()?.toString().trim();
                                copyWithFeedback(`out-${i}`, sel || r.output);
                              }}
                              title="Copier le texte sélectionné (ou toute la sortie si rien n'est sélectionné)"
                              className="inline-flex items-center gap-1 rounded border border-slate-700 px-2 py-1 text-[10px] font-medium text-slate-300 hover:border-sky-500/60 hover:text-white"
                            >
                              <Copy className="h-3 w-3" />
                              {copiedKey === `out-${i}` ? 'Copié !' : 'Copier'}
                            </button>
                          )}
                        </div>
                      </div>
                      {r.error && (
                        <div className="select-text cursor-text bg-rose-500/10 px-3 py-2 font-mono text-[11px] text-rose-300">
                          {r.error}
                        </div>
                      )}
                      {r.output && (
                        <pre
                          tabIndex={0}
                          onContextMenu={(e) => handleOutputCopySelection(e, `out-${i}`)}
                          onKeyDown={(e) => {
                            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') {
                              handleOutputCopySelection(e, `out-${i}`);
                            }
                          }}
                          title="Sélectionne du texte puis Ctrl+C ou clic droit pour copier"
                          className="select-text cursor-text max-h-64 overflow-auto bg-slate-950 p-3 font-mono text-[11px] leading-relaxed text-slate-200 outline-none focus:ring-1 focus:ring-sky-500/40"
                        >
                          {r.output}
                        </pre>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </form>
      )}

      {/* TAB 2: ENCRYPTED SSH CREDENTIAL VAULT */}
      {subTab === 'vault' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <form
            onSubmit={handleCreateCredential}
            className="space-y-3.5 rounded-xl border border-slate-800 bg-slate-900/80 p-5 text-xs lg:col-span-5"
          >
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <ShieldCheck className="h-4 w-4 text-emerald-400" />
              Nouveau profil SSH (Coffre chiffré)
            </div>
            <p className="rounded-lg border border-emerald-500/25 bg-emerald-500/10 p-2.5 text-[11px] text-emerald-300">
              Les mots de passe sont chiffrés localement (AES/Fernet) dans <code>backend/data/</code> (exclu de GitHub) et ne sont jamais renvoyés en clair.
            </p>

            {vaultError && (
              <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-2.5 text-rose-300">
                {vaultError}
              </div>
            )}
            {vaultMsg && (
              <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-2.5 text-emerald-300">
                {vaultMsg}
              </div>
            )}

            <div>
              <label className="mb-1 block text-slate-400">Nom du profil *</label>
              <input
                required
                value={cName}
                onChange={(e) => setCName(e.target.value)}
                placeholder="ex: Cisco Lab Admin, Switchs Prod, Linux Root"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-emerald-500"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-slate-400">Utilisateur SSH *</label>
                <input
                  required
                  value={cUser}
                  onChange={(e) => setCUser(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-slate-400">Port SSH</label>
                <input
                  type="number"
                  min={1}
                  max={65535}
                  value={cPort}
                  onChange={(e) => setCPort(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-slate-400">Mot de passe SSH</label>
                <input
                  type="password"
                  value={cPass}
                  onChange={(e) => setCPass(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-slate-400">Mot de passe Enable (Cisco)</label>
                <input
                  type="password"
                  value={cEnable}
                  onChange={(e) => setCEnable(e.target.value)}
                  placeholder="Optionnel"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-slate-400">Type par défaut</label>
                <select
                  value={cMode}
                  onChange={(e) => setCMode(e.target.value as 'cisco' | 'linux')}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
                >
                  <option value="cisco">Cisco IOS / Réseau</option>
                  <option value="linux">Linux / Serveur</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-slate-400">Description</label>
                <input
                  value={cDesc}
                  onChange={(e) => setCDesc(e.target.value)}
                  placeholder="ex: Lab EVE-NG"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
                />
              </div>
            </div>

            <button
              type="submit"
              className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-600 py-2 font-semibold text-white hover:bg-emerald-500"
            >
              <Plus className="h-4 w-4" /> Enregistrer dans le coffre chiffré
            </button>
          </form>

          <div className="space-y-3 lg:col-span-7">
            <h2 className="text-sm font-semibold text-white">
              Profils enregistrés ({credentials.length})
            </h2>
            {credentials.length === 0 ? (
              <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-8 text-center text-xs text-slate-400">
                Aucun profil SSH enregistré. Crée ton premier profil à gauche pour te connecter en 1 clic dans <strong>Console SSH</strong> et <strong>Automatisation</strong>.
              </div>
            ) : (
              credentials.map((c) => (
                <div
                  key={c.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/80 p-4 text-xs"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <Lock className="h-3.5 w-3.5 text-emerald-400" />
                      <span className="text-sm font-bold text-white">{c.name}</span>
                      <span className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] uppercase text-sky-300">
                        {c.device_mode}
                      </span>
                    </div>
                    <div className="mt-1 font-mono text-[11px] text-slate-400">
                      Utilisateur: <strong className="text-slate-200">{c.username}</strong> • Port:{' '}
                      {c.port} • Mot de passe: {c.has_password ? '•••••••• (chiffré)' : 'aucun'}
                      {c.has_enable_password ? ' • Enable: ••••••••' : ''}
                    </div>
                    {c.description && <p className="mt-1 text-slate-500">{c.description}</p>}
                  </div>

                  <button
                    onClick={async () => {
                      if (!confirm(`Supprimer le profil SSH "${c.name}" ?`)) return;
                      await api.deleteSshCredential(c.id);
                      if (credentialId === c.id) setCredentialId(0);
                      await loadAll();
                    }}
                    className="rounded-lg border border-slate-800 p-2 text-rose-400 hover:bg-rose-500/15"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB 3: AUTOMATION HISTORY */}
      {subTab === 'history' && (
        <div className="space-y-3">
          {history.length === 0 ? (
            <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-8 text-center text-xs text-slate-400">
              Aucune exécution groupée enregistrée pour le moment.
            </div>
          ) : (
            history.map((run) => (
              <div
                key={run.id}
                className="rounded-xl border border-slate-800 bg-slate-900/80 p-4 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-white">{run.title}</span>
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] uppercase text-sky-300">
                        {run.device_mode}
                      </span>
                      <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-emerald-400">
                        {run.success_count}/{run.total_targets} OK
                      </span>
                    </div>
                    <div className="mt-1 font-mono text-[11px] text-slate-400">
                      {formatLocalTime(run.executed_at)} • {run.duration_ms} ms
                    </div>
                  </div>
                  <button
                    onClick={() => downloadReport(run.results, run.title)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] text-sky-300 hover:bg-slate-700"
                  >
                    <Download className="h-3 w-3" /> Export .txt
                  </button>
                </div>
                <pre className="select-text cursor-text mt-2.5 rounded-lg border border-slate-800 bg-slate-950 p-2.5 font-mono text-[11px] text-slate-300">
                  {run.commands}
                </pre>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};
