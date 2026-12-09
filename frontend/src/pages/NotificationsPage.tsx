import React, { useEffect, useMemo, useState } from 'react';
import {
  Bell,
  CheckCircle2,
  Filter,
  Mail,
  Pencil,
  Plus,
  Save,
  Send,
  Trash2,
  Webhook,
  XCircle,
} from 'lucide-react';
import { api } from '../api';
import type { NotificationChannel, NotificationLog, Service } from '../types';
import { formatLocalTime, StatusBadge } from '../components/StatusBadge';

export const NotificationsPage: React.FC = () => {
  const [channels, setChannels] = useState<NotificationChannel[]>([]);
  const [logs, setLogs] = useState<NotificationLog[]>([]);
  const [services, setServices] = useState<Service[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [editingChannelId, setEditingChannelId] = useState<number | null>(null);

  // Create form state
  const [name, setName] = useState('');
  const [channelType, setChannelType] = useState<'discord' | 'slack' | 'teams' | 'webhook' | 'email' | 'telegram'>('discord');
  const [webhookUrl, setWebhookUrl] = useState('');
  const [smtpHost, setSmtpHost] = useState('smtp.gmail.com');
  const [smtpPort, setSmtpPort] = useState(587);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [toEmail, setToEmail] = useState('');
  const [botToken, setBotToken] = useState('');
  const [chatId, setChatId] = useState('');
  const [notifyWarn, setNotifyWarn] = useState(true);
  const [notifyCrit, setNotifyCrit] = useState(true);
  const [notifyRec, setNotifyRec] = useState(true);
  const [scopeMode, setScopeMode] = useState<'all' | 'custom'>('all');
  const [selectedServiceIds, setSelectedServiceIds] = useState<number[]>([]);
  const [testResult, setTestResult] = useState<string>('');

  // N1 -> N2 Escalation policy state
  const [escEnabled, setEscEnabled] = useState(false);
  const [escDelay, setEscDelay] = useState(15);
  const [escChannelIds, setEscChannelIds] = useState<number[]>([]);
  const [savingEsc, setSavingEsc] = useState(false);

  // Inline service-scope editor for existing channels
  const [editingScopeChannelId, setEditingScopeChannelId] = useState<number | null>(null);
  const [editScopeMode, setEditScopeMode] = useState<'all' | 'custom'>('all');
  const [editServiceIds, setEditServiceIds] = useState<number[]>([]);
  const [savingScope, setSavingScope] = useState(false);

  const load = async () => {
    const [chs, lg, svcs, esc] = await Promise.all([
      api.listChannels(),
      api.listNotificationLogs(),
      api.listServices(),
      api.getEscalationPolicy().catch(() => ({ enabled: false, delay_minutes: 15, channel_ids: [] })),
    ]);
    setChannels(chs);
    setLogs(lg);
    setServices(svcs);
    setEscEnabled(Boolean(esc.enabled));
    setEscDelay(Number(esc.delay_minutes || 15));
    setEscChannelIds(Array.isArray(esc.channel_ids) ? esc.channel_ids : []);
  };

  useEffect(() => {
    load();
  }, []);

  const servicesByHost = useMemo(() => {
    const map = new Map<string, Service[]>();
    for (const s of services) {
      const key = `${s.host_name || `Host #${s.host_id}`} (${s.host_address || ''})`;
      const arr = map.get(key) || [];
      arr.push(s);
      map.set(key, arr);
    }
    return Array.from(map.entries());
  }, [services]);

  const toggleId = (list: number[], id: number): number[] =>
    list.includes(id) ? list.filter((x) => x !== id) : [...list, id];

  const toggleHostServices = (list: number[], hostSvcs: Service[]): number[] => {
    const ids = hostSvcs.map((s) => s.id);
    const allChecked = ids.length > 0 && ids.every((id) => list.includes(id));
    if (allChecked) return list.filter((id) => !ids.includes(id));
    return Array.from(new Set([...list, ...ids]));
  };

  const startCreateNew = () => {
    setEditingChannelId(null);
    setName('');
    setChannelType('discord');
    setWebhookUrl('');
    setSmtpHost('smtp.gmail.com');
    setSmtpPort(587);
    setUsername('');
    setPassword('');
    setToEmail('');
    setBotToken('');
    setChatId('');
    setNotifyWarn(true);
    setNotifyCrit(true);
    setNotifyRec(true);
    setScopeMode('all');
    setSelectedServiceIds([]);
    setShowForm((v) => !v);
  };

  const startEditChannel = (ch: NotificationChannel) => {
    const cfg = ch.config || {};
    const existingIds = Array.isArray(cfg.service_ids)
      ? (cfg.service_ids as unknown[]).map(Number).filter((n) => !Number.isNaN(n))
      : [];
    setEditingChannelId(ch.id);
    setName(ch.name);
    setChannelType(ch.channel_type);
    setWebhookUrl(String(cfg.webhook_url || ''));
    setSmtpHost(String(cfg.smtp_host || 'smtp.gmail.com'));
    setSmtpPort(Number(cfg.smtp_port || 587));
    setUsername(String(cfg.username || ''));
    setPassword(''); // Leave empty to keep existing password
    setToEmail(String(cfg.to_email || ''));
    setBotToken(''); // Leave empty to keep existing bot token
    setChatId(String(cfg.chat_id || ''));
    setNotifyWarn(Boolean(ch.notify_on_warning));
    setNotifyCrit(Boolean(ch.notify_on_critical));
    setNotifyRec(Boolean(ch.notify_on_recovery));
    setScopeMode(existingIds.length > 0 ? 'custom' : 'all');
    setSelectedServiceIds(existingIds);
    setShowForm(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const serviceFilter = scopeMode === 'custom' ? selectedServiceIds : [];
    const existingCh = editingChannelId ? channels.find((c) => c.id === editingChannelId) : null;
    const prevPassword = String(existingCh?.config?.password || '');

    const config =
      channelType === 'email'
        ? {
            smtp_host: smtpHost,
            smtp_port: smtpPort,
            username,
            password: password.trim() ? password : prevPassword,
            to_email: toEmail,
            use_tls: true,
            service_ids: serviceFilter,
          }
        : channelType === 'telegram'
          ? {
              bot_token: botToken.trim(),
              chat_id: chatId.trim(),
              service_ids: serviceFilter,
            }
          : { webhook_url: webhookUrl, service_ids: serviceFilter };

    if (editingChannelId) {
      await api.updateChannel(editingChannelId, {
        name,
        config,
        notify_on_warning: notifyWarn,
        notify_on_critical: notifyCrit,
        notify_on_recovery: notifyRec,
      });
      setTestResult(`Canal "${name}" modifié avec succès.`);
    } else {
      await api.createChannel({
        name,
        channel_type: channelType,
        enabled: true,
        config,
        notify_on_warning: notifyWarn,
        notify_on_critical: notifyCrit,
        notify_on_recovery: notifyRec,
      });
      setTestResult(`Canal "${name}" créé.`);
    }
    setEditingChannelId(null);
    setName('');
    setWebhookUrl('');
    setPassword('');
    setScopeMode('all');
    setSelectedServiceIds([]);
    setShowForm(false);
    await load();
  };

  const openScopeEditor = (ch: NotificationChannel) => {
    if (editingScopeChannelId === ch.id) {
      setEditingScopeChannelId(null);
      return;
    }
    const existingIds = Array.isArray(ch.config?.service_ids)
      ? (ch.config.service_ids as unknown[]).map(Number).filter((n) => !Number.isNaN(n))
      : [];
    setEditingScopeChannelId(ch.id);
    setEditScopeMode(existingIds.length > 0 ? 'custom' : 'all');
    setEditServiceIds(existingIds);
  };

  const saveChannelScope = async (ch: NotificationChannel) => {
    setSavingScope(true);
    try {
      const nextIds = editScopeMode === 'custom' ? editServiceIds : [];
      await api.updateChannel(ch.id, {
        config: { ...(ch.config || {}), service_ids: nextIds },
      });
      setEditingScopeChannelId(null);
      setTestResult(
        nextIds.length === 0
          ? `Canal "${ch.name}" mis à jour : tous les services sont supervisés.`
          : `Canal "${ch.name}" mis à jour : ${nextIds.length} service(s) sélectionné(s) pour les alertes.`
      );
      await load();
    } finally {
      setSavingScope(false);
    }
  };

  const handleTest = async (ch: NotificationChannel) => {
    setTestResult(`Envoi de test vers "${ch.name}"...`);
    const res = await api.testChannel(ch.id);
    setTestResult(
      res.success
        ? `Succès : notification de test envoyée sur "${ch.name}".`
        : `Échec sur "${ch.name}" : ${res.error}`
    );
    await load();
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-white">Alertes & Canaux de Notification</h1>
          <p className="text-xs text-slate-400">
            Routage automatique des transitions HARD (WARNING / CRITICAL / RECOVERY) vers Discord, Slack, Teams, Webhook ou E-mail SMTP
          </p>
        </div>
        <button
          onClick={startCreateNew}
          className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-sky-500"
        >
          <Plus className="h-4 w-4" /> Nouveau Canal
        </button>
      </div>

      {testResult && (
        <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-4 py-2.5 text-xs text-sky-200">
          {testResult}
        </div>
      )}

      {showForm && (
        <form
          onSubmit={handleCreate}
          className="space-y-3.5 rounded-xl border border-slate-800 bg-slate-900/90 p-5 text-xs"
        >
          <h3 className="text-sm font-semibold text-white">
            {editingChannelId ? `Modifier le canal « ${name} »` : "Configurer un canal d'alerte"}
          </h3>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div>
              <label className="mb-1 block text-slate-400">Nom du canal *</label>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="ex: Discord Astreinte Réseau"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
              />
            </div>
            <div>
              <label className="mb-1 block text-slate-400">Type de connecteur</label>
              <select
                value={channelType}
                onChange={(e) => setChannelType(e.target.value as typeof channelType)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
              >
                <option value="discord">Discord Webhook</option>
                <option value="telegram">Telegram Bot</option>
                <option value="slack">Slack Incoming Webhook</option>
                <option value="teams">Microsoft Teams Webhook</option>
                <option value="webhook">Webhook JSON générique</option>
                <option value="email">E-mail (SMTP)</option>
              </select>
            </div>
          </div>

          {channelType === 'email' ? (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <div>
                <label className="mb-1 block text-slate-400">Serveur SMTP *</label>
                <input
                  required
                  value={smtpHost}
                  onChange={(e) => setSmtpHost(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-slate-400">Port SMTP</label>
                <input
                  type="number"
                  value={smtpPort}
                  onChange={(e) => setSmtpPort(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-slate-400">Destinataire (To) *</label>
                <input
                  required
                  type="email"
                  value={toEmail}
                  onChange={(e) => setToEmail(e.target.value)}
                  placeholder="noc@entreprise.fr"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-slate-400">Utilisateur SMTP (ex: ton.email@gmail.com)</label>
                <input
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="ton.email@gmail.com"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-slate-400">
                  {editingChannelId
                    ? 'Mot de passe (laisser vide pour conserver)'
                    : 'Mot de passe (ou App Password 16 car.)'}
                </label>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="xxxx xxxx xxxx xxxx"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
                />
              </div>
              <div className="md:col-span-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
                <strong>Astuce Gmail :</strong> utilise <code className="font-mono">smtp.gmail.com</code> (port{' '}
                <code className="font-mono">587</code> ou <code className="font-mono">465</code>), ton adresse Gmail complète en{' '}
                <em>Utilisateur SMTP</em> et un <strong>Mot de passe d'application Google</strong> (16 caractères, généré dans
                Sécurité du compte Google → Validation en 2 étapes → Mots de passe des applications).
              </div>
            </div>
          ) : channelType === 'telegram' ? (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div>
                <label className="mb-1 block text-slate-400">
                  {editingChannelId
                    ? 'Bot Token Telegram (laisser vide pour conserver)'
                    : 'Bot Token Telegram *'}
                </label>
                <input
                  required={!editingChannelId}
                  type="password"
                  value={botToken}
                  onChange={(e) => setBotToken(e.target.value)}
                  placeholder="123456789:ABCdefGHIjklMNO..."
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100 outline-none focus:border-sky-500"
                />
              </div>
              <div>
                <label className="mb-1 block text-slate-400">Chat ID (utilisateur ou groupe) *</label>
                <input
                  required
                  value={chatId}
                  onChange={(e) => setChatId(e.target.value)}
                  placeholder="ex: 123456789 ou -1001234567890"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100 outline-none focus:border-sky-500"
                />
              </div>
              <div className="md:col-span-2 rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-[11px] text-sky-200">
                <strong>Astuce Telegram :</strong> crée un bot en 30 secondes via{' '}
                <code className="font-mono">@BotFather</code> pour obtenir le <em>Bot Token</em>, puis récupère ton{' '}
                <em>Chat ID</em> avec <code className="font-mono">@userinfobot</code> (pense à envoyer{' '}
                <code className="font-mono">/start</code> à ton bot).
              </div>
            </div>
          ) : (
            <div>
              <label className="mb-1 block text-slate-400">URL du Webhook *</label>
              <input
                required
                type="url"
                value={webhookUrl}
                onChange={(e) => setWebhookUrl(e.target.value)}
                placeholder="https://discord.com/api/webhooks/..."
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100 outline-none focus:border-sky-500"
              />
            </div>
          )}

          <div className="flex flex-wrap items-center gap-4 text-slate-300">
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={notifyWarn} onChange={(e) => setNotifyWarn(e.target.checked)} />
              WARNING
            </label>
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={notifyCrit} onChange={(e) => setNotifyCrit(e.target.checked)} />
              CRITICAL
            </label>
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={notifyRec} onChange={(e) => setNotifyRec(e.target.checked)} />
              RECOVERY (OK)
            </label>
          </div>

          {/* Service selection scope */}
          <div className="space-y-2.5 rounded-lg border border-slate-800 bg-slate-950/60 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-slate-200">
                Services concernés par les alertes
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setScopeMode('all')}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-medium ${
                    scopeMode === 'all'
                      ? 'bg-sky-600 text-white'
                      : 'border border-slate-700 bg-slate-900 text-slate-400 hover:text-white'
                  }`}
                >
                  Tous les services
                </button>
                <button
                  type="button"
                  onClick={() => setScopeMode('custom')}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-medium ${
                    scopeMode === 'custom'
                      ? 'bg-sky-600 text-white'
                      : 'border border-slate-700 bg-slate-900 text-slate-400 hover:text-white'
                  }`}
                >
                  Sélectionner ({selectedServiceIds.length})
                </button>
              </div>
            </div>

            {scopeMode === 'custom' && (
              <div className="space-y-2">
                <div className="flex flex-wrap gap-1.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedServiceIds(
                        services.filter((s) => s.check_type === 'ping').map((s) => s.id)
                      )
                    }
                    className="rounded border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-emerald-300 hover:bg-emerald-500/20"
                  >
                    Uniquement Ping
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedServiceIds(services.map((s) => s.id))}
                    className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-slate-300 hover:text-white"
                  >
                    Tout cocher
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedServiceIds([])}
                    className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-slate-400 hover:text-white"
                  >
                    Tout décocher
                  </button>
                </div>

                <div className="max-h-48 space-y-2 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950 p-2.5">
                  {servicesByHost.map(([hostLabel, svcs]) => {
                    const allHostChecked =
                      svcs.length > 0 && svcs.every((s) => selectedServiceIds.includes(s.id));
                    return (
                    <div key={hostLabel} className="space-y-1">
                      <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-bold text-sky-300">
                        <input
                          type="checkbox"
                          checked={allHostChecked}
                          onChange={() =>
                            setSelectedServiceIds((prev) => toggleHostServices(prev, svcs))
                          }
                        />
                        <span>{hostLabel}</span>
                      </label>
                      <div className="flex flex-wrap gap-2 pl-4">
                        {svcs.map((s) => (
                          <label
                            key={s.id}
                            className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-slate-800 bg-slate-900 px-2 py-1 text-[11px] text-slate-200 hover:border-sky-500/40"
                          >
                            <input
                              type="checkbox"
                              checked={selectedServiceIds.includes(s.id)}
                              onChange={() =>
                                setSelectedServiceIds((prev) => toggleId(prev, s.id))
                              }
                            />
                            <span className="font-mono">{s.name}</span>
                            <span className="text-[9px] uppercase text-slate-500">
                              {s.check_type}
                            </span>
                          </label>
                        ))}
                      </div>
                    </div>
                    );
                  })}
                  {services.length === 0 && (
                    <p className="text-[11px] text-slate-500">Aucun service disponible.</p>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="rounded-lg border border-slate-700 px-3 py-1.5 text-slate-300"
            >
              Annuler
            </button>
            <button
              type="submit"
              className="rounded-lg bg-sky-600 px-4 py-1.5 font-semibold text-white hover:bg-sky-500"
            >
              Enregistrer le canal
            </button>
          </div>
        </form>
      )}

      {/* Configured Channels */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {channels.map((ch) => {
          const filteredIds = Array.isArray(ch.config?.service_ids)
            ? (ch.config.service_ids as unknown[]).map(Number).filter((n) => !Number.isNaN(n))
            : [];
          const isEditingScope = editingScopeChannelId === ch.id;
          return (
          <div
            key={ch.id}
            className="flex flex-col justify-between rounded-xl border border-slate-800 bg-slate-900/80 p-4 text-xs"
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {ch.channel_type === 'email' ? (
                    <Mail className="h-4 w-4 text-sky-400" />
                  ) : (
                    <Webhook className="h-4 w-4 text-indigo-400" />
                  )}
                  <h3 className="text-sm font-bold text-white">{ch.name}</h3>
                </div>
                <span className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 font-mono text-[10px] uppercase text-slate-300">
                  {ch.channel_type}
                </span>
              </div>

              <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[10px]">
                {ch.notify_on_critical ? (
                  <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-rose-400">CRITICAL</span>
                ) : null}
                {ch.notify_on_warning ? (
                  <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-amber-400">WARNING</span>
                ) : null}
                {ch.notify_on_recovery ? (
                  <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-emerald-400">RECOVERY</span>
                ) : null}
                <button
                  type="button"
                  onClick={() => startEditChannel(ch)}
                  title="Modifier ce canal (SMTP, destinataire, Webhook, niveaux)"
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:border-amber-500/40 hover:text-amber-300"
                >
                  <Pencil className="h-3 w-3" /> Éditer
                </button>
                <button
                  type="button"
                  onClick={() => openScopeEditor(ch)}
                  title="Cliquer pour choisir les services à notifier"
                  className="rounded border border-sky-500/35 bg-sky-500/10 px-2 py-0.5 text-sky-300 hover:bg-sky-500/20"
                >
                  {filteredIds.length === 0
                    ? 'Tous les services (cliquer pour filtrer)'
                    : `${filteredIds.length} service(s) sélectionné(s)`}
                </button>
              </div>

              {isEditingScope && (
                <div className="mt-3 space-y-2.5 rounded-lg border border-sky-500/35 bg-slate-950/90 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-sky-300">
                      Services supervisés par « {ch.name} »
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setEditScopeMode('all')}
                        className={`rounded px-2 py-0.5 text-[10px] font-medium ${
                          editScopeMode === 'all'
                            ? 'bg-sky-600 text-white'
                            : 'border border-slate-700 bg-slate-900 text-slate-400'
                        }`}
                      >
                        Tous
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditScopeMode('custom')}
                        className={`rounded px-2 py-0.5 text-[10px] font-medium ${
                          editScopeMode === 'custom'
                            ? 'bg-sky-600 text-white'
                            : 'border border-slate-700 bg-slate-900 text-slate-400'
                        }`}
                      >
                        Personnalisé ({editServiceIds.length})
                      </button>
                    </div>
                  </div>

                  {editScopeMode === 'custom' && (
                    <>
                      <div className="flex flex-wrap gap-1.5 text-[10px]">
                        <button
                          type="button"
                          onClick={() =>
                            setEditServiceIds(
                              services.filter((s) => s.check_type === 'ping').map((s) => s.id)
                            )
                          }
                          className="rounded border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-emerald-300"
                        >
                          Uniquement Ping
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditServiceIds(services.map((s) => s.id))}
                          className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-slate-300"
                        >
                          Tout cocher
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditServiceIds([])}
                          className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-slate-400"
                        >
                          Tout décocher
                        </button>
                      </div>
                      <div className="max-h-48 space-y-2 overflow-y-auto rounded border border-slate-800 bg-slate-900/70 p-2">
                        {servicesByHost.map(([hostLabel, svcs]) => {
                          const allHostChecked =
                            svcs.length > 0 && svcs.every((s) => editServiceIds.includes(s.id));
                          return (
                          <div key={hostLabel} className="space-y-1">
                            <label className="inline-flex cursor-pointer items-center gap-1.5 text-[10px] font-bold text-sky-300">
                              <input
                                type="checkbox"
                                checked={allHostChecked}
                                onChange={() =>
                                  setEditServiceIds((prev) => toggleHostServices(prev, svcs))
                                }
                              />
                              <span>{hostLabel}</span>
                            </label>
                            <div className="flex flex-wrap gap-1.5 pl-4">
                              {svcs.map((s) => (
                                <label
                                  key={s.id}
                                  className="inline-flex cursor-pointer items-center gap-1 rounded border border-slate-800 bg-slate-950 px-1.5 py-0.5 text-[10px] text-slate-200 hover:border-sky-500/40"
                                >
                                  <input
                                    type="checkbox"
                                    checked={editServiceIds.includes(s.id)}
                                    onChange={() =>
                                      setEditServiceIds((prev) => toggleId(prev, s.id))
                                    }
                                  />
                                  <span className="font-mono">{s.name}</span>
                                </label>
                              ))}
                            </div>
                          </div>
                          );
                        })}
                      </div>
                    </>
                  )}

                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingScopeChannelId(null)}
                      className="rounded border border-slate-700 px-2.5 py-1 text-[11px] text-slate-400 hover:text-white"
                    >
                      Annuler
                    </button>
                    <button
                      type="button"
                      disabled={savingScope}
                      onClick={() => saveChannelScope(ch)}
                      className="inline-flex items-center gap-1 rounded bg-emerald-600 px-3 py-1 text-[11px] font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                    >
                      <Save className="h-3 w-3" /> Enregistrer
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="mt-4 flex items-center justify-between border-t border-slate-800 pt-3">
              <label className="flex items-center gap-2 text-slate-300">
                <input
                  type="checkbox"
                  checked={Boolean(ch.enabled)}
                  onChange={async (e) => {
                    await api.updateChannel(ch.id, { enabled: e.target.checked });
                    await load();
                  }}
                />
                <span>{ch.enabled ? 'Actif' : 'Désactivé'}</span>
              </label>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => startEditChannel(ch)}
                  title="Modifier ce canal (SMTP, destinataire, Webhook, niveaux)"
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:border-amber-500/40 hover:text-amber-300"
                >
                  <Pencil className="h-3 w-3" /> Éditer
                </button>
                <button
                  type="button"
                  onClick={() => openScopeEditor(ch)}
                  title="Choisir quels services envoient des alertes sur ce canal"
                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium ${
                    isEditingScope
                      ? 'border-emerald-500/50 bg-emerald-500/20 text-emerald-300'
                      : 'border-slate-700 bg-slate-800 text-slate-200 hover:border-sky-500/40 hover:text-sky-300'
                  }`}
                >
                  <Filter className="h-3 w-3" /> Services
                </button>
                <button
                  onClick={() => handleTest(ch)}
                  className="inline-flex items-center gap-1 rounded-lg border border-sky-500/40 bg-sky-500/15 px-2.5 py-1 text-[11px] font-medium text-sky-300 hover:bg-sky-500/25"
                >
                  <Send className="h-3 w-3" /> Tester
                </button>
                <button
                  onClick={async () => {
                    await api.deleteChannel(ch.id);
                    await load();
                  }}
                  className="rounded-lg border border-slate-800 p-1.5 text-rose-400 hover:bg-rose-500/15"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
          );
        })}
      </div>

      {/* N1 -> N2 Incident Escalation Policy */}
      <div className="rounded-xl border border-amber-500/30 bg-slate-900/80 p-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-white">Escalade automatique d'incidents (Niveau 1 → Niveau 2)</h2>
            <p className="text-[11px] text-slate-400">
              Si un incident CRITICAL / DOWN reste non acquitté au-delà du délai, une alerte prioritaire [ESCALADE N2] est envoyée aux canaux ci-dessous.
            </p>
          </div>
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-semibold text-slate-200">
            <input
              type="checkbox"
              checked={escEnabled}
              onChange={(e) => setEscEnabled(e.target.checked)}
            />
            {escEnabled ? 'Activée' : 'Désactivée'}
          </label>
        </div>

        <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-3">
          <div>
            <label className="mb-1 block text-slate-400">Délai avant escalade (minutes)</label>
            <input
              type="number"
              min={1}
              max={1440}
              value={escDelay}
              onChange={(e) => setEscDelay(Math.max(1, Number(e.target.value) || 15))}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-slate-100"
            />
          </div>
          <div className="md:col-span-2">
            <label className="mb-1 block text-slate-400">Canaux destinataires Niveau 2</label>
            <div className="flex flex-wrap gap-2">
              {channels.map((ch) => (
                <label
                  key={ch.id}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-[11px] text-slate-200 hover:border-amber-500/50"
                >
                  <input
                    type="checkbox"
                    checked={escChannelIds.includes(ch.id)}
                    onChange={() => setEscChannelIds((prev) => toggleId(prev, ch.id))}
                  />
                  <span>{ch.name}</span>
                  <span className="text-[9px] uppercase text-slate-500">({ch.channel_type})</span>
                </label>
              ))}
              {channels.length === 0 && (
                <span className="text-[11px] text-slate-500">Crée d'abord au moins un canal ci-dessus.</span>
              )}
            </div>
          </div>
        </div>

        <div className="mt-3 flex justify-end">
          <button
            type="button"
            disabled={savingEsc}
            onClick={async () => {
              setSavingEsc(true);
              try {
                await api.saveEscalationPolicy({
                  enabled: escEnabled,
                  delay_minutes: escDelay,
                  channel_ids: escChannelIds,
                });
                setTestResult(
                  escEnabled
                    ? `Escalade N1 → N2 activée (${escDelay} min vers ${escChannelIds.length} canal/canaux).`
                    : 'Escalade N1 → N2 désactivée.'
                );
              } finally {
                setSavingEsc(false);
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3.5 py-1.5 font-semibold text-white hover:bg-amber-500 disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" /> {savingEsc ? 'Enregistrement...' : "Enregistrer l'escalade"}
          </button>
        </div>
      </div>

      {/* Delivery Logs */}
      <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/75">
        <div className="flex items-center gap-2 border-b border-slate-800 px-4 py-3 text-sm font-semibold text-white">
          <Bell className="h-4 w-4 text-sky-400" /> Historique des envois ({logs.length})
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 bg-slate-950/70 text-[11px] uppercase text-slate-400">
                <th className="px-4 py-2.5">Date</th>
                <th className="px-3 py-2.5">Canal</th>
                <th className="px-3 py-2.5">Sévérité</th>
                <th className="px-4 py-2.5">Ressource & Message</th>
                <th className="px-4 py-2.5">Livraison</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {logs.map((l) => (
                <tr key={l.id}>
                  <td className="whitespace-nowrap px-4 py-2.5 font-mono text-[11px] text-slate-400">
                    {formatLocalTime(l.sent_at)}
                  </td>
                  <td className="px-3 py-2.5 font-medium text-slate-200">{l.channel_name}</td>
                  <td className="px-3 py-2.5">
                    <StatusBadge status={l.severity} compact />
                  </td>
                  <td className="px-4 py-2.5">
                    <div className="font-semibold text-slate-200">
                      {l.host_name} {l.service_name ? `/ ${l.service_name}` : ''}
                    </div>
                    <div className="text-[11px] text-slate-400">{l.message}</div>
                  </td>
                  <td className="px-4 py-2.5">
                    {l.success ? (
                      <span className="inline-flex items-center gap-1 text-emerald-400">
                        <CheckCircle2 className="h-3.5 w-3.5" /> Envoyé
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-rose-400" title={l.error_detail}>
                        <XCircle className="h-3.5 w-3.5" /> {l.error_detail || 'Erreur'}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
              {logs.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-slate-500">
                    Aucune notification envoyée pour le moment. Cliquez sur « Tester » sur un canal pour vérifier l’intégration.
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
