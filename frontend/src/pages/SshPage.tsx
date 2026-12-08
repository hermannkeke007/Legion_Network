import React, { useEffect, useRef, useState } from 'react';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal as XTerm } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import {
  ClipboardPaste,
  Copy,
  ExternalLink,
  Plug,
  PlugZap,
  Terminal as TerminalIcon,
  Trash2,
} from 'lucide-react';
import { api } from '../api';
import type { Host, SshCredential } from '../types';
import {
  attachTerminalClipboard,
  copyTerminalSelection,
  handleTerminalContextMenu,
  pasteIntoTerminal,
} from '../utils/terminalClipboard';

interface SshPageProps {
  hosts: Host[];
  initialHostAddress?: string;
  autoConnectSeq?: number;
}

const CISCO_QUICK_CMDS = [
  { label: 'show ip int brief', cmd: 'show ip interface brief\r' },
  { label: 'show version', cmd: 'show version\r' },
  { label: 'show running-config', cmd: 'show running-config\r' },
  { label: 'show ip route', cmd: 'show ip route\r' },
  { label: 'show cdp neighbors', cmd: 'show cdp neighbors\r' },
  { label: 'terminal length 0', cmd: 'terminal length 0\r' },
];

const LINUX_QUICK_CMDS = [
  { label: 'ip a', cmd: 'ip a\r' },
  { label: 'ss -tulpn', cmd: 'ss -tulpn\r' },
  { label: 'uptime', cmd: 'uptime\r' },
  { label: 'df -h', cmd: 'df -h\r' },
  { label: 'free -h', cmd: 'free -h\r' },
];

