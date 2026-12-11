import React, { useEffect, useMemo, useState } from 'react';
import {
  Timestamp,
  collection,
  doc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  Bell,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Save,
  ShieldAlert,
  Users,
  XCircle,
} from 'lucide-react';
import { AdminNotification, DataSharingRequest, PlatformSettings, Workspace } from '../types';
import { useAuthWorkspace } from '../contexts/AuthWorkspaceContext';
import { db, formatFirestoreErrorMessage } from '../lib/firebase';
import { formatDateOnly, formatDateTime, toMillis } from '../lib/geo';
import { APP_VERSION } from '../lib/version';

type AdminTab =
  | 'new-registrations'
  | 'active-trials'
  | 'expired-trials'
  | 'pending-approval'
  | 'approved'
  | 'rejected'
  | 'suspended'
  | 'sharing'
  | 'settings';

export const SuperAdminView: React.FC = () => {
  const {
    firebaseUser,
    isSuperAdmin,
    platformSettings,
    superAdminSessionToken,
    setSuperAdminSessionToken,
  } = useAuthWorkspace();

  const [statusLoading, setStatusLoading] = useState(true);
  const [envConfigured, setEnvConfigured] = useState(false);
  const [claimed, setClaimed] = useState(false);
  const [passcodeInput, setPasscodeInput] = useState('');
  const [showPasscode, setShowPasscode] = useState(false);
  const [resetMode, setResetMode] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  const [activeTab, setActiveTab] = useState<AdminTab>('pending-approval');
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [notifications, setNotifications] = useState<AdminNotification[]>([]);
  const [sharingRequests, setSharingRequests] = useState<DataSharingRequest[]>([]);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Per-workspace approve expiry / reject reason inputs
  const [expiryMap, setExpiryMap] = useState<Record<string, string>>({});
  const [rejectTarget, setRejectTarget] = useState<Workspace | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  // Platform settings editor
  const [trialDays, setTrialDays] = useState(7);
  const [backupHours, setBackupHours] = useState(24);
  const [appVersion, setAppVersion] = useState(APP_VERSION);
  const [maintenanceMode, setMaintenanceMode] = useState(false);
  const [mapsRegion, setMapsRegion] = useState('IN');
  const [bannerText, setBannerText] = useState('');

  useEffect(() => {
    if (!firebaseUser || !isSuperAdmin) {
      setStatusLoading(false);
      return;
    }
    setStatusLoading(true);
    firebaseUser
      .getIdToken()
      .then((token) =>
        fetch('/api/super-admin/status', {
          headers: {
            Authorization: `Bearer ${token}`,
            ...(superAdminSessionToken ? { 'x-super-admin-session': superAdminSessionToken } : {}),
          },
        })
      )
      .then((res) => res.json())
      .then((data) => {
        setEnvConfigured(Boolean(data.envConfigured));
        setClaimed(Boolean(data.claimed));
        if (!data.sessionValid && superAdminSessionToken) {
          setSuperAdminSessionToken(null);
        }
      })
      .catch(() => undefined)
      .finally(() => setStatusLoading(false));
  }, [firebaseUser, isSuperAdmin, superAdminSessionToken, setSuperAdminSessionToken]);

  useEffect(() => {
    if (!platformSettings) return;
    setTrialDays(platformSettings.trialDurationDays || 7);
    setBackupHours(platformSettings.defaultBackupIntervalHours || 24);
    setAppVersion(platformSettings.appVersion && platformSettings.appVersion !== '1.0.0' ? platformSettings.appVersion : APP_VERSION);
    setMaintenanceMode(Boolean(platformSettings.maintenanceMode));
    setMapsRegion(platformSettings.mapsDefaultRegion || 'IN');
    setBannerText(platformSettings.announcementBanner || '');
  }, [platformSettings]);

  // Real-time Super Admin Firestore collections once passcode session verified
  useEffect(() => {
    if (!isSuperAdmin || !superAdminSessionToken) return;

    const unsubWs = onSnapshot(
      query(collection(db, 'workspaces'), orderBy('createdAt', 'desc')),
      (snap) => setWorkspaces(snap.docs.map((d) => d.data() as Workspace)),
      () => undefined
    );
    const unsubNotif = onSnapshot(
      query(collection(db, 'admin_notifications'), orderBy('createdAt', 'desc')),
      (snap) => setNotifications(snap.docs.map((d) => d.data() as AdminNotification)),
      () => undefined
    );
    const unsubShare = onSnapshot(
      query(collection(db, 'data_sharing_requests'), orderBy('createdAt', 'desc')),
      (snap) => setSharingRequests(snap.docs.map((d) => d.data() as DataSharingRequest)),
      () => undefined
    );

    return () => {
      unsubWs();
      unsubNotif();
      unsubShare();
    };
  }, [isSuperAdmin, superAdminSessionToken]);

  const handlePasscodeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    setAuthError(null);
    setAuthBusy(true);
    try {
      const token = await firebaseUser.getIdToken();
      const endpoint =
        !envConfigured && !claimed
          ? '/api/super-admin/claim'
          : !envConfigured && resetMode
            ? '/api/super-admin/reset-passcode'
            : '/api/super-admin/verify';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ passcode: passcodeInput }),
      });
      const data = await res.json();
      if (!res.ok) {
        setAuthError(data?.error || 'Verification failed.');
        return;
      }
      setSuperAdminSessionToken(data.sessionToken);
      setClaimed(true);
      setResetMode(false);
      setPasscodeInput('');
    } catch {
      setAuthError('Unable to reach Super Admin verification server.');
    } finally {
      setAuthBusy(false);
    }
  };

  const nowMs = Date.now();
  const categorized = useMemo(() => {
    const twoDaysAgo = nowMs - 48 * 60 * 60 * 1000;
    const newRegistrations = workspaces.filter((w) => toMillis(w.createdAt) >= twoDaysAgo);
    const activeTrials = workspaces.filter(
      (w) => w.accountStatus === 'TRIAL' && toMillis(w.trialEndAt) > nowMs
    );
    const expiredTrials = workspaces.filter(
      (w) =>
        (w.accountStatus === 'TRIAL' && toMillis(w.trialEndAt) <= nowMs) ||
        w.accountStatus === 'PENDING_APPROVAL'
    );
    const pendingApproval = workspaces.filter((w) => w.accountStatus === 'PENDING_APPROVAL');
    const approved = workspaces.filter((w) => w.accountStatus === 'APPROVED');
    const rejected = workspaces.filter((w) => w.accountStatus === 'REJECTED');
    const suspended = workspaces.filter((w) => w.accountStatus === 'SUSPENDED');
    return {
      newRegistrations,
      activeTrials,
      expiredTrials,
      pendingApproval,
      approved,
      rejected,
      suspended,
    };
  }, [workspaces, nowMs]);

  const activeList = useMemo(() => {
    switch (activeTab) {
      case 'new-registrations':
        return categorized.newRegistrations;
      case 'active-trials':
        return categorized.activeTrials;
      case 'expired-trials':
        return categorized.expiredTrials;
      case 'pending-approval':
        return categorized.pendingApproval;
      case 'approved':
        return categorized.approved;
      case 'rejected':
        return categorized.rejected;
      case 'suspended':
        return categorized.suspended;
      default:
        return [];
    }
  }, [activeTab, categorized]);

  if (!isSuperAdmin) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
        <p className="text-sm font-semibold text-slate-900">Platform Owner Access Restricted</p>
        <p className="mt-1 text-xs text-slate-500">This panel is reserved exclusively for the designated Platform Owner.</p>
      </div>
    );
  }

  if (statusLoading) {
    return <div className="p-8 text-center text-xs text-slate-500">Checking Super Admin verification status…</div>;
  }

  if (!superAdminSessionToken) {
    const needsFirstRunClaim = !envConfigured && !claimed;
    const isCreatingOrResetting = needsFirstRunClaim || (!envConfigured && resetMode);
    return (
      <div className="max-w-md mx-auto mt-8 rounded-xl border border-slate-200 bg-white p-6 space-y-4 shadow-xs">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-slate-900 flex items-center justify-center text-white">
            <Lock className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-base font-bold text-slate-900">
              {needsFirstRunClaim
                ? 'Claim Platform Owner Passcode'
                : resetMode
                  ? 'Reset Master Passcode'
                  : 'Super Admin Verification'}
            </h1>
            <p className="text-xs text-slate-500">{firebaseUser?.email}</p>
          </div>
        </div>

        <p className="text-xs text-slate-600 leading-relaxed">
          {needsFirstRunClaim
            ? 'First-time Platform Owner setup: choose a strong server-verified passcode (min 8 characters) to lock Super Admin controls. It is hashed with scrypt on the server.'
            : resetMode
              ? 'Signed in as verified Platform Owner. Enter a new Master Passcode (min 8 characters) to replace your forgotten passcode.'
              : 'Enter your server-side Platform Owner passcode to unlock user approvals, trial controls, and global settings.'}
        </p>

        {authError && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">{authError}</div>
        )}

        <form onSubmit={handlePasscodeSubmit} className="space-y-3">
          <div>
            <div className="flex items-center justify-between gap-2 mb-1">
              <label className="block text-xs font-medium text-slate-700">
                {needsFirstRunClaim
                  ? 'Create Super Admin Passcode (min 8 chars)'
                  : resetMode
                    ? 'New Master Passcode (min 8 chars)'
                    : 'Super Admin Passcode'}
              </label>
              {!needsFirstRunClaim && !envConfigured && (
                <button
                  type="button"
                  onClick={() => {
                    setResetMode((prev) => !prev);
                    setAuthError(null);
                    setPasscodeInput('');
                  }}
                  className="text-[11px] font-semibold text-teal-700 hover:text-teal-800 hover:underline cursor-pointer"
                >
                  {resetMode ? 'Back to Verify' : 'Forgot Passcode?'}
                </button>
              )}
            </div>
            <div className="relative">
              <input
                type={showPasscode ? 'text' : 'password'}
                required
                minLength={isCreatingOrResetting ? 8 : 1}
                value={passcodeInput}
                onChange={(e) => setPasscodeInput(e.target.value)}
                placeholder={isCreatingOrResetting ? 'Minimum 8 characters…' : 'Enter passcode…'}
                className="w-full rounded-lg border border-slate-200 pl-3 pr-16 py-2 text-sm"
              />
              <button
                type="button"
                onClick={() => setShowPasscode((prev) => !prev)}
                aria-label={showPasscode ? 'Hide passcode' : 'Show passcode'}
                className="absolute right-2 top-1/2 -translate-y-1/2 inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
              >
                {showPasscode ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                <span>{showPasscode ? 'Hide' : 'Show'}</span>
              </button>
            </div>
          </div>
          <button
            type="submit"
            disabled={authBusy}
            className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
          >
            <KeyRound className="w-4 h-4" />
            {authBusy
              ? 'Verifying…'
              : needsFirstRunClaim
                ? 'Set Passcode & Unlock'
                : resetMode
                  ? 'Reset Passcode & Unlock'
                  : 'Verify & Unlock Controls'}
          </button>
        </form>

        {!needsFirstRunClaim && envConfigured && (
          <p className="text-[11px] text-slate-500 leading-relaxed">
            Forgot your passcode? Since this deployment uses the <code className="font-mono">SUPER_ADMIN_PASSCODE</code> environment variable, update or clear it in your hosting dashboard settings.
          </p>
        )}
      </div>
    );
  }

  const approveWorkspace = async (ws: Workspace) => {
    setActionError(null);
    setActionNotice(null);
    const expStr = expiryMap[ws.workspaceId];
    try {
      await updateDoc(doc(db, 'workspaces', ws.workspaceId), {
        accountStatus: 'APPROVED',
        approvedAt: serverTimestamp(),
        approvedBy: firebaseUser?.email || 'Super Admin',
        accessExpiresAt: expStr ? Timestamp.fromDate(new Date(expStr)) : null,
        rejectionReason: '',
        updatedAt: serverTimestamp(),
      });
      setActionNotice(`Approved workspace "${ws.businessName}".`);
    } catch (err: any) {
      setActionError(formatFirestoreErrorMessage(err) || 'Approval update failed.');
    }
  };

  const extendTrial = async (ws: Workspace, days: number) => {
    setActionError(null);
    setActionNotice(null);
    const base = Math.max(Date.now(), toMillis(ws.trialEndAt));
    const newEnd = Timestamp.fromMillis(base + days * 24 * 60 * 60 * 1000);
    try {
      await updateDoc(doc(db, 'workspaces', ws.workspaceId), {
        accountStatus: 'TRIAL',
        trialEndAt: newEnd,
        updatedAt: serverTimestamp(),
      });
      setActionNotice(`Extended trial by ${days} days for "${ws.businessName}".`);
    } catch (err: any) {
      setActionError(formatFirestoreErrorMessage(err) || 'Trial extension failed.');
    }
  };

  const suspendWorkspace = async (ws: Workspace) => {
    setActionError(null);
    try {
      await updateDoc(doc(db, 'workspaces', ws.workspaceId), {
        accountStatus: 'SUSPENDED',
        updatedAt: serverTimestamp(),
      });
      setActionNotice(`Suspended "${ws.businessName}".`);
    } catch (err: any) {
      setActionError(formatFirestoreErrorMessage(err) || 'Suspend failed.');
    }
  };

  const submitReject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectTarget) return;
    try {
      await updateDoc(doc(db, 'workspaces', rejectTarget.workspaceId), {
        accountStatus: 'REJECTED',
        rejectionReason: rejectReason.trim() || 'Access declined by Platform Owner.',
        updatedAt: serverTimestamp(),
      });
      setActionNotice(`Rejected "${rejectTarget.businessName}".`);
      setRejectTarget(null);
      setRejectReason('');
    } catch (err: any) {
      setActionError(formatFirestoreErrorMessage(err) || 'Reject failed.');
    }
  };

  const handleShareDecision = async (req: DataSharingRequest, status: 'APPROVED' | 'REJECTED') => {
    try {
      await updateDoc(doc(db, 'data_sharing_requests', req.requestId), {
        status,
        updatedAt: serverTimestamp(),
      });
      setActionNotice(`Data sharing request marked ${status}.`);
    } catch (err: any) {
      setActionError(formatFirestoreErrorMessage(err) || 'Failed to update sharing request.');
    }
  };

  const handleSaveGlobalSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    try {
      await setDoc(doc(db, 'platform_settings', 'global'), {
        settingId: 'global',
        trialDurationDays: Number(trialDays),
        defaultBackupIntervalHours: Number(backupHours),
        appVersion: appVersion.trim() || APP_VERSION,
        maintenanceMode,
        mapsDefaultRegion: mapsRegion.trim().toUpperCase() || 'IN',
        announcementBanner: bannerText.trim(),
        updatedBy: firebaseUser?.email || 'Super Admin',
        updatedAt: serverTimestamp(),
      });
      setActionNotice('Global platform settings saved.');
    } catch (err: any) {
      setActionError(formatFirestoreErrorMessage(err) || 'Unable to save platform settings.');
    }
  };

  const unreadNotifs = notifications.filter((n) => !n.isRead);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Platform Owner Control Center</h1>
          <p className="text-xs text-slate-500">
            Manage all independent user accounts, 7-day trial approvals, global Maps settings, and data-sharing requests
          </p>
        </div>
        <button
          type="button"
          onClick={() => setSuperAdminSessionToken(null)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
        >
          <Lock className="w-3.5 h-3.5" /> Lock Admin Session
        </button>
      </div>

      {/* Platform Usage KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3.5">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">Total Workspaces</div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-slate-900">{workspaces.length}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">Active Trials</div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-teal-700">{categorized.activeTrials.length}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">Pending Approval</div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-amber-700">{categorized.pendingApproval.length}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">Approved Users</div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-emerald-700">{categorized.approved.length}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">Unread Alerts</div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-rose-700">{unreadNotifs.length}</div>
        </div>
      </div>

      {actionNotice && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800">{actionNotice}</div>
      )}
      {actionError && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-800">{actionError}</div>
      )}

      {/* Unread Admin Notifications */}
      {unreadNotifs.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 space-y-2">
          <div className="flex items-center gap-2 text-xs font-bold text-amber-900">
            <Bell className="w-4 h-4" /> Admin Action Alerts ({unreadNotifs.length})
          </div>
          <ul className="space-y-1.5 text-xs text-amber-900">
            {unreadNotifs.slice(0, 5).map((n) => (
              <li key={n.notifId} className="flex items-center justify-between gap-3">
                <span>
                  {n.message} ({n.ownerEmail})
                </span>
                <button
                  type="button"
                  onClick={() => void updateDoc(doc(db, 'admin_notifications', n.notifId), { isRead: true })}
                  className="text-[11px] font-semibold underline shrink-0 cursor-pointer"
                >
                  Mark Read
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-slate-200 pb-2">
        {(
          [
            ['pending-approval', `Pending Approval (${categorized.pendingApproval.length})`],
            ['active-trials', `Active Trial (${categorized.activeTrials.length})`],
            ['expired-trials', `Expired Trial (${categorized.expiredTrials.length})`],
            ['new-registrations', `New Registrations (${categorized.newRegistrations.length})`],
            ['approved', `Approved (${categorized.approved.length})`],
            ['rejected', `Rejected (${categorized.rejected.length})`],
            ['suspended', `Suspended (${categorized.suspended.length})`],
            ['sharing', `Data Sharing (${sharingRequests.length})`],
            ['settings', 'Platform Settings'],
          ] as Array<[AdminTab, string]>
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setActiveTab(id)}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer whitespace-nowrap ${
              activeTab === id ? 'bg-slate-900 text-white' : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Tab Content */}
      {activeTab === 'settings' ? (
        <form onSubmit={handleSaveGlobalSettings} className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          <h2 className="text-sm font-bold text-slate-900">Global Platform Configuration</h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Default Trial Duration (Days)</label>
              <input
                type="number"
                min={1}
                max={90}
                value={trialDays}
                onChange={(e) => setTrialDays(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Backup Interval (Hours)</label>
              <input
                type="number"
                min={1}
                max={168}
                value={backupHours}
                onChange={(e) => setBackupHours(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">App Version</label>
              <input
                type="text"
                value={appVersion}
                onChange={(e) => setAppVersion(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Google Maps Region Code</label>
              <input
                type="text"
                maxLength={4}
                value={mapsRegion}
                onChange={(e) => setMapsRegion(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Global Announcement Banner</label>
              <input
                type="text"
                value={bannerText}
                onChange={(e) => setBannerText(e.target.value)}
                placeholder="Optional notice displayed to workspaces…"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
              />
            </div>
          </div>
          <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={maintenanceMode}
              onChange={(e) => setMaintenanceMode(e.target.checked)}
              className="rounded border-slate-300"
            />
            Enable Platform Maintenance Mode
          </label>
          <div className="flex justify-end">
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" /> Save Global Settings
            </button>
          </div>
        </form>
      ) : activeTab === 'sharing' ? (
        <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
          {sharingRequests.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">No data-sharing requests submitted yet.</div>
          ) : (
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase text-slate-500">
                  <th className="py-3 px-4">From Workspace</th>
                  <th className="py-3 px-4">To User Email</th>
                  <th className="py-3 px-4">Records</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {sharingRequests.map((req) => (
                  <tr key={req.requestId}>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900">{req.fromOwnerEmail}</div>
                      <div className="text-[11px] text-slate-500">{req.notes || 'No notes'}</div>
                    </td>
                    <td className="py-3 px-4 font-mono text-slate-800">{req.toOwnerEmail}</td>
                    <td className="py-3 px-4 font-mono tabular-nums">{req.recordCount}</td>
                    <td className="py-3 px-4 font-semibold">{req.status}</td>
                    <td className="py-3 px-4 text-right space-x-2">
                      {req.status === 'PENDING' && (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleShareDecision(req, 'APPROVED')}
                            className="rounded bg-teal-600 px-2.5 py-1 text-white font-semibold cursor-pointer"
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleShareDecision(req, 'REJECTED')}
                            className="rounded border border-rose-200 px-2.5 py-1 text-rose-700 font-semibold cursor-pointer"
                          >
                            Reject
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ) : (
        <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
          {activeList.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              <Users className="w-7 h-7 text-slate-300 mx-auto mb-2" />
              No accounts in this category.
            </div>
          ) : (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th className="py-3 px-4">Workspace &amp; Owner</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Trial End / Expiry</th>
                  <th className="py-3 px-4">Optional Expiry</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {activeList.map((ws) => (
                  <tr key={ws.workspaceId} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900">{ws.businessName}</div>
                      <div className="text-[11px] text-slate-500">
                        {ws.ownerName} · <span className="font-mono">{ws.ownerEmail}</span>
                      </div>
                      <div className="text-[11px] font-mono text-slate-400">
                        {ws.workspaceId} · Created {formatDateTime(ws.createdAt)}
                      </div>
                    </td>
                    <td className="py-3 px-4 font-semibold text-slate-800">{ws.accountStatus}</td>
                    <td className="py-3 px-4 font-mono tabular-nums text-slate-600">
                      <div>Trial: {formatDateOnly(ws.trialEndAt)}</div>
                      {ws.accessExpiresAt && <div>Access: {formatDateOnly(ws.accessExpiresAt)}</div>}
                    </td>
                    <td className="py-3 px-4">
                      <input
                        type="date"
                        value={expiryMap[ws.workspaceId] || ''}
                        onChange={(e) => setExpiryMap((m) => ({ ...m, [ws.workspaceId]: e.target.value }))}
                        className="rounded border border-slate-200 px-2 py-1 text-[11px]"
                      />
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex flex-wrap justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => void approveWorkspace(ws)}
                          className="inline-flex items-center gap-1 rounded bg-teal-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-teal-700 cursor-pointer"
                        >
                          <CheckCircle2 className="w-3 h-3" /> {ws.accountStatus === 'SUSPENDED' || ws.accountStatus === 'REJECTED' ? 'Reactivate' : 'Approve'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void extendTrial(ws, 7)}
                          className="inline-flex items-center gap-1 rounded border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                        >
                          <Clock className="w-3 h-3" /> +7d Trial
                        </button>
                        {ws.accountStatus !== 'SUSPENDED' && (
                          <button
                            type="button"
                            onClick={() => void suspendWorkspace(ws)}
                            className="inline-flex items-center gap-1 rounded border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800 hover:bg-amber-100 cursor-pointer"
                          >
                            <ShieldAlert className="w-3 h-3" /> Suspend
                          </button>
                        )}
                        {ws.accountStatus !== 'REJECTED' && (
                          <button
                            type="button"
                            onClick={() => {
                              setRejectTarget(ws);
                              setRejectReason('');
                            }}
                            className="inline-flex items-center gap-1 rounded border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-100 cursor-pointer"
                          >
                            <XCircle className="w-3 h-3" /> Reject
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {rejectTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={submitReject} className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 space-y-4">
            <h3 className="text-base font-bold text-slate-900">Reject Account Access</h3>
            <p className="text-xs text-slate-600">
              Provide a reason for rejecting <span className="font-semibold">{rejectTarget.businessName}</span>:
            </p>
            <textarea
              rows={3}
              required
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Reason shown to workspace owner..."
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                className="rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 cursor-pointer"
              >
                Confirm Rejection
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
