import React, { useEffect, useState } from 'react';
import { Bell, CheckCircle2, Mail, Plus, Send, Trash2, Webhook, XCircle } from 'lucide-react';
import { api } from '../api';
import type { NotificationChannel, NotificationLog } from '../types';
import { formatLocalTime, StatusBadge } from '../components/StatusBadge';

export const NotificationsPage: React.FC = () => {
  const [channels, setChannels] = useState<NotificationChannel[]>([]);
  const [logs, setLogs] = useState<NotificationLog[]>([]);
  const [showForm, setShowForm] = useState(false);

  // Create form state
  const [name, setName] = useState('');
  const [channelType, setChannelType] = useState<'discord' | 'slack' | 'teams' | 'webhook' | 'email'>('discord');
  const [webhookUrl, setWebhookUrl] = useState('');
  const [smtpHost, setSmtpHost] = useState('smtp.gmail.com');
  const [smtpPort, setSmtpPort] = useState(587);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [toEmail, setToEmail] = useState('');
  const [notifyWarn, setNotifyWarn] = useState(true);
  const [notifyCrit, setNotifyCrit] = useState(true);
  const [notifyRec, setNotifyRec] = useState(true);
  const [testResult, setTestResult] = useState<string>('');

  const load = async () => {
    const [chs, lg] = await Promise.all([api.listChannels(), api.listNotificationLogs()]);
    setChannels(chs);
    setLogs(lg);
  };

  useEffect(() => {
    load();
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const config =
      channelType === 'email'
        ? { smtp_host: smtpHost, smtp_port: smtpPort, username, password, to_email: toEmail, use_tls: true }
        : { webhook_url: webhookUrl };

    await api.createChannel({
      name,
      channel_type: channelType,
      enabled: true,
      config,
      notify_on_warning: notifyWarn,
      notify_on_critical: notifyCrit,
      notify_on_recovery: notifyRec,
    });
    setName('');
    setWebhookUrl('');
    setShowForm(false);
    await load();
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
          onClick={() => setShowForm((v) => !v)}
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
          <h3 className="text-sm font-semibold text-white">Configurer un canal d'alerte</h3>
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
                <label className="mb-1 block text-slate-400">Mot de passe (ou App Password 16 car.)</label>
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
        {channels.map((ch) => (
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

              <div className="mt-2.5 flex flex-wrap gap-1.5 text-[10px]">
                {ch.notify_on_critical ? (
                  <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-rose-400">CRITICAL</span>
                ) : null}
                {ch.notify_on_warning ? (
                  <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-amber-400">WARNING</span>
                ) : null}
                {ch.notify_on_recovery ? (
                  <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-emerald-400">RECOVERY</span>
                ) : null}
              </div>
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
        ))}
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