export const SshPage: React.FC<SshPageProps> = ({
  hosts,
  initialHostAddress,
  autoConnectSeq = 0,
}) => {
  const [host, setHost] = useState(initialHostAddress || hosts[0]?.address || '');
  const [port, setPort] = useState(22);
  const [credentialId, setCredentialId] = useState<number>(0);
  const [credentials, setCredentials] = useState<SshCredential[]>([]);
  const [credsLoaded, setCredsLoaded] = useState(false);
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [legacyCisco, setLegacyCisco] = useState(true);
  const [status, setStatus] = useState<'idle' | 'connecting' | 'connected' | 'error'>('idle');
  const [statusMsg, setStatusMsg] = useState('Prêt — entre l’IP du routeur/serveur et tes identifiants SSH.');
  const [puttyAvailable, setPuttyAvailable] = useState(false);
  const [cmdSet, setCmdSet] = useState<'cisco' | 'linux'>('cisco');
  const [clipFeedback, setClipFeedback] = useState('');
  const lastAutoConnectSeqRef = useRef<number>(0);
  const clipTimerRef = useRef<number | null>(null);

  const showClipFeedback = (msg: string) => {
    setClipFeedback(msg);
    if (clipTimerRef.current) window.clearTimeout(clipTimerRef.current);
    clipTimerRef.current = window.setTimeout(() => setClipFeedback(''), 1800);
  };

  const containerRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<XTerm | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    if (initialHostAddress) {
      setHost(initialHostAddress);
      const matchedHost = hosts.find((h) => h.address === initialHostAddress);
      if (matchedHost?.ssh_credential_id) {
        setCredentialId(matchedHost.ssh_credential_id);
        const found = credentials.find((c) => c.id === matchedHost.ssh_credential_id);
        if (found) {
          setUsername(found.username);
          setPort(found.port);
          setPassword('');
        }
      }
    }
  }, [initialHostAddress, hosts, credentials]);

  useEffect(() => {
    api.getSshClients().then((c) => setPuttyAvailable(c.putty_available)).catch(() => {});
    api
      .listSshCredentials()
      .then((list) => {
        setCredentials(list);
        setCredsLoaded(true);
      })
      .catch(() => setCredsLoaded(true));
  }, []);

  // Initialize xterm.js once
  useEffect(() => {
    if (!containerRef.current) return;

    const term = new XTerm({
      cursorBlink: true,
      fontSize: 13,
      fontFamily: 'Consolas, "Cascadia Code", "Fira Code", ui-monospace, monospace',
      theme: {
        background: '#020617',
        foreground: '#e2e8f0',
        cursor: '#38bdf8',
        selectionBackground: '#0ea5e955',
        black: '#0f172a',
        red: '#f43f5e',
        green: '#10b981',
        yellow: '#f59e0b',
        blue: '#38bdf8',
        magenta: '#d946ef',
        cyan: '#22d3ee',
        white: '#f8fafc',
      },
      scrollback: 3000,
    });

    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(containerRef.current);
    fit.fit();

    term.writeln('\x1b[1;36mLegion_Network — Console SSH Intégrée\x1b[0m');
    term.writeln('\x1b[90mCompatible Cisco IOS / IOS-XE, EVE-NG, MikroTik, FortiGate & Linux.\x1b[0m');
    term.writeln('\x1b[90mRenseigne l’adresse IP, le port et tes identifiants ci-dessus puis clique sur Connecter.\x1b[0m\r\n');

    const detachClipboard = attachTerminalClipboard(term, showClipFeedback);

    term.onData((data) => {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'input', data }));
      }
    });

    const onResize = () => {
      try {
        fit.fit();
        const ws = wsRef.current;
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }));
        }
      } catch {
        // ignore resize errors when hidden
      }
    };
    window.addEventListener('resize', onResize);

    termRef.current = term;
    fitRef.current = fit;

    return () => {
      detachClipboard();
      if (clipTimerRef.current) window.clearTimeout(clipTimerRef.current);
      window.removeEventListener('resize', onResize);
      wsRef.current?.close();
      term.dispose();
    };
  }, []);

  const disconnect = () => {
    if (wsRef.current) {
      try {
        if (wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({ type: 'disconnect' }));
        }
        wsRef.current.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
    }
    setStatus('idle');
    setStatusMsg('Session SSH déconnectée.');
  };

  const startConnection = (params: {
    targetHost: string;
    targetPort: number;
    targetCredId: number;
    targetUser: string;
    targetPass: string;
  }) => {
    if (!params.targetHost.trim() || !params.targetUser.trim()) return;
    disconnect();

    const term = termRef.current;
    const fit = fitRef.current;
    if (fit) fit.fit();

    setStatus('connecting');
    setStatusMsg(`Connexion SSH à ${params.targetUser}@${params.targetHost}:${params.targetPort}...`);
    term?.writeln(
      `\x1b[36m>>> Connexion SSH à ${params.targetUser}@${params.targetHost}:${params.targetPort}...\x1b[0m`
    );

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const token = localStorage.getItem('legion_auth_token') || '';
    const qs = token ? `?token=${encodeURIComponent(token)}` : '';
    const ws = new WebSocket(`${proto}//${window.location.host}/ws/ssh${qs}`);
    wsRef.current = ws;

    ws.onopen = () => {
      ws.send(
        JSON.stringify({
          type: 'connect',
          host: params.targetHost.trim(),
          port: Number(params.targetPort),
          credential_id: params.targetCredId || null,
          username: params.targetUser.trim(),
          password: params.targetPass,
          legacy_cisco: legacyCisco,
          cols: term?.cols || 110,
          rows: term?.rows || 32,
        })
      );
    };

    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'output') {
          term?.write(msg.data);
        } else if (msg.type === 'connected') {
          setStatus('connected');
          setStatusMsg(`Connecté à ${msg.username}@${msg.host}:${msg.port}`);
          term?.writeln(
            `\x1b[32m✔ Session établie (${msg.username}@${msg.host}:${msg.port})\x1b[0m\r\n`
          );
          term?.focus();
        } else if (msg.type === 'error') {
          setStatus('error');
          setStatusMsg(msg.message || 'Erreur SSH');
          term?.writeln(`\r\n\x1b[31m✖ ${msg.message}\x1b[0m\r\n`);
        } else if (msg.type === 'disconnected') {
          setStatus('idle');
          setStatusMsg(msg.message || 'Déconnecté');
          term?.writeln(`\r\n\x1b[33m● ${msg.message}\x1b[0m\r\n`);
        }
      } catch {
        // ignore malformed frames
      }
    };

    ws.onclose = () => {
      setStatus((prev) => (prev === 'error' ? 'error' : 'idle'));
      wsRef.current = null;
    };
  };

  // Auto-connect when arriving from a Topology double-click if the host has a saved SSH credential!
  useEffect(() => {
    if (
      !autoConnectSeq ||
      autoConnectSeq === lastAutoConnectSeqRef.current ||
      !credsLoaded ||
      !initialHostAddress
    ) {
      return;
    }
    const matchedHost = hosts.find((h) => h.address === initialHostAddress);
    if (matchedHost?.ssh_credential_id) {
      const cred = credentials.find((c) => c.id === matchedHost.ssh_credential_id);
      if (cred) {
        lastAutoConnectSeqRef.current = autoConnectSeq;
        setHost(initialHostAddress);
        setCredentialId(cred.id);
        setUsername(cred.username);
        setPort(cred.port);
        setPassword('');
        const t = setTimeout(() => {
          startConnection({
            targetHost: initialHostAddress,
            targetPort: cred.port,
            targetCredId: cred.id,
            targetUser: cred.username,
            targetPass: '',
          });
        }, 120);
        return () => clearTimeout(t);
      }
    }
    lastAutoConnectSeqRef.current = autoConnectSeq;
  }, [autoConnectSeq, credsLoaded, initialHostAddress, hosts, credentials]);

  const connect = (e: React.FormEvent) => {
    e.preventDefault();
    startConnection({
      targetHost: host,
      targetPort: port,
      targetCredId: credentialId,
      targetUser: username,
      targetPass: password,
    });
  };

  const sendQuickCmd = (cmd: string) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'input', data: cmd }));
      termRef.current?.focus();
    }
  };

  const handleLaunchExternal = async (client: 'putty' | 'openssh') => {
    if (!host.trim()) return;
    try {
      const res = await api.launchExternalSsh({
        host: host.trim(),
        port: Number(port),
        username: username.trim(),
        client,
      });
      setStatusMsg(`Client externe ${res.client.toUpperCase()} lancé vers ${res.target}:${res.port}.`);
    } catch (err) {
      setStatus('error');
      setStatusMsg(err instanceof Error ? err.message : 'Impossible de lancer le client SSH externe');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-white">Console SSH — Routeurs, Switchs & Serveurs</h1>
          <p className="text-xs text-slate-400">
            Accès terminal SSH interactif intégré dans Legion_Network ou ouverture 1 clic dans PuTTY / OpenSSH
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs">
          <button
            type="button"
            onClick={() => handleLaunchExternal(puttyAvailable ? 'putty' : 'openssh')}
            disabled={!host.trim()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/15 px-3 py-1.5 font-semibold text-sky-300 transition hover:bg-sky-500/25 disabled:opacity-40"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            {puttyAvailable ? 'Ouvrir dans PuTTY' : 'Ouvrir dans Terminal SSH'}
          </button>
        </div>
      </div>

      {/* SSH Connection Bar */}
      <form
        onSubmit={connect}
        className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/80 p-4 text-xs"
      >
        <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
          {hosts.length > 0 && (
            <div className="md:col-span-2">
              <label className="mb-1 block text-slate-400">Hôte supervisé</label>
              <select
                value={hosts.some((h) => h.address === host) ? host : ''}
                onChange={(e) => {
                  const addr = e.target.value;
                  if (addr) {
                    setHost(addr);
                    const matchedHost = hosts.find((h) => h.address === addr);
                    if (matchedHost?.ssh_credential_id) {
                      setCredentialId(matchedHost.ssh_credential_id);
                      const cred = credentials.find((c) => c.id === matchedHost.ssh_credential_id);
                      if (cred) {
                        setUsername(cred.username);
                        setPort(cred.port);
                        setPassword('');
                      }
                    }
                  }
                }}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-slate-100 outline-none"
              >
                <option value="">-- IP libre --</option>
                {hosts.map((h) => (
                  <option key={h.id} value={h.address}>
                    {h.name} ({h.address})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className={hosts.length > 0 ? 'md:col-span-3' : 'md:col-span-4'}>
            <label className="mb-1 block text-slate-400">IP / Nom d'hôte *</label>
            <input
              required
              value={host}
              onChange={(e) => setHost(e.target.value)}
              placeholder="ex: 192.168.1.1"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100 outline-none focus:border-sky-500"
            />
          </div>

          <div className="md:col-span-1">
            <label className="mb-1 block text-slate-400">Port</label>
            <input
              type="number"
              min={1}
              max={65535}
              value={port}
              onChange={(e) => setPort(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-2 font-mono text-slate-100 outline-none focus:border-sky-500"
            />
          </div>

          <div className="md:col-span-2">
            <label className="mb-1 block text-slate-400">Profil Coffre SSH</label>
            <select
              value={credentialId}
              onChange={(e) => {
                const id = Number(e.target.value);
                setCredentialId(id);
                const found = credentials.find((c) => c.id === id);
                if (found) {
                  setUsername(found.username);
                  setPort(found.port);
                  setPassword('');
                }
              }}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-slate-100 outline-none focus:border-emerald-500"
            >
              <option value={0}>Saisie manuelle</option>
              {credentials.map((c) => (
                <option key={c.id} value={c.id}>
                  🔒 {c.name} ({c.username})
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2">
            <label className="mb-1 block text-slate-400">Utilisateur *</label>
            <input
              required
              disabled={credentialId !== 0}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="admin / cisco / root"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100 outline-none focus:border-sky-500 disabled:opacity-60"
            />
          </div>

          <div className="md:col-span-2">
            <label className="mb-1 block text-slate-400">
              {credentialId ? 'Mot de passe (Coffre)' : 'Mot de passe'}
            </label>
            <input
              type="password"
              disabled={credentialId !== 0}
              value={credentialId ? '••••••••' : password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500 disabled:opacity-60"
            />
          </div>

          <div className="md:col-span-2 flex items-end gap-2">
            {status === 'connected' ? (
              <button
                type="button"
                onClick={disconnect}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-rose-600 px-3 py-2 font-semibold text-white hover:bg-rose-500"
              >
                <PlugZap className="h-3.5 w-3.5" /> Déconnecter
              </button>
            ) : (
              <button
                type="submit"
                disabled={status === 'connecting'}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                <Plug className="h-3.5 w-3.5" />
                {status === 'connecting' ? 'Connexion...' : 'Connecter'}
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <label className="flex items-center gap-2 text-slate-300">
            <input
              type="checkbox"
              checked={legacyCisco}
              onChange={(e) => setLegacyCisco(e.target.checked)}
            />
            <span>Mode compatibilité Cisco IOS / anciens routeurs (algorithmes SSH hérités)</span>
          </label>
          <span
            className={`font-mono text-[11px] ${
              status === 'connected'
                ? 'text-emerald-400'
                : status === 'error'
                ? 'text-rose-400'
                : 'text-slate-400'
            }`}
          >
            {statusMsg}
          </span>
        </div>
      </form>

      {/* Quick Commands Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/75 px-3.5 py-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <TerminalIcon className="mr-1 h-3.5 w-3.5 text-sky-400" />
          <div className="mr-2 flex rounded-md border border-slate-700 bg-slate-950 p-0.5 text-[10px]">
            <button
              type="button"
              onClick={() => setCmdSet('cisco')}
              className={`rounded px-2 py-0.5 font-semibold ${
                cmdSet === 'cisco' ? 'bg-sky-600 text-white' : 'text-slate-400'
              }`}
            >
              Cisco IOS
            </button>
            <button
              type="button"
              onClick={() => setCmdSet('linux')}
              className={`rounded px-2 py-0.5 font-semibold ${
                cmdSet === 'linux' ? 'bg-sky-600 text-white' : 'text-slate-400'
              }`}
            >
              Linux
            </button>
          </div>
          {(cmdSet === 'cisco' ? CISCO_QUICK_CMDS : LINUX_QUICK_CMDS).map((c) => (
            <button
              key={c.label}
              type="button"
              disabled={status !== 'connected'}
              onClick={() => sendQuickCmd(c.cmd)}
              className="rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-[11px] text-slate-200 transition hover:border-sky-500/50 hover:text-sky-300 disabled:opacity-40"
            >
              {c.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5">
          {clipFeedback && (
            <span className="rounded bg-emerald-500/20 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">
              {clipFeedback}
            </span>
          )}
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => void copyTerminalSelection(termRef.current, showClipFeedback, false)}
            title="Copier la sélection (Ctrl+C ou Clic droit avec sélection)"
            className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-200 hover:border-emerald-500/50 hover:text-emerald-300"
          >
            <Copy className="h-3 w-3" /> Copier
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => void pasteIntoTerminal(termRef.current, showClipFeedback)}
            title="Coller dans le terminal (Ctrl+V ou Clic droit)"
            className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-200 hover:border-sky-500/50 hover:text-sky-300"
          >
            <ClipboardPaste className="h-3 w-3" /> Coller
          </button>
          <button
            type="button"
            onClick={() => termRef.current?.clear()}
            title="Effacer l'écran du terminal"
            className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-300 hover:text-white"
          >
            <Trash2 className="h-3 w-3" /> Effacer
          </button>
        </div>
      </div>

      {/* xterm.js Interactive Terminal Container (always dark console for authentic CLI readability) */}
      <div
        onContextMenu={(e) => handleTerminalContextMenu(e, termRef.current, showClipFeedback)}
        className="overflow-hidden rounded-xl border border-slate-800 bg-[#020617] p-2 shadow-xl"
      >
        <div ref={containerRef} className="h-[460px] w-full" />
      </div>
    </div>
  );
};
