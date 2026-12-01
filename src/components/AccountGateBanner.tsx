import React from 'react';
import { AlertTriangle, Clock, Download, Lock, ShieldAlert } from 'lucide-react';
import { useAuthWorkspace } from '../contexts/AuthWorkspaceContext';
import { formatDateOnly } from '../lib/geo';

export const TrialWarningBanner: React.FC<{ onOpenBackups: () => void }> = ({ onOpenBackups }) => {
  const { workspace, trialDaysRemaining, trialWarning, backupAlert, dismissBackupAlert } = useAuthWorkspace();

  return (
    <div className="space-y-2">
      {trialWarning && workspace?.accountStatus === 'TRIAL' && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              <strong>Trial Expiration Notice:</strong> {trialDaysRemaining} day{trialDaysRemaining === 1 ? '' : 's'} remaining
              (ends {formatDateOnly(workspace.trialEndAt)}). Platform Owner approval is required after the 7-day trial.
            </span>
          </div>
          <button
            type="button"
            onClick={onOpenBackups}
            className="inline-flex items-center gap-1.5 font-semibold text-amber-950 underline hover:text-amber-700 cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Download Backup
          </button>
        </div>
      )}

      {backupAlert && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-900">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-700 shrink-0" />
            <span>{backupAlert}</span>
          </div>
          <button
            type="button"
            onClick={dismissBackupAlert}
            className="font-semibold underline hover:text-rose-700 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}
    </div>
  );
};

export const LockedWorkspaceScreen: React.FC = () => {
  const { workspace, staffSelf, backups, isWorkspaceOwner, logout } = useAuthWorkspace();

  const status = workspace?.accountStatus || 'PENDING_APPROVAL';
  const isDisabledStaff = staffSelf && staffSelf.status === 'DISABLED';

  const downloadLatestBackup = () => {
    const latest = backups.find((b) => b.payload);
    if (!latest?.payload) return;
    const blob = new Blob([JSON.stringify(latest.payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `medilocator_backup_${workspace?.workspaceId}_${latest.backupId}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-7 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-amber-50 text-amber-700">
            {isDisabledStaff || status === 'SUSPENDED' || status === 'REJECTED' ? (
              <ShieldAlert className="w-6 h-6" />
            ) : (
              <Lock className="w-6 h-6" />
            )}
          </div>
          <div>
            <h1 className="text-lg font-bold text-slate-900">
              {isDisabledStaff
                ? 'Staff Account Disabled'
                : status === 'REJECTED'
                ? 'Workspace Access Declined'
                : status === 'SUSPENDED'
                ? 'Workspace Suspended'
                : 'Trial Complete — Pending Platform Approval'}
            </h1>
            <p className="text-xs text-slate-500">
              {workspace?.businessName} · Status: {isDisabledStaff ? 'DISABLED' : status}
            </p>
          </div>
        </div>

        <p className="mt-4 text-sm text-slate-600 leading-relaxed">
          {isDisabledStaff
            ? 'Your Workspace Admin has disabled access for this staff account. Contact your workspace owner to reactivate permissions.'
            : status === 'REJECTED'
            ? workspace?.rejectionReason || 'Your workspace approval request was declined by the Platform Owner.'
            : status === 'SUSPENDED'
            ? 'This workspace has been temporarily suspended by the Platform Owner. All medical records remain safely preserved.'
            : 'Your 7-day free trial has concluded. The Platform Owner has been notified to review and approve continued access. Your medical directory and visit records remain safely preserved.'}
        </p>

        <div className="mt-6 rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600 space-y-1.5">
          <div>
            <strong>Workspace ID:</strong> <span className="font-mono">{workspace?.workspaceId}</span>
          </div>
          <div>
            <strong>Trial Window:</strong> {formatDateOnly(workspace?.trialStartAt)} → {formatDateOnly(workspace?.trialEndAt)}
          </div>
          {workspace?.accessExpiresAt && (
            <div>
              <strong>Access Expiry:</strong> {formatDateOnly(workspace.accessExpiresAt)}
            </div>
          )}
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-3">
          {isWorkspaceOwner && backups.some((b) => b.payload) && (
            <button
              type="button"
              onClick={downloadLatestBackup}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
            >
              <Download className="w-4 h-4 text-teal-600" />
              Download Latest Backup
            </button>
          )}
          <button
            type="button"
            onClick={() => void logout()}
            className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
          >
            Sign Out
          </button>
        </div>
      </div>
    </div>
  );
};
