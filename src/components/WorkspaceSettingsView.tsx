import React, { useEffect, useState } from 'react';
import { collection, onSnapshot, or, query, where } from 'firebase/firestore';
import { Save, Send, Settings } from 'lucide-react';
import { DataSharingRequest } from '../types';
import { useAuthWorkspace } from '../contexts/AuthWorkspaceContext';
import { db, formatFirestoreErrorMessage } from '../lib/firebase';
import { formatDateTime } from '../lib/geo';

export const WorkspaceSettingsView: React.FC = () => {
  const { firebaseUser, workspace, isWorkspaceOwner, updateWorkspaceSettings, submitDataSharingRequest } =
    useAuthWorkspace();

  const [businessName, setBusinessName] = useState(workspace?.businessName || '');
  const [ownerName, setOwnerName] = useState(workspace?.ownerName || '');
  const [defaultRadiusKm, setDefaultRadiusKm] = useState(workspace?.settings?.defaultRadiusKm || 10);
  const [autoBackupEnabled, setAutoBackupEnabled] = useState(workspace?.autoBackupEnabled ?? true);
  const [autoSyncEnabled, setAutoSyncEnabled] = useState(workspace?.settings?.autoSyncEnabled ?? false);
  const [autoSyncMode, setAutoSyncMode] = useState<'NOTIFY' | 'AUTO_ADD'>(
    workspace?.settings?.autoSyncMode ?? 'NOTIFY'
  );
  const [autoSyncAreasText, setAutoSyncAreasText] = useState(
    (workspace?.settings?.autoSyncAreas || []).join(', ')
  );

  const [shareEmail, setShareEmail] = useState('');
  const [shareNotes, setShareNotes] = useState('');
  const [sharingRequests, setSharingRequests] = useState<DataSharingRequest[]>([]);

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!workspace) return;
    setBusinessName(workspace.businessName);
    setOwnerName(workspace.ownerName);
    setDefaultRadiusKm(workspace.settings?.defaultRadiusKm || 10);
    setAutoBackupEnabled(workspace.autoBackupEnabled);
    setAutoSyncEnabled(workspace.settings?.autoSyncEnabled ?? false);
    setAutoSyncMode(workspace.settings?.autoSyncMode ?? 'NOTIFY');
    setAutoSyncAreasText((workspace.settings?.autoSyncAreas || []).join(', '));
  }, [workspace]);

  useEffect(() => {
    if (!firebaseUser?.email || !isWorkspaceOwner) return;
    const emailLower = firebaseUser.email.toLowerCase();
    const q = query(
      collection(db, 'data_sharing_requests'),
      or(where('fromOwnerUid', '==', firebaseUser.uid), where('toOwnerEmail', '==', emailLower))
    );
    const unsub = onSnapshot(
      q,
      (snap) => setSharingRequests(snap.docs.map((d) => d.data() as DataSharingRequest)),
      () => undefined
    );
    return () => unsub();
  }, [firebaseUser, isWorkspaceOwner]);

  if (!isWorkspaceOwner) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
        <p className="text-sm font-semibold text-slate-900">Workspace Admin Access Required</p>
        <p className="mt-1 text-xs text-slate-500">Only the Workspace Owner can manage workspace settings.</p>
      </div>
    );
  }

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const parsedAreas = autoSyncAreasText
        .split(',')
        .map((a) => a.trim())
        .filter(Boolean)
        .slice(0, 6);

      await updateWorkspaceSettings({
        businessName: businessName.trim(),
        ownerName: ownerName.trim(),
        autoBackupEnabled,
        settings: {
          ...workspace?.settings,
          defaultRadiusKm,
          autoSyncEnabled,
          autoSyncMode,
          autoSyncAreas: parsedAreas,
        },
      });
      setNotice('Workspace settings updated.');
    } catch (err: any) {
      setError(formatFirestoreErrorMessage(err) || 'Unable to update settings.');
    } finally {
      setBusy(false);
    }
  };

  const handleShareSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await submitDataSharingRequest(shareEmail, shareNotes);
      setShareEmail('');
      setShareNotes('');
      setNotice('Data sharing request submitted for Platform Owner approval.');
    } catch (err: any) {
      setError(formatFirestoreErrorMessage(err) || 'Failed to submit data sharing request.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Workspace Settings &amp; Sharing</h1>
        <p className="text-xs text-slate-500">
          Workspace ID: <span className="font-mono">{workspace?.workspaceId}</span> · Private Tenant Isolation Active
        </p>
      </div>

      {notice && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800">{notice}</div>
      )}
      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-800">{error}</div>
      )}

      <form onSubmit={handleSaveSettings} className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
          <Settings className="w-4 h-4 text-teal-600" />
          <h2 className="text-sm font-bold text-slate-900">General &amp; Protection Preferences</h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Business / Directory Name</label>
            <input
              type="text"
              required
              value={businessName}
              onChange={(e) => setBusinessName(e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Owner Name</label>
            <input
              type="text"
              required
              value={ownerName}
              onChange={(e) => setOwnerName(e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Default Nearby Radius</label>
            <select
              value={defaultRadiusKm}
              onChange={(e) => setDefaultRadiusKm(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
            >
              {[1, 3, 5, 10, 25, 50].map((km) => (
                <option key={km} value={km}>
                  {km} km
                </option>
              ))}
            </select>
          </div>
        </div>

        <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
          <input
            type="checkbox"
            checked={autoBackupEnabled}
            onChange={(e) => setAutoBackupEnabled(e.target.checked)}
            className="rounded border-slate-300 text-teal-600"
          />
          Enable Automatic 24-Hour Cloud Backups
        </label>

        {/* Google Maps Auto-Sync Configuration */}
        <div className="rounded-lg border border-blue-100 bg-blue-50/50 p-4 space-y-3">
          <label className="flex items-center gap-2 text-xs font-semibold text-slate-900 cursor-pointer">
            <input
              type="checkbox"
              checked={autoSyncEnabled}
              onChange={(e) => setAutoSyncEnabled(e.target.checked)}
              className="rounded border-slate-300 text-blue-600"
            />
            Enable Automatic Google Maps New-Medical Sync on Dashboard Open
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">When New Google Maps Stores Appear</label>
              <select
                value={autoSyncMode}
                onChange={(e) => setAutoSyncMode(e.target.value as 'NOTIFY' | 'AUTO_ADD')}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
              >
                <option value="NOTIFY">Show Notification &amp; Review List (Recommended)</option>
                <option value="AUTO_ADD">Automatically Import New Stores into Workspace</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Watched Cities / PIN Codes (comma-separated, max 6)</label>
              <input
                type="text"
                value={autoSyncAreasText}
                onChange={(e) => setAutoSyncAreasText(e.target.value)}
                placeholder="e.g. Ahmedabad, Surat, 380015"
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
              />
            </div>
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={busy}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700 cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" /> Save Settings
          </button>
        </div>
      </form>

      {/* Approved Data Sharing Request */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="border-b border-slate-100 pb-3">
          <h2 className="text-sm font-bold text-slate-900">Approved Cross-Workspace Data Sharing</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Workspaces are strictly isolated. Request Platform Owner approval before sharing exported datasets with another workspace owner.
          </p>
        </div>

        <form onSubmit={handleShareSubmit} className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <input
            type="email"
            required
            value={shareEmail}
            onChange={(e) => setShareEmail(e.target.value)}
            placeholder="Recipient Workspace Owner Email"
            className="rounded-lg border border-slate-200 px-3 py-2 text-xs"
          />
          <input
            type="text"
            value={shareNotes}
            onChange={(e) => setShareNotes(e.target.value)}
            placeholder="Reason / territory notes"
            className="rounded-lg border border-slate-200 px-3 py-2 text-xs"
          />
          <button
            type="submit"
            disabled={busy}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" /> Request Approval
          </button>
        </form>

        {sharingRequests.length > 0 && (
          <ul className="divide-y divide-slate-100 text-xs">
            {sharingRequests.map((req) => (
              <li key={req.requestId} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-semibold text-slate-900">{req.fromOwnerEmail}</span> &rarr;{' '}
                  <span className="font-semibold text-slate-900">{req.toOwnerEmail}</span> ({req.recordCount} stores)
                  {req.notes ? <div className="text-[11px] text-slate-500">{req.notes}</div> : null}
                </div>
                <div className="flex items-center gap-3">
                  <span
                    className={`font-semibold ${
                      req.status === 'APPROVED'
                        ? 'text-emerald-700'
                        : req.status === 'REJECTED'
                          ? 'text-rose-700'
                          : 'text-amber-700'
                    }`}
                  >
                    {req.status}
                  </span>
                  <span className="font-mono text-slate-400">{formatDateTime(req.createdAt)}</span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
};
