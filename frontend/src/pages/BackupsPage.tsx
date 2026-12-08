import React, { useEffect, useState } from 'react';
import {
  Archive,
  CalendarClock,
  CheckCircle2,
  Download,
  FileDiff,
  FileText,
  Loader2,
  Plus,
  Save,
  Trash2,
} from 'lucide-react';
import { api } from '../api';
import type { ConfigBackup, ConfigDiffResponse, Host, SshCredential } from '../types';
import { formatLocalTime } from '../components/StatusBadge';

interface BackupsPageProps {
  hosts: Host[];
}

export const BackupsPage: React.FC<BackupsPageProps> = ({ hosts }) => {
  const [backups, setBackups] = useState<ConfigBackup[]>([]);
  const [credentials, setCredentials] = useState<SshCredential[]>([]);
  const [filterHostId, setFilterHostId] = useState<number>(0);
  const [fallbackCredId, setFallbackCredId] = useState<number>(0);
  const [running, setRunning] = useState(false);
  const [banner, setBanner] = useState('');
  const [error, setError] = useState('');

  // Viewer & Diff state
  const [viewMode, setViewMode] = useState<'config' | 'diff'>('config');
  const [selectedBackup, setSelectedBackup] = useState<ConfigBackup | null>(null);
  const [leftId, setLeftId] = useState<number>(0);
  const [rightId, setRightId] = useState<number>(0);
  const [diffData, setDiffData] = useState<ConfigDiffResponse | null>(null);
  const [searchText, setSearchText] = useState('');

  // Manual import modal state
  const [showImport, setShowImport] = useState(false);
  const [manualHostId, setManualHostId] = useState<number>(0);
  const [manualName, setManualName] = useState('');
  const [manualConfig, setManualConfig] = useState('');

  // Nightly Config Backup & Drift Alert Schedule
  const [showSchedule, setShowSchedule] = useState(false);
  const [schedEnabled, setSchedEnabled] = useState(false);
  const [schedHour, setSchedHour] = useState(2);
  const [schedDriftAlert, setSchedDriftAlert] = useState(true);
  const [schedLastStatus, setSchedLastStatus] = useState('');

  useEffect(() => {
    api.getBackupSchedule().then((s) => {
      setSchedEnabled(Boolean(s.enabled));
      setSchedHour(Number(s.hour ?? 2));
      setSchedDriftAlert(Boolean(s.alert_on_drift ?? true));
      setSchedLastStatus(s.last_status ? `${s.last_status} (${s.last_run_at || ''})` : '');
    }).catch(() => {});
  }, []);

  const handleSaveBackupSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.updateBackupSchedule({
        enabled: schedEnabled,
        hour: schedHour,
        minute: 0,
        command: 'show running-config',
        alert_on_drift: schedDriftAlert,
      });
      setBanner(
        schedEnabled
          ? `Sauvegarde automatique activée chaque nuit à ${String(schedHour).padStart(2, '0')}h00${schedDriftAlert ? ' avec alerte Config Drift.' : '.'}`
          : 'Sauvegarde automatique désactivée.'
      );
      setShowSchedule(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur planification');
    }
  };

  const handleRunDriftCheckNow = async () => {
    setRunning(true);
    setBanner('');
    setError('');
    try {
      const res = await api.runScheduledBackupNow();
      setBanner(
        `Sauvegarde auto terminée : ${res.success_count}/${res.total} routeur(s) sauvegardé(s), ${res.drift_count} dérive(s) détectée(s).`
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Échec sauvegarde auto');
    } finally {
      setRunning(false);
    }
  };

  const load = async () => {
    const [bks, creds] = await Promise.all([
      api.listBackups(filterHostId || undefined),
      api.listSshCredentials().catch(() => []),
    ]);
    setBackups(bks);
    setCredentials(creds);
    if (bks.length > 0 && !selectedBackup) {
      const det = await api.getBackupDetail(bks[0].id);
      setSelectedBackup(det);
      if (bks.length >= 2) {
        setRightId(bks[0].id);
        setLeftId(bks[1].id);
      }
    }
  };

  useEffect(() => {
    load();
  }, [filterHostId]);

  useEffect(() => {
    if (viewMode === 'diff' && leftId && rightId) {
      api.diffBackups(leftId, rightId).then(setDiffData).catch(() => setDiffData(null));
    }
  }, [viewMode, leftId, rightId]);

  const handleRunSshBackup = async () => {
    const targetIds = filterHostId ? [filterHostId] : hosts.map((h) => h.id);
    if (targetIds.length === 0) {
      setError('Aucun hôte supervisé à sauvegarder.');
      return;
    }
    setRunning(true);
    setError('');
    setBanner('');
    try {
      const res = await api.runSshBackups({
        host_ids: targetIds,
        command: 'show running-config',
        use_enable: true,
        legacy_cisco: true,
        fallback_credential_id: fallbackCredId || null,
      });
      const failed = res.results.filter((r) => !r.success);
      setBanner(
        `Sauvegarde terminée : ${res.success_count}/${res.total} configuration(s) archivée(s)` +
          (failed.length ? ` — Échecs : ${failed.map((f) => `${f.host_name}: ${f.error}`).join(' | ')}` : '.')
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors du backup SSH');
    } finally {
      setRunning(false);
    }
  };

  const handleManualSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const h = hosts.find((x) => x.id === manualHostId);
    const saved = await api.createManualBackup({
      host_id: h ? h.id : null,
      host_name: manualName.trim() || h?.name || 'Routeur',
      address: h?.address || '',
      config_text: manualConfig,
    });
    setShowImport(false);
    setManualConfig('');
    setBanner(`Configuration enregistrée pour ${saved.host_name} (${saved.line_count} lignes).`);
    const det = await api.getBackupDetail(saved.id);
    setSelectedBackup(det);
    await load();
  };

  const downloadCfg = (b: ConfigBackup) => {
    if (!b.config_text) return;
    const blob = new Blob([b.config_text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${b.host_name}-${b.created_at.replace(/[: ]/g, '-')}.cfg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-white">Configs & Backups Routeurs (Oxidized / Diff)</h1>
          <p className="text-xs text-slate-400">
            Archivage versionné des running-config via SSH (mots de passe par hôte) et comparateur visuel Diff
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select
            value={filterHostId}
            onChange={(e) => {
              setFilterHostId(Number(e.target.value));
              setSelectedBackup(null);
            }}
            className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-200"
          >
            <option value={0}>Tous les équipements ({hosts.length})</option>
            {hosts.map((h) => (
              <option key={h.id} value={h.id}>
                {h.name} ({h.address})
              </option>
            ))}
          </select>

          {credentials.length > 0 && (
            <select
              value={fallbackCredId}
              onChange={(e) => setFallbackCredId(Number(e.target.value))}
              title="Profil SSH de repli si un hôte n'a pas de profil dédié"
              className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-emerald-300"
            >
              <option value={0}>Repli SSH : Profil de l'hôte</option>
              {credentials.map((c) => (
                <option key={c.id} value={c.id}>
                  🔒 Repli : {c.name}
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            onClick={() => setShowSchedule((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 font-medium ${
              schedEnabled
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
            }`}
          >
            <CalendarClock className="h-3.5 w-3.5" />
            {schedEnabled ? `Auto ${String(schedHour).padStart(2, '0')}h` : 'Planifier & Drift'}
          </button>

          <button
            onClick={handleRunSshBackup}
            disabled={running || hosts.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-500 disabled:opacity-40"
          >
            {running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Archive className="h-3.5 w-3.5" />}
            Backup SSH ({filterHostId ? '1 hôte' : 'Tous'})
          </button>

          <button
            onClick={() => setShowImport((v) => !v)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-medium text-slate-200 hover:bg-slate-800"
          >
            <Plus className="h-3.5 w-3.5" /> Importer config
          </button>
        </div>
      </div>

      {banner && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{banner}</span>
        </div>
      )}

      {showSchedule && (
        <form
          onSubmit={handleSaveBackupSchedule}
          className="flex flex-wrap items-center gap-3 rounded-xl border border-sky-500/35 bg-slate-900/90 p-4 text-xs"
        >
          <label className="flex items-center gap-2 font-semibold text-slate-200">
            <input
              type="checkbox"
              checked={schedEnabled}
              onChange={(e) => setSchedEnabled(e.target.checked)}
            />
            Sauvegarde auto quotidienne
          </label>
          <div className="flex items-center gap-1">
            <span className="text-slate-400">à</span>
            <input
              type="number"
              min={0}
              max={23}
              value={schedHour}
              onChange={(e) => setSchedHour(Number(e.target.value))}
              className="w-16 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-slate-100"
            />
            <span className="text-slate-400">h00</span>
          </div>
          <label className="flex items-center gap-2 text-amber-300">
            <input
              type="checkbox"
              checked={schedDriftAlert}
              onChange={(e) => setSchedDriftAlert(e.target.checked)}
            />
            Alerte e-mail en cas de dérive (Config Drift)
          </label>
          <button
            type="submit"
            className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-500"
          >
            <Save className="h-3.5 w-3.5" /> Enregistrer
          </button>
          <button
            type="button"
            disabled={running}
            onClick={handleRunDriftCheckNow}
            className="rounded-lg border border-sky-500/40 bg-sky-500/15 px-3 py-1.5 font-semibold text-sky-300 hover:bg-sky-500/25 disabled:opacity-50"
          >
            Tester maintenant
          </button>
          {schedLastStatus && <span className="text-[11px] text-slate-400">Dernier run : {schedLastStatus}</span>}
        </form>
      )}
      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-300">
          {error}
        </div>
      )}

      {showImport && (
        <form
          onSubmit={handleManualSave}
          className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/90 p-4 text-xs"
        >
          <div className="font-semibold text-white">Archiver / Coller une configuration manuellement</div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <select
              value={manualHostId}
              onChange={(e) => {
                const id = Number(e.target.value);
                setManualHostId(id);
                const h = hosts.find((x) => x.id === id);
                if (h) setManualName(h.name);
              }}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
            >
              <option value={0}>-- Équipement libre --</option>
              {hosts.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name} ({h.address})
                </option>
              ))}
            </select>
            <input
              required
              value={manualName}
              onChange={(e) => setManualName(e.target.value)}
              placeholder="Nom du routeur (ex: R1-Core)"
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
            />
          </div>
          <textarea
            required
            rows={6}
            value={manualConfig}
            onChange={(e) => setManualConfig(e.target.value)}
            placeholder="Collez ici la sortie de show running-config..."
            className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 font-mono text-xs text-emerald-300"
          />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowImport(false)} className="rounded-lg border border-slate-700 px-3 py-1.5 text-slate-300">
              Annuler
            </button>
            <button type="submit" className="rounded-lg bg-sky-600 px-4 py-1.5 font-semibold text-white hover:bg-sky-500">
              Archiver cette version
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left: Version Timeline */}
        <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-3 text-xs lg:col-span-4">
          <div className="mb-2.5 px-1 font-semibold text-white">
            Historique des sauvegardes ({backups.length})
          </div>
          {backups.length === 0 ? (
            <p className="p-4 text-center text-slate-500">
              Aucune configuration sauvegardée. Lance un Backup SSH ou importe une config.
            </p>
          ) : (
            <div className="max-h-[540px] space-y-1.5 overflow-y-auto">
              {backups.map((b) => {
                const active = selectedBackup?.id === b.id;
                return (
                  <div
                    key={b.id}
                    onClick={async () => {
                      const det = await api.getBackupDetail(b.id);
                      setSelectedBackup(det);
                      setRightId(b.id);
                    }}
                    className={`cursor-pointer rounded-lg border p-2.5 transition ${
                      active
                        ? 'border-sky-500/50 bg-sky-500/10'
                        : 'border-slate-800 bg-slate-950/50 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-white">{b.host_name}</span>
                      <div className="flex items-center gap-1">
                        {b.changed_from_prev ? (
                          <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-400">
                            Modifiée
                          </span>
                        ) : (
                          <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
                            Identique
                          </span>
                        )}
                        <button
                          onClick={async (e) => {
                            e.stopPropagation();
                            await api.deleteBackup(b.id);
                            if (selectedBackup?.id === b.id) setSelectedBackup(null);
                            await load();
                          }}
                          className="p-0.5 text-rose-400 hover:text-rose-300"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                    <div className="mt-1 flex items-center justify-between font-mono text-[10px] text-slate-400">
                      <span>{formatLocalTime(b.created_at)}</span>
                      <span>
                        #{b.sha256.slice(0, 7)} • {b.line_count} l.
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right: Config Viewer & Diff Comparator */}
        <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-4 text-xs lg:col-span-8">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
            <div className="flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-950 p-0.5">
              <button
                onClick={() => setViewMode('config')}
                className={`inline-flex items-center gap-1 rounded-md px-3 py-1 font-medium ${
                  viewMode === 'config' ? 'bg-sky-600 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                <FileText className="h-3.5 w-3.5" /> Configuration
              </button>
              <button
                onClick={() => setViewMode('diff')}
                className={`inline-flex items-center gap-1 rounded-md px-3 py-1 font-medium ${
                  viewMode === 'diff' ? 'bg-sky-600 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                <FileDiff className="h-3.5 w-3.5" /> Comparateur Diff
              </button>
            </div>

            {viewMode === 'config' && selectedBackup && (
              <div className="flex items-center gap-2">
                <input
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  placeholder="Filtrer lignes (ex: vlan, ospf, ntp)..."
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-[11px] text-slate-200 outline-none focus:border-sky-500"
                />
                <button
                  onClick={() => downloadCfg(selectedBackup)}
                  className="inline-flex items-center gap-1 rounded-lg border border-sky-500/40 bg-sky-500/15 px-2.5 py-1 font-semibold text-sky-300 hover:bg-sky-500/25"
                >
                  <Download className="h-3.5 w-3.5" /> .cfg
                </button>
              </div>
            )}
          </div>

          {viewMode === 'config' && (
            selectedBackup ? (
              <pre className="max-h-[490px] overflow-auto rounded-lg border border-slate-800 bg-slate-950 p-3.5 font-mono text-[11px] leading-relaxed text-slate-200">
                {(selectedBackup.config_text || '')
                  .split('\n')
                  .filter((line) => !searchText.trim() || line.toLowerCase().includes(searchText.toLowerCase()))
                  .join('\n')}
              </pre>
            ) : (
              <div className="py-16 text-center text-slate-500">
                Sélectionne une sauvegarde à gauche pour consulter son contenu.
              </div>
            )
          )}

          {viewMode === 'diff' && (
            <div className="space-y-3">
              <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] text-rose-400">Ancienne version (A)</label>
                  <select
                    value={leftId}
                    onChange={(e) => setLeftId(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-200"
                  >
                    <option value={0}>-- Choisir version A --</option>
                    {backups.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.host_name} — {formatLocalTime(b.created_at)} (#{b.sha256.slice(0, 7)})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-emerald-400">Nouvelle version (B)</label>
                  <select
                    value={rightId}
                    onChange={(e) => setRightId(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-200"
                  >
                    <option value={0}>-- Choisir version B --</option>
                    {backups.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.host_name} — {formatLocalTime(b.created_at)} (#{b.sha256.slice(0, 7)})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {diffData ? (
                <>
                  <div className="flex items-center gap-3 text-[11px]">
                    {diffData.identical ? (
                      <span className="rounded bg-slate-800 px-2 py-0.5 font-semibold text-slate-300">
                        Configurations strictement identiques
                      </span>
                    ) : (
                      <>
                        <span className="rounded bg-emerald-500/15 px-2 py-0.5 font-mono font-bold text-emerald-400">
                          +{diffData.added} ajoutée(s)
                        </span>
                        <span className="rounded bg-rose-500/15 px-2 py-0.5 font-mono font-bold text-rose-400">
                          -{diffData.removed} supprimée(s)
                        </span>
                      </>
                    )}
                  </div>
                  <div className="max-h-[430px] overflow-auto rounded-lg border border-slate-800 bg-slate-950 font-mono text-[11px]">
                    {diffData.rows.map((row, i) => (
                      <div
                        key={i}
                        className={`flex px-2 py-0.5 ${
                          row.type === 'add'
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : row.type === 'del'
                            ? 'bg-rose-500/15 text-rose-300'
                            : 'text-slate-400'
                        }`}
                      >
                        <span className="w-9 shrink-0 select-none text-right text-slate-600 pr-2">
                          {row.left_no ?? ''}
                        </span>
                        <span className="w-9 shrink-0 select-none text-right text-slate-600 pr-2">
                          {row.right_no ?? ''}
                        </span>
                        <span className="w-4 shrink-0 select-none font-bold">
                          {row.type === 'add' ? '+' : row.type === 'del' ? '-' : ' '}
                        </span>
                        <span className="whitespace-pre-wrap break-all">{row.text}</span>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <div className="py-12 text-center text-slate-500">
                  Sélectionne deux versions (A et B) pour afficher les différences ligne par ligne.
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
