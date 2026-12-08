import React, { useMemo } from 'react';
import {
  Activity,
  Building2,
  CalendarCheck,
  Compass,
  Download,
  FolderTree,
  Layers,
  Map as MapIcon,
  MapPin,
  Package,
  Plus,
  ShieldCheck,
  Star,
  Users,
} from 'lucide-react';
import { AppView, MedicalStore } from '../types';
import { useAuthWorkspace } from '../contexts/AuthWorkspaceContext';
import { useLanguage } from '../contexts/LanguageContext';
import { downloadMedicalsExcelCsv, formatDateOnly, formatDateTime, toMillis } from '../lib/geo';
import { GoogleMapsAutoSyncBanner } from './GoogleMapsAutoSyncBanner';

interface DashboardViewProps {
  onNavigate: (view: AppView) => void;
  onOpenAddMedical: () => void;
  onSelectMedical: (med: MedicalStore) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  onNavigate,
  onOpenAddMedical,
  onSelectMedical,
}) => {
  const {
    workspace,
    activeMedicals,
    visits,
    activityLogs,
    trialDaysRemaining,
    permissions,
    isWorkspaceOwner,
    backups,
    mapsApiKey,
    recordExportLog,
  } = useAuthWorkspace();
  const { lang, t } = useLanguage();

  const stats = useMemo(() => {
    const statesSet = new Set(activeMedicals.map((m) => m.state.trim()).filter(Boolean));
    const districtsSet = new Set(
      activeMedicals.map((m) => `${m.state.trim()}::${m.district.trim()}`).filter((x) => !x.endsWith('::'))
    );
    const favoriteCount = activeMedicals.filter((m) => m.isFavorite).length;
    const visitedMedIds = new Set(visits.map((v) => v.medicalId));
    const workingStoresCount = activeMedicals.filter(
      (m) => (m.visitCount || 0) > 0 || visitedMedIds.has(m.medicalId)
    ).length;

    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1).getTime();

    const todaysVisits = visits.filter((v) => toMillis(v.visitAt) >= startOfToday).length;
    const monthlyVisits = visits.filter((v) => toMillis(v.visitAt) >= startOfMonth).length;
    const pendingFollowUps = visits.filter((v) => v.followUpStatus === 'PENDING').length;

    return {
      totalStores: activeMedicals.length,
      workingStoresCount,
      totalStates: statesSet.size,
      totalDistricts: districtsSet.size,
      favoriteCount,
      todaysVisits,
      monthlyVisits,
      pendingFollowUps,
    };
  }, [activeMedicals, visits]);

  const recentFavorites = useMemo(
    () => activeMedicals.filter((m) => m.isFavorite).slice(0, 5),
    [activeMedicals]
  );

  const staffActivity = useMemo(
    () => activityLogs.filter((a) => a.actorRole === 'STAFF').slice(0, 6),
    [activityLogs]
  );

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            {workspace?.businessName || 'Workspace Overview'}
          </h1>
          <p className="mt-1 text-xs text-slate-500">
            Workspace ID: <span className="font-mono">{workspace?.workspaceId}</span> · Status:{' '}
            <span className="font-semibold text-slate-700">{workspace?.accountStatus}</span>
            {workspace?.accountStatus === 'TRIAL' && (
              <> · <span className="tabular-nums font-semibold text-teal-700">{trialDaysRemaining} days left in trial</span></>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('my-map')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-teal-300 bg-teal-50 px-3.5 py-2 text-xs font-semibold text-teal-900 hover:bg-teal-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <MapPin className="w-4 h-4 text-teal-700" />
            {t('navMyMap')} ({stats.totalStores})
          </button>
          <button
            type="button"
            onClick={() => onNavigate('district-map')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-xs font-semibold text-indigo-900 hover:bg-indigo-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Layers className="w-4 h-4 text-indigo-700" />
            {t('navDistrictMap')}
          </button>
          <button
            type="button"
            onClick={() => onNavigate('nearby')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Compass className="w-4 h-4 text-teal-600" />
            {t('navNearby')}
          </button>
          <button
            type="button"
            onClick={() => onNavigate('district-directory')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FolderTree className="w-4 h-4 text-teal-600" />
            {t('navDistrictDir')}
          </button>
          <button
            type="button"
            onClick={() => onNavigate('wholesale-agencies')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3.5 py-2 text-xs font-semibold text-blue-800 hover:bg-blue-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Package className="w-4 h-4 text-blue-700" />
            {t('navWholesale')}
          </button>
          {permissions.canExportData && activeMedicals.length > 0 && (
            <button
              type="button"
              onClick={() => {
                downloadMedicalsExcelCsv(activeMedicals, 'my_working_medicals');
                void recordExportLog('CSV', activeMedicals.length);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-4 h-4 text-emerald-700" />
              {t('downloadExcel')}
            </button>
          )}
          {permissions.canAddMedical && (
            <button
              type="button"
              onClick={onOpenAddMedical}
              className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              {t('addMedical')}
            </button>
          )}
        </div>
      </div>

      {/* Google Maps Auto-Sync Monitor */}
      {mapsApiKey && <GoogleMapsAutoSyncBanner />}

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <button
          type="button"
          onClick={() => onNavigate('my-map')}
          className="text-left rounded-xl border border-teal-200 bg-teal-50/60 p-4 hover:border-teal-400 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs font-medium text-teal-800">
            <span>{t('myTotalMedicals')}</span>
            <Building2 className="w-4 h-4 text-teal-700" />
          </div>
          <div className="mt-2 text-2xl font-bold text-teal-950 tabular-nums">{stats.totalStores}</div>
          <div className="mt-1 text-xs text-teal-800">
            {stats.workingStoresCount} {t('visitedWorking')} · {lang === 'gu' ? 'મેપ પર જુઓ →' : 'Open Map →'}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('district-directory')}
          className="text-left rounded-xl border border-slate-200 bg-white p-4 hover:border-teal-300 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>States &amp; Districts</span>
            <MapPin className="w-4 h-4 text-teal-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {stats.totalStates} <span className="text-sm font-normal text-slate-400">/</span> {stats.totalDistricts}
          </div>
          <div className="mt-1 text-xs text-slate-500">States · Districts covered</div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('visits')}
          className="text-left rounded-xl border border-slate-200 bg-white p-4 hover:border-teal-300 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Visits (Today / Month)</span>
            <CalendarCheck className="w-4 h-4 text-teal-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {stats.todaysVisits} <span className="text-sm font-normal text-slate-400">/</span> {stats.monthlyVisits}
          </div>
          <div className="mt-1 text-xs text-slate-500">{stats.pendingFollowUps} follow-ups pending</div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('favorites')}
          className="text-left rounded-xl border border-slate-200 bg-white p-4 hover:border-teal-300 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Favorite Medicals</span>
            <Star className="w-4 h-4 text-amber-500" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">{stats.favoriteCount}</div>
          <div className="mt-1 text-xs text-slate-500">Priority quick-call stores</div>
        </button>
      </div>

      {/* Dedicated Working Map Banner */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-0.5">
          <div className="text-sm font-bold text-slate-900">
            {lang === 'gu'
              ? `તમારા વર્કસ્પેસમાં કુલ ${stats.totalStores} મેડિકલ સ્ટોર છે (${stats.workingStoresCount} પર વિઝિટ થયેલ)`
              : lang === 'hi'
                ? `आपके वर्कस्पेस में कुल ${stats.totalStores} मेडिकल स्टोर हैं (${stats.workingStoresCount} पर विज़िट हो चुकी है)`
                : `You currently have ${stats.totalStores} working medical stores (${stats.workingStoresCount} visited / active)`}
          </div>
          <div className="text-xs text-slate-500">
            {lang === 'gu'
              ? 'તમારા કામ કરતા તમામ મેડિકલને અલગ સમર્પિત મેપ પર જોવા અથવા નવા મેડિકલ ઉમેરવા નીચે ક્લિક કરો.'
              : 'View all medical stores you work with on a dedicated interactive map or browse State / Taluka / Pincode counts.'}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('my-map')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
          >
            <MapIcon className="w-3.5 h-3.5" />
            {t('navMyMap')}
          </button>
          <button
            type="button"
            onClick={() => onNavigate('live-map')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            {t('navLiveMap')}
          </button>
        </div>
      </div>

      {/* Main Content Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Recent Activity & Staff Activity */}
        <div className="lg:col-span-7 space-y-6">
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <Activity className="w-4 h-4 text-teal-600" />
                <h2 className="text-sm font-bold text-slate-900">Recent Workspace Activity</h2>
              </div>
              <span className="text-xs text-slate-400 tabular-nums">{activityLogs.length} events</span>
            </div>

            {activityLogs.length === 0 ? (
              <div className="py-8 text-center">
                <p className="text-sm text-slate-500">No workspace activity logged yet.</p>
                {permissions.canAddMedical && (
                  <button
                    type="button"
                    onClick={onOpenAddMedical}
                    className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-700 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add First Medical Store
                  </button>
                )}
              </div>
            ) : (
              <ul className="divide-y divide-slate-100">
                {activityLogs.slice(0, 8).map((log) => (
                  <li key={log.logId} className="py-3 flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <p className="text-sm text-slate-800 truncate">
                        <span className="font-semibold">{log.actorName}</span> · {log.action}
                        {log.targetName ? <span className="text-slate-500"> ({log.targetName})</span> : null}
                      </p>
                      <p className="text-xs text-slate-400">{log.actorRole.replace('_', ' ')}</p>
                    </div>
                    <span className="text-xs text-slate-400 font-mono tabular-nums whitespace-nowrap shrink-0">
                      {formatDateTime(log.createdAt)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-teal-600" />
                <h2 className="text-sm font-bold text-slate-900">Staff Activity</h2>
              </div>
              {isWorkspaceOwner && (
                <button
                  type="button"
                  onClick={() => onNavigate('staff')}
                  className="text-xs font-semibold text-teal-700 hover:text-teal-800 cursor-pointer"
                >
                  Manage Staff
                </button>
              )}
            </div>

            {staffActivity.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">
                Staff actions and field visit logs will appear here once staff members record entries.
              </p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {staffActivity.map((log) => (
                  <li key={log.logId} className="py-2.5 flex items-center justify-between gap-3">
                    <div className="text-xs text-slate-700 truncate">
                      <span className="font-semibold">{log.actorName}</span> · {log.action}
                    </div>
                    <span className="text-xs text-slate-400 font-mono tabular-nums shrink-0">
                      {formatDateTime(log.createdAt)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        {/* Right Column: Favorite Stores + Protection & Account Status */}
        <div className="lg:col-span-5 space-y-6">
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h2 className="text-sm font-bold text-slate-900">Favorite Medical Stores</h2>
              <button
                type="button"
                onClick={() => onNavigate('favorites')}
                className="text-xs font-semibold text-teal-700 hover:text-teal-800 cursor-pointer"
              >
                View All
              </button>
            </div>

            {recentFavorites.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">
                Star any medical store in your directory or live map for instant access here.
              </p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {recentFavorites.map((med) => (
                  <li key={med.medicalId} className="py-3 flex items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => onSelectMedical(med)}
                      className="text-left min-w-0 flex-1 cursor-pointer group"
                    >
                      <div className="text-sm font-semibold text-slate-900 group-hover:text-teal-700 truncate">
                        {med.name}
                      </div>
                      <div className="text-xs text-slate-500 truncate">
                        {med.city} · {med.district} · {med.phone}
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
            <div className="flex items-center gap-2 pb-2 border-b border-slate-100">
              <ShieldCheck className="w-4 h-4 text-teal-600" />
              <h2 className="text-sm font-bold text-slate-900">Account &amp; Backup Protection</h2>
            </div>

            <div className="space-y-2 text-xs text-slate-600">
              <div className="flex items-center justify-between">
                <span>Account Status</span>
                <span className="font-semibold text-slate-900">{workspace?.accountStatus}</span>
              </div>
              <div className="flex items-center justify-between">
                <span>Trial Period Ends</span>
                <span className="font-mono tabular-nums text-slate-900">
                  {formatDateOnly(workspace?.trialEndAt)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span>Last Auto Backup</span>
                <span className="font-mono tabular-nums text-slate-900">
                  {workspace?.lastAutoBackupAt ? formatDateTime(workspace.lastAutoBackupAt) : 'Scheduled'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span>Cloud Backup Versions</span>
                <span className="font-mono tabular-nums text-slate-900">{backups.length}</span>
              </div>
            </div>

            <div className="pt-2 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => onNavigate('live-map')}
                className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
              >
                Open Live Map
              </button>
              {isWorkspaceOwner && (
                <button
                  type="button"
                  onClick={() => onNavigate('backup-restore')}
                  className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                >
                  Backup &amp; Restore
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
