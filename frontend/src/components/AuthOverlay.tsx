import React, { useState } from 'react';
import { Lock, LogOut, ShieldCheck, Unlock, X } from 'lucide-react';
import { api } from '../api';

interface LoginScreenProps {
  onAuthenticated: (username: string) => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({ onAuthenticated }) => {
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const res = await api.loginAuth(username, password);
      if (res.token) localStorage.setItem('legion_auth_token', res.token);
      onAuthenticated(res.username || username);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Identifiant ou mot de passe incorrect');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-950 p-4 text-slate-100">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-sm space-y-5 rounded-2xl border border-slate-800 bg-slate-900/95 p-7 shadow-2xl"
      >
        <div className="flex flex-col items-center text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-to-br from-sky-500 to-indigo-600 text-white shadow-lg shadow-sky-500/25">
            <Lock className="h-6 w-6" />
          </div>
          <h1 className="mt-3 text-lg font-bold text-white">Legion_Network</h1>
          <p className="text-xs text-slate-400">Connexion requise pour accéder à la console</p>
        </div>

        {error && (
          <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
            {error}
          </div>
        )}

        <div className="space-y-3 text-xs">
          <div>
            <label className="mb-1 block text-slate-400">Utilisateur</label>
            <input
              required
              autoFocus
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
            />
          </div>
          <div>
            <label className="mb-1 block text-slate-400">Mot de passe</label>
            <input
              required
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-sky-500"
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={loading}
          className="w-full rounded-lg bg-sky-600 py-2.5 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
        >
          {loading ? 'Connexion...' : 'Se connecter'}
        </button>
      </form>
    </div>
  );
};

interface SecurityModalProps {
  authEnabled: boolean;
  currentUsername: string;
  onClose: () => void;
  onAuthChanged: (enabled: boolean, username: string) => void;
  onLogout: () => void;
}

export const SecurityModal: React.FC<SecurityModalProps> = ({
  authEnabled,
  currentUsername,
  onClose,
  onAuthChanged,
  onLogout,
}) => {
  const [username, setUsername] = useState(currentUsername || 'admin');
  const [password, setPassword] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [disablePw, setDisablePw] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const handleEnable = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    if (password.length < 4) {
      setMsg({ ok: false, text: 'Le mot de passe doit contenir au moins 4 caractères.' });
      return;
    }
    if (password !== confirmPw) {
      setMsg({ ok: false, text: 'Les deux mots de passe ne correspondent pas.' });
      return;
    }
    setBusy(true);
    try {
      const res = await api.setupAuth(username, password);
      if (res.token) localStorage.setItem('legion_auth_token', res.token);
      setMsg({ ok: true, text: `Authentification activée pour « ${res.username} ».` });
      setPassword('');
      setConfirmPw('');
      onAuthChanged(true, res.username);
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Erreur' });
    } finally {
      setBusy(false);
    }
  };

  const handleDisable = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      await api.disableAuth(disablePw);
      localStorage.removeItem('legion_auth_token');
      setDisablePw('');
      setMsg({ ok: true, text: 'Authentification désactivée.' });
      onAuthChanged(false, username);
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Mot de passe incorrect' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-5 text-xs shadow-2xl">
        <div className="mb-4 flex items-center justify-between border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2 text-sm font-bold text-white">
            <ShieldCheck className="h-4 w-4 text-sky-400" />
            Sécurité & Connexion
          </div>
          <button onClick={onClose} className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mb-4 flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2.5">
          <span className="text-slate-300">
            Statut :{' '}
            <strong className={authEnabled ? 'text-emerald-400' : 'text-amber-300'}>
              {authEnabled ? `Verrouillé (${currentUsername})` : 'Accès libre (sans mot de passe)'}
            </strong>
          </span>
          {authEnabled && (
            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center gap-1 rounded border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-[11px] font-semibold text-rose-300 hover:bg-rose-500/25"
            >
              <LogOut className="h-3 w-3" /> Déconnexion
            </button>
          )}
        </div>

        {msg && (
          <div
            className={`mb-3 rounded-lg border px-3 py-2 ${
              msg.ok
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
            }`}
          >
            {msg.text}
          </div>
        )}

        <form onSubmit={handleEnable} className="space-y-2.5">
          <div className="font-semibold text-slate-200">
            {authEnabled ? 'Changer le mot de passe' : 'Activer la protection par mot de passe'}
          </div>
          <input
            required
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="Nom d'utilisateur (ex: admin)"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
          />
          <input
            required
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Nouveau mot de passe (min 4 car.)"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
          />
          <input
            required
            type="password"
            value={confirmPw}
            onChange={(e) => setConfirmPw(e.target.value)}
            placeholder="Confirmer le mot de passe"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
          />
          <button
            type="submit"
            disabled={busy}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-sky-600 py-2 font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
          >
            <Lock className="h-3.5 w-3.5" />
            {authEnabled ? 'Mettre à jour les identifiants' : 'Activer le verrouillage'}
          </button>
        </form>

        {authEnabled && (
          <form onSubmit={handleDisable} className="mt-4 space-y-2 border-t border-slate-800 pt-4">
            <div className="font-semibold text-amber-300">Désactiver le mot de passe</div>
            <div className="flex gap-2">
              <input
                required
                type="password"
                value={disablePw}
                onChange={(e) => setDisablePw(e.target.value)}
                placeholder="Mot de passe actuel"
                className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-slate-100"
              />
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 font-semibold text-amber-300 hover:bg-amber-500/25"
              >
                <Unlock className="h-3.5 w-3.5" /> Désactiver
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
