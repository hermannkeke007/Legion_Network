import React, { useEffect, useRef, useState } from 'react';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal as XTerm } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import {
  ExternalLink,
  Maximize2,
  Minimize2,
  Plug,
  PlugZap,
  Terminal as TerminalIcon,
  X,
} from 'lucide-react';
import { api } from '../api';
import type { SshCredential } from '../types';

export interface SshPopupSession {
  key: string;
  hostId: number;
  name: string;
  address: string;
  sshCredentialId?: number | null;
  offsetIdx: number;
}

interface SshPopupWindowProps {
  session: SshPopupSession;
  zIndex: number;
  onFocus: () => void;
  onClose: () => void;
  onCredentialSaved?: () => void;
}

const QUICK_CMDS = [
  { label: 'sh ip int br', cmd: 'show ip interface brief\r' },
  { label: 'sh run', cmd: 'show running-config\r' },
  { label: 'sh ip route', cmd: 'show ip route\r' },
  { label: 'sh ver', cmd: 'show version\r' },
  { label: 'term len 0', cmd: 'terminal length 0\r' },
];

export const SshPopupWindow: React.FC<SshPopupWindowProps> = ({
  session,
  zIndex,
  onFocus,
  onClose,
  onCredentialSaved,
}) => {
  const [pos, setPos] = useState({
    x: Math.max(40, 140 + (session.offsetIdx % 5) * 36),
    y: Math.max(40, 75 + (session.offsetIdx % 5) * 30),
  });
  const [maximized, setMaximized] = useState(false);
  const [dragging, setDragging] = useState<{ dx: number; dy: number } | null>(null);

  const [credentials, setCredentials] = useState<SshCredential[]>([]);
  const [credentialId, setCredentialId] = useState<number>(session.sshCredentialId || 0);
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [port, setPort] = useState(22);
  const [savePassword, setSavePassword] = useState(true);
  const [status, setStatus] = useState<'idle' | 'connecting' | 'connected' | 'error'>('idle');
  const [statusMsg, setStatusMsg] = useState('Prêt');

  const containerRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<XTerm | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const autoStartedRef = useRef(false);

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
  };

  const openWs = (opts: { credId: number; user: string; pass: string; sshPort: number }) => {
    if (!opts.user.trim()) return;
    disconnect();

    const term = termRef.current;
    const fit = fitRef.current;
    if (fit) {
      try {
        fit.fit();
      } catch {
        // ignore
      }
    }

    setStatus('connecting');
    setStatusMsg(`Connexion ${opts.user}@${session.address}:${opts.sshPort}...`);
    term?.writeln(
      `\x1b[36m>>> Connexion SSH à ${opts.user}@${session.address}:${opts.sshPort}...\x1b[0m`
    );

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${window.location.host}/ws/ssh`);
    wsRef.current = ws;

    ws.onopen = () => {
      ws.send(
        JSON.stringify({
          type: 'connect',
          host: session.address,
          port: opts.sshPort,
          credential_id: opts.credId || null,
          username: opts.user.trim(),
          password: opts.pass,
          legacy_cisco: true,
          cols: term?.cols || 92,
          rows: term?.rows || 24,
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
          setStatusMsg(`Connecté (${msg.username}@${msg.host})`);
          term?.focus();
        } else if (msg.type === 'error') {
          setStatus('error');
          setStatusMsg(msg.message || 'Erreur SSH');
          term?.writeln(`\r\n\x1b[31m✖ ${msg.message}\x1b[0m\r\n`);
        } else if (msg.type === 'disconnected') {
          setStatus('idle');
          setStatusMsg('Session fermée');
          term?.writeln(`\r\n\x1b[33m● Session fermée par l'équipement.\x1b[0m\r\n`);
        }
      } catch {
        // ignore
      }
    };

    ws.onclose = () => {
      setStatus((prev) => (prev === 'error' ? 'error' : 'idle'));
      wsRef.current = null;
    };
  };

  // Mount xterm.js & auto-connect if the host already has a saved SSH credential
  useEffect(() => {
    if (!containerRef.current) return;

    const term = new XTerm({
      cursorBlink: true,
      fontSize: 12.5,
      fontFamily: 'Consolas, "Cascadia Code", ui-monospace, monospace',
      theme: {
        background: '#020617',
        foreground: '#e2e8f0',
        cursor: '#38bdf8',
        selectionBackground: '#0ea5e955',
      },
      scrollback: 2500,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(containerRef.current);
    fit.fit();

    term.onData((data) => {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'input', data }));
      }
    });

    termRef.current = term;
    fitRef.current = fit;

    api
      .listSshCredentials()
      .then((list) => {
        setCredentials(list);
        if (session.sshCredentialId && !autoStartedRef.current) {
          const matched = list.find((c) => c.id === session.sshCredentialId);
          if (matched) {
            autoStartedRef.current = true;
            setCredentialId(matched.id);
            setUsername(matched.username);
            setPort(matched.port);
            setTimeout(() => {
              openWs({
                credId: matched.id,
                user: matched.username,
                pass: '',
                sshPort: matched.port,
              });
            }, 80);
            return;
          }
        }
        term.writeln(`\x1b[1;36mSSH Pop-up — ${session.name} (${session.address})\x1b[0m`);
        term.writeln(
          `\x1b[90mAucun mot de passe enregistré pour cet hôte. Saisis tes identifiants ci-dessus pour te connecter.\x1b[0m\r\n`
        );
      })
      .catch(() => {});

    return () => {
      wsRef.current?.close();
      term.dispose();
    };
  }, []);

  // Re-fit terminal when maximized/restored
  useEffect(() => {
    const t = setTimeout(() => {
      try {
        fitRef.current?.fit();
        const ws = wsRef.current;
        if (ws && ws.readyState === WebSocket.OPEN && termRef.current) {
          ws.send(
            JSON.stringify({
              type: 'resize',
              cols: termRef.current.cols,
              rows: termRef.current.rows,
            })
          );
        }
      } catch {
        // ignore
      }
    }, 60);
    return () => clearTimeout(t);
  }, [maximized]);

  // Global mouse move/up for smooth dragging
  useEffect(() => {
    if (!dragging) return;
    const onMove = (e: MouseEvent) => {
      setPos({
        x: Math.max(8, Math.min(window.innerWidth - 260, e.clientX - dragging.dx)),
        y: Math.max(8, Math.min(window.innerHeight - 120, e.clientY - dragging.dy)),
      });
    };
    const onUp = () => setDragging(null);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [dragging]);

  const handleManualConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    let effectiveCredId = credentialId;
    if (!credentialId && savePassword && username.trim()) {
      try {
        const saved = await api.saveHostSshCredentials(session.hostId, {
          username: username.trim(),
          password,
          enable_password: '',
          port,
        });
        effectiveCredId = saved.ssh_credential_id;
        setCredentialId(saved.ssh_credential_id);
        onCredentialSaved?.();
      } catch {
        // still proceed with manual connection
      }
    }
    openWs({
      credId: effectiveCredId,
      user: username,
      pass: effectiveCredId ? '' : password,
      sshPort: port,
    });
  };

  const sendCmd = (cmd: string) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'input', data: cmd }));
      termRef.current?.focus();
    }
  };

  return (
    <div
      onMouseDown={onFocus}
      style={
        maximized
          ? { zIndex, position: 'fixed', inset: '18px' }
          : { zIndex, position: 'fixed', left: pos.x, top: pos.y, width: 740, maxWidth: 'calc(100vw - 24px)' }
      }
      className="flex flex-col overflow-hidden rounded-xl border border-sky-500/40 bg-slate-900 shadow-[0_24px_60px_rgba(0,0,0,0.65)]"
    >
      {/* Draggable Title Bar */}
      <div
        onMouseDown={(e) => {
          if (maximized) return;
          setDragging({ dx: e.clientX - pos.x, dy: e.clientY - pos.y });
        }}
        className="flex cursor-move select-none items-center justify-between gap-2 border-b border-slate-800 bg-slate-950 px-3.5 py-2 text-xs"
      >
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`h-2 w-2 shrink-0 rounded-full ${
              status === 'connected'
                ? 'bg-emerald-400 shadow-[0_0_6px_#34d399]'
                : status === 'error'
                ? 'bg-rose-500'
                : status === 'connecting'
                ? 'bg-amber-400 animate-pulse'
                : 'bg-slate-500'
            }`}
          />
          <TerminalIcon className="h-3.5 w-3.5 shrink-0 text-sky-400" />
          <span className="truncate font-bold text-white">{session.name}</span>
          <span className="font-mono text-[11px] text-slate-400">({session.address})</span>
          <span className="hidden truncate text-[10px] text-slate-500 sm:inline">— {statusMsg}</span>
        </div>

        <div className="flex items-center gap-1" onMouseDown={(e) => e.stopPropagation()}>
          <button
            type="button"
            title="Ouvrir dans PuTTY"
            onClick={() =>
              api.launchExternalSsh({
                host: session.address,
                port,
                username,
                client: 'putty',
              })
            }
            className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-sky-300"
          >
            <ExternalLink className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title={maximized ? 'Restaurer' : 'Agrandir'}
            onClick={() => setMaximized((v) => !v)}
            className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            {maximized ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            title="Fermer la session SSH"
            onClick={() => {
              disconnect();
              onClose();
            }}
            className="rounded p-1 text-slate-400 hover:bg-rose-500/20 hover:text-rose-400"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Compact Auth Bar (shown when not yet connected) */}
      {status !== 'connected' && (
        <form
          onSubmit={handleManualConnect}
          className="flex flex-wrap items-center gap-2 border-b border-slate-800 bg-slate-900/95 px-3 py-2 text-[11px]"
        >
          {credentials.length > 0 && (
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
              className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-emerald-300 outline-none"
            >
              <option value={0}>Saisie manuelle</option>
              {credentials.map((c) => (
                <option key={c.id} value={c.id}>
                  🔒 {c.name}
                </option>
              ))}
            </select>
          )}

          <input
            required
            disabled={credentialId !== 0}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="User"
            className="w-24 rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-slate-100 disabled:opacity-60"
          />
          <input
            type="password"
            disabled={credentialId !== 0}
            value={credentialId ? '••••••••' : password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Mot de passe"
            className="w-32 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-slate-100 disabled:opacity-60"
          />
          <input
            type="number"
            value={port}
            onChange={(e) => setPort(Number(e.target.value))}
            className="w-14 rounded border border-slate-700 bg-slate-950 px-1.5 py-1 font-mono text-slate-100"
          />
          {credentialId === 0 && (
            <label className="flex items-center gap-1 text-[10px] text-slate-400">
              <input
                type="checkbox"
                checked={savePassword}
                onChange={(e) => setSavePassword(e.target.checked)}
              />
              Mémoriser
            </label>
          )}
          <button
            type="submit"
            disabled={status === 'connecting'}
            className="ml-auto inline-flex items-center gap-1 rounded bg-emerald-600 px-3 py-1 font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
          >
            <Plug className="h-3 w-3" /> {status === 'connecting' ? '...' : 'Connecter'}
          </button>
        </form>
      )}

      {/* Quick Cisco Commands Bar when connected */}
      {status === 'connected' && (
        <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-slate-800 bg-slate-950/80 px-3 py-1.5 text-[10px]">
          <div className="flex flex-wrap gap-1">
            {QUICK_CMDS.map((q) => (
              <button
                key={q.label}
                type="button"
                onClick={() => sendCmd(q.cmd)}
                className="rounded border border-slate-800 bg-slate-900 px-2 py-0.5 font-mono text-sky-300 hover:border-sky-500/50"
              >
                {q.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={disconnect}
            className="inline-flex items-center gap-1 rounded bg-rose-600/20 px-2 py-0.5 font-semibold text-rose-400 hover:bg-rose-600/30"
          >
            <PlugZap className="h-3 w-3" /> Déconnecter
          </button>
        </div>
      )}

      {/* Interactive xterm.js viewport */}
      <div className={`w-full bg-[#020617] p-2 ${maximized ? 'flex-1' : 'h-[370px]'}`}>
        <div ref={containerRef} className="h-full w-full" />
      </div>
    </div>
  );
};
