import React, { useMemo, useState } from 'react';
import { CalendarCheck, CheckCircle2, Plus } from 'lucide-react';
import { useAuthWorkspace } from '../contexts/AuthWorkspaceContext';
import { formatDateOnly, formatDateTime, toMillis } from '../lib/geo';
import { formatFirestoreErrorMessage } from '../lib/firebase';

export const VisitsView: React.FC = () => {
  const { activeMedicals, visits, permissions, logVisit, updateVisitFollowUp } = useAuthWorkspace();

  const [showForm, setShowForm] = useState(false);
  const [medicalId, setMedicalId] = useState('');
  const [visitDateStr, setVisitDateStr] = useState(() => {
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}`;
  });
  const [notes, setNotes] = useState('');
  const [followUpDate, setFollowUpDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [staffFilter, setStaffFilter] = useState('');
  const [followUpFilter, setFollowUpFilter] = useState<'ALL' | 'PENDING' | 'COMPLETED'>('ALL');
  const [monthFilter, setMonthFilter] = useState(() => new Date().toISOString().slice(0, 7));

  const staffNames = useMemo(
    () => Array.from(new Set(visits.map((v) => v.staffName))).filter(Boolean),
    [visits]
  );

  const summary = useMemo(() => {
    const now = new Date();
    const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const startMonth = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    return {
      today: visits.filter((v) => toMillis(v.visitAt) >= startToday).length,
      month: visits.filter((v) => toMillis(v.visitAt) >= startMonth).length,
      pendingFollowUps: visits.filter((v) => v.followUpStatus === 'PENDING').length,
    };
  }, [visits]);

  const filteredVisits = useMemo(() => {
    return visits.filter((v) => {
      if (staffFilter && v.staffName !== staffFilter) return false;
      if (followUpFilter !== 'ALL' && v.followUpStatus !== followUpFilter) return false;
      if (monthFilter) {
        const d = new Date(toMillis(v.visitAt));
        const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        if (ym !== monthFilter) return false;
      }
      return true;
    });
  }, [visits, staffFilter, followUpFilter, monthFilter]);

  const handleLogSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const med = activeMedicals.find((m) => m.medicalId === medicalId);
    if (!med) {
      setError('Select a medical store.');
      return;
    }
    setBusy(true);
    try {
      await logVisit({
        medicalId: med.medicalId,
        medicalName: med.name,
        visitAt: new Date(visitDateStr),
        notes,
        nextFollowUpAt: followUpDate ? new Date(followUpDate) : null,
      });
      setNotes('');
      setFollowUpDate('');
      setShowForm(false);
    } catch (err: any) {
      setError(formatFirestoreErrorMessage(err) || 'Unable to log visit.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Visits &amp; Follow-Ups</h1>
          <p className="text-xs text-slate-500">
            Daily &amp; monthly field visit logs · <span className="tabular-nums font-semibold text-slate-700">{summary.today}</span> today ·{' '}
            <span className="tabular-nums font-semibold text-slate-700">{summary.month}</span> this month ·{' '}
            <span className="tabular-nums font-semibold text-amber-700">{summary.pendingFollowUps}</span> pending follow-ups
          </p>
        </div>

        {permissions.canLogVisits && (
          <button
            type="button"
            onClick={() => setShowForm((s) => !s)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-700 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            {showForm ? 'Close Form' : 'Log Store Visit'}
          </button>
        )}
      </div>

      {showForm && (
        <form onSubmit={handleLogSubmit} className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          <h2 className="text-sm font-bold text-slate-900">Record New Medical Store Visit</h2>
          {error && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">{error}</div>
          )}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Medical Store *</label>
              <select
                required
                value={medicalId}
                onChange={(e) => setMedicalId(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
              >
                <option value="">Choose store…</option>
                {activeMedicals.map((m) => (
                  <option key={m.medicalId} value={m.medicalId}>
                    {m.name} ({m.city})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Visit Date &amp; Time *</label>
              <input
                type="datetime-local"
                required
                value={visitDateStr}
                onChange={(e) => setVisitDateStr(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Next Follow-Up Date</label>
              <input
                type="date"
                value={followUpDate}
                onChange={(e) => setFollowUpDate(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Visit Notes *</label>
            <textarea
              rows={2}
              required
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Summary of meeting, requirements, or order details..."
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
            />
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={busy}
              className="rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700 cursor-pointer"
            >
              {busy ? 'Saving…' : 'Save Visit Log'}
            </button>
          </div>
        </form>
      )}

      {/* Filter Bar */}
      <div className="rounded-xl border border-slate-200 bg-white p-3.5 grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <label className="block text-[11px] font-medium text-slate-500 mb-1">Month</label>
          <input
            type="month"
            value={monthFilter}
            onChange={(e) => setMonthFilter(e.target.value)}
            className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs"
          />
        </div>
        <div>
          <label className="block text-[11px] font-medium text-slate-500 mb-1">Staff Member</label>
          <select
            value={staffFilter}
            onChange={(e) => setStaffFilter(e.target.value)}
            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs"
          >
            <option value="">All Staff &amp; Owner</option>
            {staffNames.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-[11px] font-medium text-slate-500 mb-1">Follow-Up Status</label>
          <select
            value={followUpFilter}
            onChange={(e) => setFollowUpFilter(e.target.value as any)}
            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs"
          >
            <option value="ALL">All Visits</option>
            <option value="PENDING">Pending Follow-Up</option>
            <option value="COMPLETED">Completed Follow-Up</option>
          </select>
        </div>
      </div>

      {filteredVisits.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center space-y-2">
          <CalendarCheck className="w-8 h-8 text-teal-600 mx-auto" />
          <p className="text-sm font-semibold text-slate-900">No visit records for selected filters</p>
        </div>
      ) : (
        <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <th className="py-3 px-4">Visit Date</th>
                <th className="py-3 px-4">Medical Store</th>
                <th className="py-3 px-4">Staff</th>
                <th className="py-3 px-4">Notes</th>
                <th className="py-3 px-4">Next Follow-Up</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {filteredVisits.map((v) => (
                <tr key={v.visitId} className="hover:bg-slate-50/70">
                  <td className="py-3 px-4 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                    {formatDateTime(v.visitAt)}
                  </td>
                  <td className="py-3 px-4 font-semibold text-slate-900">{v.medicalName}</td>
                  <td className="py-3 px-4 text-slate-700">{v.staffName}</td>
                  <td className="py-3 px-4 text-slate-600 max-w-xs">{v.notes}</td>
                  <td className="py-3 px-4 whitespace-nowrap">
                    {v.followUpStatus === 'NONE' ? (
                      <span className="text-slate-400">—</span>
                    ) : (
                      <div className="flex items-center gap-2">
                        <span
                          className={`font-mono tabular-nums ${
                            v.followUpStatus === 'PENDING' ? 'text-amber-700 font-semibold' : 'text-emerald-700'
                          }`}
                        >
                          {formatDateOnly(v.nextFollowUpAt)} · {v.followUpStatus}
                        </span>
                        {v.followUpStatus === 'PENDING' && (
                          <button
                            type="button"
                            onClick={() => void updateVisitFollowUp(v.visitId, 'COMPLETED')}
                            className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100 cursor-pointer"
                          >
                            <CheckCircle2 className="w-3 h-3" /> Done
                          </button>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
