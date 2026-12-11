import React, { useMemo, useState } from 'react';
import { Eye, EyeOff, Shield, Trash2, UserCheck, UserPlus, UserX } from 'lucide-react';
import { StaffPermissions } from '../types';
import { useAuthWorkspace } from '../contexts/AuthWorkspaceContext';
import { formatDateTime } from '../lib/geo';
import { formatFirestoreErrorMessage } from '../lib/firebase';

const PERM_LABELS: Array<{ key: keyof StaffPermissions; label: string }> = [
  { key: 'canAddMedical', label: 'Add Medical' },
  { key: 'canEditMedical', label: 'Edit Medical' },
  { key: 'canDeleteMedical', label: 'Delete Medical' },
  { key: 'canLogVisits', label: 'Log Visits' },
  { key: 'canViewReports', label: 'View Reports' },
  { key: 'canExportData', label: 'Export Data' },
];

export const StaffManagementView: React.FC = () => {
  const {
    isWorkspaceOwner,
    staffMembers,
    staffInvites,
    activityLogs,
    createStaffAccount,
    updateStaffMember,
    removeStaffMember,
    revokeStaffInvite,
  } = useAuthWorkspace();

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [tempPassword, setTempPassword] = useState('');
  const [showTempPassword, setShowTempPassword] = useState(false);
  const [perms, setPerms] = useState<StaffPermissions>({
    canAddMedical: true,
    canEditMedical: true,
    canDeleteMedical: false,
    canLogVisits: true,
    canViewReports: true,
    canExportData: false,
  });

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const pendingInvites = useMemo(
    () => staffInvites.filter((i) => i.status === 'PENDING'),
    [staffInvites]
  );

  const staffLogs = useMemo(
    () => activityLogs.filter((l) => l.actorRole === 'STAFF').slice(0, 15),
    [activityLogs]
  );

  if (!isWorkspaceOwner) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
        <p className="text-sm font-semibold text-slate-900">Workspace Admin Access Required</p>
        <p className="mt-1 text-xs text-slate-500">Only the Workspace Owner can add or manage staff accounts.</p>
      </div>
    );
  }

  const handleCreateStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await createStaffAccount({
        name,
        email,
        phone,
        tempPassword: tempPassword.trim() || undefined,
        permissions: perms,
      });
      setName('');
      setEmail('');
      setPhone('');
      setTempPassword('');
      setNotice(
        res.warning ||
          (res.mode === 'DIRECT_AND_INVITE'
            ? 'Staff account provisioned inside your private workspace. Verification email sent.'
            : 'Staff invite created. Ask staff member to sign in with that exact verified email to join your workspace.')
      );
    } catch (err: any) {
      setError(formatFirestoreErrorMessage(err) || 'Unable to create staff member.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Staff Management</h1>
        <p className="text-xs text-slate-500">
          Create isolated staff accounts, configure permissions, and track field activity inside your workspace only.
        </p>
      </div>

      {/* Add Staff Form */}
      <form onSubmit={handleCreateStaff} className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
          <UserPlus className="w-4 h-4 text-teal-600" />
          <h2 className="text-sm font-bold text-slate-900">Add Staff Member</h2>
        </div>

        {notice && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800">
            {notice}
          </div>
        )}
        {error && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800">
            {error}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Staff Full Name *</label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Amit Verma"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Staff Email *</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="staff@company.com"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Phone Number</label>
            <input
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="10-digit mobile"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Temp Password (Optional)</label>
            <div className="relative">
              <input
                type={showTempPassword ? 'text' : 'password'}
                minLength={6}
                value={tempPassword}
                onChange={(e) => setTempPassword(e.target.value)}
                placeholder="Min 6 chars or leave blank for Google invite"
                className="w-full rounded-lg border border-slate-200 pl-3 pr-9 py-2 text-xs"
              />
              <button
                type="button"
                onClick={() => setShowTempPassword((prev) => !prev)}
                aria-label={showTempPassword ? 'Hide password' : 'Show password'}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-800 cursor-pointer"
              >
                {showTempPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>
        </div>

        <div>
          <span className="block text-xs font-semibold text-slate-700 mb-2">Role Permissions</span>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
            {PERM_LABELS.map((p) => (
              <label
                key={p.key}
                className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-700 cursor-pointer hover:bg-slate-50"
              >
                <input
                  type="checkbox"
                  checked={perms[p.key]}
                  onChange={(e) => setPerms((prev) => ({ ...prev, [p.key]: e.target.checked }))}
                  className="rounded border-slate-300 text-teal-600"
                />
                {p.label}
              </label>
            ))}
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={busy}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700 cursor-pointer disabled:opacity-60"
          >
            <UserPlus className="w-3.5 h-3.5" />
            {busy ? 'Provisioning…' : 'Create Staff Account'}
          </button>
        </div>
      </form>

      {/* Pending Invites */}
      {pendingInvites.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
          <h2 className="text-sm font-bold text-slate-900">Pending Staff Invites ({pendingInvites.length})</h2>
          <div className="divide-y divide-slate-100">
            {pendingInvites.map((inv) => (
              <div key={inv.inviteId} className="py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div>
                  <span className="font-semibold text-slate-900">{inv.name}</span> ·{' '}
                  <span className="font-mono text-slate-600">{inv.email}</span>
                  <div className="text-[11px] text-slate-400">Waiting for staff member to sign in with verified email</div>
                </div>
                <button
                  type="button"
                  onClick={() => void revokeStaffInvite(inv.inviteId)}
                  className="rounded-lg border border-rose-200 px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-50 cursor-pointer"
                >
                  Revoke Invite
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Active & Disabled Staff List */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-teal-600" />
            <h2 className="text-sm font-bold text-slate-900">Workspace Staff Accounts ({staffMembers.length})</h2>
          </div>
        </div>

        {staffMembers.length === 0 ? (
          <p className="py-6 text-center text-xs text-slate-500">No active staff members added to this workspace yet.</p>
        ) : (
          <div className="space-y-4">
            {staffMembers.map((member) => (
              <div key={member.staffUid} className="rounded-lg border border-slate-200 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-bold text-slate-900">{member.name}</span>
                      <span
                        className={`text-[11px] font-semibold ${
                          member.status === 'ACTIVE' ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        · {member.status}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 font-mono">
                      {member.email} {member.phone ? `· ${member.phone}` : ''}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        void updateStaffMember(member.staffUid, {
                          status: member.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE',
                        })
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      {member.status === 'ACTIVE' ? (
                        <>
                          <UserX className="w-3.5 h-3.5 text-amber-600" /> Disable
                        </>
                      ) : (
                        <>
                          <UserCheck className="w-3.5 h-3.5 text-emerald-600" /> Enable
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => void removeStaffMember(member.staffUid)}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> Remove
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 pt-2 border-t border-slate-100">
                  {PERM_LABELS.map((p) => (
                    <label key={p.key} className="flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(member.permissions[p.key])}
                        onChange={(e) =>
                          void updateStaffMember(member.staffUid, {
                            permissions: {
                              ...member.permissions,
                              [p.key]: e.target.checked,
                            },
                          })
                        }
                        className="rounded border-slate-300 text-teal-600"
                      />
                      {p.label}
                    </label>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Staff Activity Tracking */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
        <h2 className="text-sm font-bold text-slate-900">Staff Activity Log</h2>
        {staffLogs.length === 0 ? (
          <p className="text-xs text-slate-500">No staff actions recorded yet.</p>
        ) : (
          <ul className="divide-y divide-slate-100 text-xs">
            {staffLogs.map((l) => (
              <li key={l.logId} className="py-2 flex items-center justify-between gap-4">
                <span>
                  <span className="font-semibold text-slate-900">{l.actorName}</span> · {l.action}{' '}
                  {l.targetName ? `(${l.targetName})` : ''}
                </span>
                <span className="font-mono tabular-nums text-slate-400 shrink-0">{formatDateTime(l.createdAt)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
};
