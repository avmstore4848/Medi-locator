import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, DatabaseBackup, Download, Eye, History, RotateCcw, X } from 'lucide-react';
import { WorkspaceBackup } from '../types';
import { useAuthWorkspace } from '../contexts/AuthWorkspaceContext';
import { formatDateTime } from '../lib/geo';

export const BackupRestoreView: React.FC = () => {
  const {
    firebaseUser,
    workspace,
    isWorkspaceOwner,
    backups,
    recoveryHistory,
    transferLogs,
    createBackup,
    restoreFromBackup,
  } = useAuthWorkspace();

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [previewBackup, setPreviewBackup] = useState<WorkspaceBackup | null>(null);
  const [confirmRestoreTarget, setConfirmRestoreTarget] = useState<WorkspaceBackup | null>(null);
  const [serverVaultBackups, setServerVaultBackups] = useState<
    Array<{ backupId: string; sizeBytes: number; savedAt: string }>
  >([]);

  useEffect(() => {
    if (!firebaseUser || !workspace || !isWorkspaceOwner) return;
    firebaseUser
      .getIdToken()
      .then((token) =>
        fetch(`/api/backups/list/${workspace.workspaceId}`, {
          headers: { Authorization: `Bearer ${token}` },
        })
      )
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (Array.isArray(data?.backups)) setServerVaultBackups(data.backups);
      })
      .catch(() => undefined);
  }, [firebaseUser, workspace, isWorkspaceOwner, backups.length]);

  if (!isWorkspaceOwner) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
        <p className="text-sm font-semibold text-slate-900">Workspace Admin Access Required</p>
        <p className="mt-1 text-xs text-slate-500">Only the Workspace Owner can create or restore backups.</p>
      </div>
    );
  }

  const handleManualBackup = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await createBackup('MANUAL');
      setNotice(`Manual cloud backup "${res.backupId}" completed with SHA-256 checksum verification.`);
    } catch (err: any) {
      setError(err?.message || 'Backup failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadBackup = async (backup: WorkspaceBackup) => {
    if (backup.payload) {
      const blob = new Blob([JSON.stringify(backup.payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `medilocator_${backup.workspaceId}_${backup.backupId}.json`;
      a.click();
      URL.revokeObjectURL(url);
      return;
    }
    if (!firebaseUser || !workspace) return;
    const token = await firebaseUser.getIdToken();
    const res = await fetch(`/api/backups/download/${workspace.workspaceId}/${backup.backupId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      setError('Server vault archive not found for this backup.');
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `medilocator_${workspace.workspaceId}_${backup.backupId}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleConfirmRestore = async () => {
    if (!confirmRestoreTarget) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await restoreFromBackup(confirmRestoreTarget);
      setNotice(
        `Restored workspace from backup ${confirmRestoreTarget.backupId}. A PRE_RESTORE_SAFETY backup was automatically created.`
      );
      setConfirmRestoreTarget(null);
    } catch (err: any) {
      setError(err?.message || 'Restore failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Backup &amp; Restore Center</h1>
          <p className="text-xs text-slate-500">
            Automatic 24h cloud snapshots · Last status:{' '}
            <span className="font-semibold text-slate-800">{workspace?.lastBackupStatus || 'IDLE'}</span> ·{' '}
            {backups.length} backup versions
          </p>
        </div>

        <button
          type="button"
          disabled={busy}
          onClick={() => void handleManualBackup()}
          className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700 cursor-pointer disabled:opacity-60"
        >
          <DatabaseBackup className="w-4 h-4" />
          {busy ? 'Backing up…' : 'Create Manual Backup Now'}
        </button>
      </div>

      {notice && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" /> {notice}
        </div>
      )}
      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-800">
          {error}
        </div>
      )}

      {/* Versioned Backups Table */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900">Cloud Backup Snapshots ({backups.length})</h2>
          <span className="text-xs text-slate-500">Server Vault Archives: {serverVaultBackups.length}</span>
        </div>

        {backups.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            No backups created yet. Click "Create Manual Backup Now" to snapshot your workspace.
          </div>
        ) : (
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <th className="py-3 px-4">Created</th>
                <th className="py-3 px-4">Type</th>
                <th className="py-3 px-4">Records</th>
                <th className="py-3 px-4">SHA-256 Checksum</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {backups.map((b) => (
                <tr key={b.backupId} className="hover:bg-slate-50/70">
                  <td className="py-3 px-4 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                    {formatDateTime(b.createdAt)}
                  </td>
                  <td className="py-3 px-4 font-semibold text-slate-900">{b.backupType.replace(/_/g, ' ')}</td>
                  <td className="py-3 px-4 tabular-nums text-slate-700">
                    {b.recordCounts.medicals} stores · {b.recordCounts.visits} visits · {b.recordCounts.staff} staff
                  </td>
                  <td className="py-3 px-4 font-mono text-[11px] text-slate-500">
                    {b.checksum.slice(0, 14)}…
                  </td>
                  <td className="py-3 px-4">
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => setPreviewBackup(b)}
                        className="inline-flex items-center gap-1 rounded border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" /> Preview
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDownloadBackup(b)}
                        className="inline-flex items-center gap-1 rounded border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" /> JSON
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmRestoreTarget(b)}
                        className="inline-flex items-center gap-1 rounded border border-teal-200 bg-teal-50 px-2.5 py-1 text-xs font-semibold text-teal-800 hover:bg-teal-100 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" /> Restore
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Recovery & Transfer Logs */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
          <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
            <History className="w-4 h-4 text-teal-600" />
            <h2 className="text-sm font-bold text-slate-900">Recovery History ({recoveryHistory.length})</h2>
          </div>
          {recoveryHistory.length === 0 ? (
            <p className="text-xs text-slate-500">No workspace restores have been performed.</p>
          ) : (
            <ul className="divide-y divide-slate-100 text-xs">
              {recoveryHistory.map((r) => (
                <li key={r.recoveryId} className="py-2.5 space-y-0.5">
                  <div className="flex justify-between font-semibold text-slate-900">
                    <span>Restored {r.restoredMedicalsCount} stores, {r.restoredVisitsCount} visits</span>
                    <span className="font-mono text-slate-400">{formatDateTime(r.restoredAt)}</span>
                  </div>
                  <div className="text-[11px] text-slate-500">
                    By {r.restoredByName} · Safety Snapshot: <span className="font-mono">{r.safetyBackupId}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
          <h2 className="text-sm font-bold text-slate-900 border-b border-slate-100 pb-3">
            Import &amp; Export History ({transferLogs.length})
          </h2>
          {transferLogs.length === 0 ? (
            <p className="text-xs text-slate-500">No import or export transfers recorded yet.</p>
          ) : (
            <ul className="divide-y divide-slate-100 text-xs">
              {transferLogs.map((t) => (
                <li key={t.logId} className="py-2.5 flex items-center justify-between gap-3">
                  <div>
                    <span className="font-semibold text-slate-900">
                      {t.type} ({t.format})
                    </span>{' '}
                    · <span className="tabular-nums">{t.recordCount} records</span>
                    <div className="text-[11px] text-slate-500">By {t.performedByName}</div>
                  </div>
                  <span className="font-mono tabular-nums text-slate-400 shrink-0">{formatDateTime(t.createdAt)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* Preview Backup Modal */}
      {previewBackup && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-xl max-h-[85vh] overflow-y-auto rounded-xl border border-slate-200 bg-white p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">Backup Preview</h3>
                <p className="text-xs font-mono text-slate-500">{previewBackup.backupId}</p>
              </div>
              <button type="button" onClick={() => setPreviewBackup(null)} className="p-1 text-slate-400 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-xs space-y-1 text-slate-700">
              <div>Type: <span className="font-semibold">{previewBackup.backupType}</span></div>
              <div>Medicals: <span className="font-mono">{previewBackup.recordCounts.medicals}</span></div>
              <div>Visits: <span className="font-mono">{previewBackup.recordCounts.visits}</span></div>
              <div>SHA-256: <span className="font-mono break-all">{previewBackup.checksum}</span></div>
            </div>
            {previewBackup.payload?.medicals && (
              <div className="border-t border-slate-100 pt-3">
                <div className="text-xs font-semibold text-slate-700 mb-2">Sample Stores in Snapshot</div>
                <ul className="divide-y divide-slate-100 text-xs max-h-60 overflow-y-auto">
                  {previewBackup.payload.medicals.slice(0, 25).map((m: any, i: number) => (
                    <li key={i} className="py-1.5 flex justify-between gap-2">
                      <span className="font-medium text-slate-900 truncate">{m.name}</span>
                      <span className="text-slate-500 shrink-0">{m.city}, {m.state}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Confirm Restore Modal */}
      {confirmRestoreTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 space-y-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-6 h-6 text-amber-600 shrink-0" />
              <div>
                <h3 className="text-base font-bold text-slate-900">Confirm Non-Destructive Restore</h3>
                <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                  Before restoring <span className="font-mono font-semibold">{confirmRestoreTarget.backupId}</span>, MEDI LOCATOR will automatically take a <span className="font-semibold">PRE_RESTORE_SAFETY</span> backup of your current workspace and move any extra records to the Recycle Bin rather than erasing them.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmRestoreTarget(null)}
                className="rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleConfirmRestore()}
                className="rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700 cursor-pointer disabled:opacity-60"
              >
                {busy ? 'Restoring…' : 'Create Safety Backup & Restore'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
