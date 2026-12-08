import React, { useRef, useState } from 'react';
import { CheckCircle2, DatabaseBackup, Download, Loader2, Lock, ShieldCheck, Upload, X } from 'lucide-react';
import { api } from '../api';

interface SystemBackupModalProps {
  onClose: () => void;
  onRestored: () => void;
}

export const SystemBackupModal: React.FC<SystemBackupModalProps> = ({ onClose, onRestored }) => {
  const [includeSecrets, setIncludeSecrets] = useState(true);
  const [encryptPassword, setEncryptPassword] = useState('');
  const [decryptPassword, setDecryptPassword] = useState('');
  const [exporting, setExporting] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleExport = async () => {
    setExporting(true);
    setMsg(null);
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const tag = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
    const isEncrypted = encryptPassword.trim().length > 0;
    const defaultFilename = isEncrypted
      ? `legion_network-backup-${tag}.legionbak`
      : `legion_network-backup-${tag}${includeSecrets ? '' : '-sans-secrets'}.zip`;
    const token = localStorage.getItem('legion_auth_token') || '';

    try {
      const resp = await fetch('/api/system/backup', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          include_secrets: includeSecrets,
          encrypt_password: encryptPassword.trim(),
        }),
      });
      if (!resp.ok) throw new Error(`Erreur HTTP ${resp.status}`);
      const filename = resp.headers.get('X-Backup-Filename') || defaultFilename;
      const buf = await resp.arrayBuffer();

      const bridge = (
        window as unknown as {
          pywebview?: {
            api?: {
              save_binary_file?: (
                name: string,
                base64Data: string
              ) => Promise<{ saved?: boolean; cancelled?: boolean; path?: string; error?: string }>;
            };
          };
        }
      ).pywebview;

      if (bridge?.api?.save_binary_file) {
        const bytes = new Uint8Array(buf);
        let bin = '';
        for (let i = 0; i < bytes.length; i += 0x8000) {
          bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        }
        const res = await bridge.api.save_binary_file(filename, btoa(bin));
        if (res?.saved) {
          setMsg({
            ok: true,
            text: `${isEncrypted ? 'Sauvegarde chiffrée AES enregistrée' : 'Archive enregistrée'} : ${res.path}`,
          });
        } else if (res?.error) {
          setMsg({ ok: false, text: res.error });
        }
      } else {
        const blob = new Blob([buf], {
          type: isEncrypted ? 'application/octet-stream' : 'application/zip',
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        setMsg({
          ok: true,
          text: `${isEncrypted ? 'Sauvegarde chiffrée AES téléchargée' : 'Archive téléchargée'} (${filename})`,
        });
      }
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : "Échec de l'export" });
    } finally {
      setExporting(false);
    }
  };

  const handleFileChosen = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (
      !confirm(
        `Restaurer Legion_Network depuis « ${file.name} » ?\n\nCela remplacera la base actuelle (une copie de sécurité .before-restore sera gardée automatiquement).`
      )
    ) {
      return;
    }

    setRestoring(true);
    setMsg(null);
    try {
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) {
        bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      }
      const res = await api.restoreSystemBackup(file.name, btoa(bin), decryptPassword.trim());
      setMsg({
        ok: true,
        text: `Restauration réussie${res.was_encrypted ? ' (archive AES déchiffrée)' : ''} ! ${res.hosts_count} hôte(s), ${res.services_count} service(s), ${res.links_count} lien(s), ${res.zones_count} zone(s)${res.has_vault_key ? ' + coffre SSH restauré' : ' (sans secrets)'}.`,
      });
      onRestored();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Échec de la restauration' });
    } finally {
      setRestoring(false);
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md space-y-4 rounded-2xl border border-slate-800 bg-slate-900 p-5 text-xs shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2 text-sm font-bold text-white">
            <DatabaseBackup className="h-4 w-4 text-sky-400" />
            Sauvegarde &amp; Restauration Sécurisée
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {msg && (
          <div
            className={`flex items-start gap-2 rounded-lg border px-3 py-2.5 ${
              msg.ok
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
            }`}
          >
            {msg.ok && <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />}
            <span>{msg.text}</span>
          </div>
        )}

        {/* Export Section */}
        <div className="space-y-2.5 rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
          <div className="flex items-center gap-1.5 font-semibold text-white">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
            1. Exporter la configuration
          </div>

          <label className="flex cursor-pointer items-center gap-2 text-slate-300">
            <input
              type="checkbox"
              checked={includeSecrets}
              onChange={(e) => setIncludeSecrets(e.target.checked)}
            />
            <span>Inclure les mots de passe (coffre SSH &amp; SMTP)</span>
          </label>
          {!includeSecrets && (
            <p className="text-[11px] text-emerald-300/90">
              Mode sans secrets : seuls tes routeurs, la carte, les câbles, les zones et l'historique SLA sont exportés (aucun mot de passe).
            </p>
          )}

          <div>
            <label className="mb-1 flex items-center gap-1 text-[11px] text-slate-400">
              <Lock className="h-3 w-3 text-sky-400" />
              Mot de passe de chiffrement AES-256 (recommandé, optionnel)
            </label>
            <input
              type="password"
              value={encryptPassword}
              onChange={(e) => setEncryptPassword(e.target.value)}
              placeholder="Laisser vide = .zip standard · Remplir = .legionbak chiffré"
              className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-slate-100 outline-none focus:border-sky-500"
            />
          </div>

          <button
            type="button"
            disabled={exporting || restoring}
            onClick={handleExport}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
          >
            {exporting ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Download className="h-4 w-4" />
            )}
            {exporting
              ? 'Export en cours...'
              : encryptPassword.trim()
              ? 'Exporter chiffré (.legionbak)'
              : includeSecrets
              ? 'Exporter complet (.zip)'
              : 'Exporter sans secrets (.zip)'}
          </button>
        </div>

        {/* Restore Section */}
        <div className="space-y-2.5 rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
          <div className="font-semibold text-white">2. Restaurer depuis une sauvegarde</div>
          <div>
            <label className="mb-1 block text-[11px] text-slate-400">
              Mot de passe de déchiffrement (si fichier <code className="font-mono">.legionbak</code>)
            </label>
            <input
              type="password"
              value={decryptPassword}
              onChange={(e) => setDecryptPassword(e.target.value)}
              placeholder="Laisser vide si .zip non chiffré"
              className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-slate-100 outline-none focus:border-sky-500"
            />
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept=".zip,.legionbak,application/zip"
            onChange={handleFileChosen}
            className="hidden"
          />
          <button
            type="button"
            disabled={exporting || restoring}
            onClick={() => fileInputRef.current?.click()}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-sky-500/40 bg-sky-500/15 px-4 py-2 font-semibold text-sky-300 hover:bg-sky-500/25 disabled:opacity-50"
          >
            {restoring ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Upload className="h-4 w-4" />
            )}
            {restoring ? 'Restauration en cours...' : 'Choisir un fichier (.zip ou .legionbak)'}
          </button>
        </div>
      </div>
    </div>
  );
};
