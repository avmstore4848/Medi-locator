import React, { useState } from 'react';
import { AlertTriangle, RotateCcw, Trash2 } from 'lucide-react';
import { MedicalStore } from '../types';
import { useAuthWorkspace } from '../contexts/AuthWorkspaceContext';
import { formatDateTime } from '../lib/geo';
import { formatFirestoreErrorMessage } from '../lib/firebase';

export const RecycleBinView: React.FC = () => {
  const { deletedMedicals, isWorkspaceOwner, restoreMedical, permanentlyDeleteMedical } = useAuthWorkspace();
  const [confirmTarget, setConfirmTarget] = useState<MedicalStore | null>(null);
  const [confirmName, setConfirmName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleRestore = async (med: MedicalStore) => {
    setError(null);
    setBusy(true);
    try {
      await restoreMedical(med.medicalId);
    } catch (err: any) {
      setError(formatFirestoreErrorMessage(err) || 'Unable to restore record.');
    } finally {
      setBusy(false);
    }
  };

  const handlePermanentDelete = async () => {
    if (!confirmTarget) return;
    setError(null);
    setBusy(true);
    try {
      await permanentlyDeleteMedical(confirmTarget.medicalId);
      setConfirmTarget(null);
      setConfirmName('');
    } catch (err: any) {
      setError(formatFirestoreErrorMessage(err) || 'Permanent deletion failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Recycle Bin</h1>
        <p className="text-xs text-slate-500">
          Soft-deleted medical records remain recoverable until permanently purged by the Workspace Admin.
        </p>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-800">{error}</div>
      )}

      {deletedMedicals.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center space-y-2">
          <Trash2 className="w-8 h-8 text-slate-300 mx-auto" />
          <p className="text-sm font-semibold text-slate-900">Recycle Bin is Empty</p>
          <p className="text-xs text-slate-500">No soft-deleted medical records in this workspace.</p>
        </div>
      ) : (
        <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <th className="py-3 px-4">Medical Store</th>
                <th className="py-3 px-4">Location</th>
                <th className="py-3 px-4">Deleted By</th>
                <th className="py-3 px-4">Deleted At</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {deletedMedicals.map((med) => (
                <tr key={med.medicalId} className="hover:bg-slate-50/70">
                  <td className="py-3 px-4">
                    <div className="font-semibold text-slate-900">{med.name}</div>
                    <div className="text-[11px] font-mono text-slate-500">{med.phone}</div>
                  </td>
                  <td className="py-3 px-4 text-slate-700">
                    {med.city} · {med.district} · {med.state}
                  </td>
                  <td className="py-3 px-4 text-slate-700">{med.deletedByName || 'Admin'}</td>
                  <td className="py-3 px-4 font-mono tabular-nums text-slate-500">
                    {formatDateTime(med.deletedAt)}
                  </td>
                  <td className="py-3 px-4">
                    {isWorkspaceOwner ? (
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleRestore(med)}
                          className="inline-flex items-center gap-1 rounded-lg border border-teal-200 bg-teal-50 px-3 py-1.5 text-xs font-semibold text-teal-800 hover:bg-teal-100 cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" /> Restore
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            setConfirmTarget(med);
                            setConfirmName('');
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" /> Delete Forever
                        </button>
                      </div>
                    ) : (
                      <span className="block text-right text-[11px] text-slate-400">Admin only</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {confirmTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 space-y-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-6 h-6 text-rose-600 shrink-0" />
              <div>
                <h3 className="text-base font-bold text-slate-900">Permanently Delete Record</h3>
                <p className="mt-1 text-xs text-slate-600">
                  This action cannot be undone. Type <span className="font-semibold text-slate-900">{confirmTarget.name}</span> below to permanently erase this medical store.
                </p>
              </div>
            </div>
            <input
              type="text"
              value={confirmName}
              onChange={(e) => setConfirmName(e.target.value)}
              placeholder={confirmTarget.name}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmTarget(null)}
                className="rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy || confirmName.trim() !== confirmTarget.name.trim()}
                onClick={() => void handlePermanentDelete()}
                className="rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 cursor-pointer disabled:opacity-40"
              >
                Delete Forever
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
