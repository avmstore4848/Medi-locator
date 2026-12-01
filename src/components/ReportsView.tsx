import React, { useMemo } from 'react';
import { BarChart3, Download } from 'lucide-react';
import { useAuthWorkspace } from '../contexts/AuthWorkspaceContext';
import { exportMedicalsToCsv, formatDateOnly, toMillis } from '../lib/geo';

export const ReportsView: React.FC = () => {
  const { activeMedicals, visits, staffMembers, permissions, recordExportLog } = useAuthWorkspace();

  const stateBreakdown = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const m of activeMedicals) {
      const k = m.state || 'Unspecified';
      counts[k] = (counts[k] || 0) + 1;
    }
    return Object.entries(counts)
      .map(([state, count]) => ({ state, count }))
      .sort((a, b) => b.count - a.count);
  }, [activeMedicals]);

  const districtBreakdown = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const m of activeMedicals) {
      const k = `${m.district || 'Unspecified'}, ${m.state || 'India'}`;
      counts[k] = (counts[k] || 0) + 1;
    }
    return Object.entries(counts)
      .map(([district, count]) => ({ district, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 15);
  }, [activeMedicals]);

  const monthlyVisits = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const v of visits) {
      const ms = toMillis(v.visitAt);
      if (!ms) continue;
      const d = new Date(ms);
      const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      counts[ym] = (counts[ym] || 0) + 1;
    }
    return Object.entries(counts)
      .map(([month, count]) => ({ month, count }))
      .sort((a, b) => b.month.localeCompare(a.month))
      .slice(0, 12);
  }, [visits]);

  const staffPerformance = useMemo(() => {
    const map: Record<string, { name: string; visits: number; followUpsPending: number; storesAdded: number }> = {};
    for (const s of staffMembers) {
      map[s.staffUid] = { name: s.name, visits: 0, followUpsPending: 0, storesAdded: 0 };
    }
    for (const v of visits) {
      if (!map[v.staffUid]) {
        map[v.staffUid] = { name: v.staffName, visits: 0, followUpsPending: 0, storesAdded: 0 };
      }
      map[v.staffUid].visits += 1;
      if (v.followUpStatus === 'PENDING') map[v.staffUid].followUpsPending += 1;
    }
    for (const m of activeMedicals) {
      if (!map[m.addedBy]) {
        map[m.addedBy] = { name: m.addedByName, visits: 0, followUpsPending: 0, storesAdded: 0 };
      }
      map[m.addedBy].storesAdded += 1;
    }
    return Object.values(map).sort((a, b) => b.visits - a.visits);
  }, [staffMembers, visits, activeMedicals]);

  const pendingFollowUps = useMemo(
    () => visits.filter((v) => v.followUpStatus === 'PENDING'),
    [visits]
  );

  if (!permissions.canViewReports) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
        <p className="text-sm font-semibold text-slate-900">Reports Access Restricted</p>
        <p className="mt-1 text-xs text-slate-500">Ask your Workspace Admin to grant View Reports permission.</p>
      </div>
    );
  }

  const maxStateCount = stateBreakdown[0]?.count || 1;

  const handleDownloadFullReportCsv = async () => {
    const csv = exportMedicalsToCsv(activeMedicals);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `medi_locator_report_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    await recordExportLog('CSV', activeMedicals.length);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Workspace Reports</h1>
          <p className="text-xs text-slate-500">
            Medical store coverage, state &amp; district breakdown, monthly visits, and staff performance
          </p>
        </div>
        {permissions.canExportData && (
          <button
            type="button"
            onClick={() => void handleDownloadFullReportCsv()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Export Store CSV
          </button>
        )}
      </div>

      {/* Summary KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">Active Stores</div>
          <div className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">{activeMedicals.length}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">States Covered</div>
          <div className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">{stateBreakdown.length}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">Total Logged Visits</div>
          <div className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">{visits.length}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">Pending Follow-Ups</div>
          <div className="mt-1 text-2xl font-bold text-amber-700 tabular-nums">{pendingFollowUps.length}</div>
        </div>
      </div>

      {/* State & District Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
            <BarChart3 className="w-4 h-4 text-teal-600" />
            <h2 className="text-sm font-bold text-slate-900">State-wise Medical Stores</h2>
          </div>
          {stateBreakdown.length === 0 ? (
            <p className="text-xs text-slate-500">No medical store data yet.</p>
          ) : (
            <div className="space-y-3">
              {stateBreakdown.map((item) => (
                <div key={item.state} className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="font-medium text-slate-800">{item.state}</span>
                    <span className="font-mono tabular-nums font-semibold text-slate-900">{item.count}</span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full bg-teal-600 rounded-full"
                      style={{ width: `${Math.max(4, Math.round((item.count / maxStateCount) * 100))}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          <h2 className="text-sm font-bold text-slate-900 border-b border-slate-100 pb-3">
            Top Districts Report
          </h2>
          {districtBreakdown.length === 0 ? (
            <p className="text-xs text-slate-500">No district records yet.</p>
          ) : (
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="text-slate-400 border-b border-slate-100">
                  <th className="py-2 font-medium">District, State</th>
                  <th className="py-2 text-right font-medium">Stores</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {districtBreakdown.map((d) => (
                  <tr key={d.district}>
                    <td className="py-2 text-slate-800">{d.district}</td>
                    <td className="py-2 text-right font-mono tabular-nums font-semibold text-slate-900">{d.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Staff Performance + Monthly Visits */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
          <h2 className="text-sm font-bold text-slate-900 border-b border-slate-100 pb-3">Staff Performance Report</h2>
          {staffPerformance.length === 0 ? (
            <p className="text-xs text-slate-500">No activity recorded yet.</p>
          ) : (
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="text-slate-400 border-b border-slate-100">
                  <th className="py-2 font-medium">Member</th>
                  <th className="py-2 text-right font-medium">Stores Added</th>
                  <th className="py-2 text-right font-medium">Visits Logged</th>
                  <th className="py-2 text-right font-medium">Pending Follow-Ups</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {staffPerformance.map((s) => (
                  <tr key={s.name}>
                    <td className="py-2 font-semibold text-slate-900">{s.name}</td>
                    <td className="py-2 text-right font-mono tabular-nums">{s.storesAdded}</td>
                    <td className="py-2 text-right font-mono tabular-nums">{s.visits}</td>
                    <td className="py-2 text-right font-mono tabular-nums text-amber-700">{s.followUpsPending}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
          <h2 className="text-sm font-bold text-slate-900 border-b border-slate-100 pb-3">
            Monthly Visits &amp; Follow-Ups Due
          </h2>
          {monthlyVisits.length === 0 ? (
            <p className="text-xs text-slate-500">No visits logged yet.</p>
          ) : (
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="text-slate-400 border-b border-slate-100">
                  <th className="py-2 font-medium">Month</th>
                  <th className="py-2 text-right font-medium">Visit Count</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {monthlyVisits.map((m) => (
                  <tr key={m.month}>
                    <td className="py-2 font-mono text-slate-800">{m.month}</td>
                    <td className="py-2 text-right font-mono tabular-nums font-semibold text-teal-700">{m.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {pendingFollowUps.length > 0 && (
            <div className="pt-3 border-t border-slate-100">
              <div className="text-xs font-semibold text-slate-700 mb-2">Upcoming Follow-Ups</div>
              <ul className="space-y-1.5 text-xs">
                {pendingFollowUps.slice(0, 6).map((f) => (
                  <li key={f.visitId} className="flex justify-between text-slate-600">
                    <span className="truncate">{f.medicalName} ({f.staffName})</span>
                    <span className="font-mono tabular-nums text-amber-700 shrink-0">
                      {formatDateOnly(f.nextFollowUpAt)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
