import React, { useEffect, useState } from 'react';
import { APIProvider } from '@vis.gl/react-google-maps';
import {
  BarChart3,
  BookOpen,
  Building2,
  CalendarCheck,
  Compass,
  DatabaseBackup,
  FolderTree,
  Globe,
  Layers,
  LayoutDashboard,
  LogOut,
  Map as MapIcon,
  MapPin,
  Menu,
  Package,
  Plus,
  Settings,
  ShieldCheck,
  Star,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { AppView, MedicalStore } from './types';
import { AuthWorkspaceProvider, useAuthWorkspace } from './contexts/AuthWorkspaceContext';
import { LanguageProvider, useLanguage } from './contexts/LanguageContext';
import { AppLanguage, LANGUAGE_LABELS } from './data/translations';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthScreen } from './components/AuthScreen';
import { LockedWorkspaceScreen, TrialWarningBanner } from './components/AccountGateBanner';
import { PWAInstallButton } from './components/PWAInstallButton';
import { AppUpdateButton } from './components/AppUpdateButton';
import { OfflineIndicator } from './components/OfflineIndicator';
import { DashboardView } from './components/DashboardView';
import { LiveMapView } from './components/LiveMapView';
import { NearbyMedicalView } from './components/NearbyMedicalView';
import { MedicalDirectoryView } from './components/MedicalDirectoryView';
import { DistrictDirectoryView } from './components/DistrictDirectoryView';
import { FavoritesView } from './components/FavoritesView';
import { VisitsView } from './components/VisitsView';
import { StaffManagementView } from './components/StaffManagementView';
import { ReportsView } from './components/ReportsView';
import { BackupRestoreView } from './components/BackupRestoreView';
import { RecycleBinView } from './components/RecycleBinView';
import { WorkspaceSettingsView } from './components/WorkspaceSettingsView';
import { SuperAdminView } from './components/SuperAdminView';
import { AddMedicalModal } from './components/AddMedicalModal';
import { MedicalProfileModal } from './components/MedicalProfileModal';
import { SopContent } from './components/SopContent';
import { MyWorkingMapView } from './components/MyWorkingMapView';
import { WholesaleAgenciesView } from './components/WholesaleAgenciesView';
import { DistrictTerritoryMapView } from './components/DistrictTerritoryMapView';
import { APP_VERSION } from './lib/version';
import { FIRESTORE_PRICING_URL, FIRESTORE_UPGRADE_URL } from './lib/firebase';

const AppShell: React.FC<{
  gmpQuotaExceeded: boolean;
  onDismissQuota: () => void;
  firestoreQuotaExceeded: boolean;
  onDismissFirestoreQuota: () => void;
}> = ({ gmpQuotaExceeded, onDismissQuota, firestoreQuotaExceeded, onDismissFirestoreQuota }) => {
  const {
    firebaseUser,
    authReady,
    isLocalGuestMode,
    authModalOpen,
    openAuthModal,
    needsEmailVerification,
    userProfile,
    workspace,
    platformSettings,
    isSuperAdmin,
    isWorkspaceOwner,
    isWorkspaceLocked,
    permissions,
    mapsApiKey,
    deletedMedicals,
    logout,
  } = useAuthWorkspace();

  const [currentView, setCurrentView] = useState<AppView>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [addPrefill, setAddPrefill] = useState<Partial<MedicalStore> | undefined>(undefined);
  const [selectedMedicalId, setSelectedMedicalId] = useState<string | null>(null);
  const { medicals, activeMedicals } = useAuthWorkspace();
  const { lang, setLang, t } = useLanguage();

  const selectedMedical = selectedMedicalId
    ? medicals.find((m) => m.medicalId === selectedMedicalId) || null
    : null;

  const openAddModal = (prefill?: Partial<MedicalStore>) => {
    setAddPrefill(prefill);
    setAddModalOpen(true);
  };

  const navItems: Array<{
    id: AppView;
    label: string;
    icon: React.ReactNode;
    visible: boolean;
    badge?: number;
  }> = [
    { id: 'dashboard', label: t('navDashboard'), icon: <LayoutDashboard className="w-4 h-4" />, visible: true },
    {
      id: 'my-map',
      label: t('navMyMap'),
      icon: <MapPin className="w-4 h-4" />,
      visible: true,
      badge: activeMedicals.length,
    },
    { id: 'district-map', label: t('navDistrictMap'), icon: <Layers className="w-4 h-4" />, visible: true },
    { id: 'live-map', label: t('navLiveMap'), icon: <MapIcon className="w-4 h-4" />, visible: true },
    { id: 'nearby', label: t('navNearby'), icon: <Compass className="w-4 h-4" />, visible: true },
    { id: 'directory', label: t('navDirectory'), icon: <Building2 className="w-4 h-4" />, visible: true },
    { id: 'district-directory', label: t('navDistrictDir'), icon: <FolderTree className="w-4 h-4" />, visible: true },
    { id: 'wholesale-agencies', label: t('navWholesale'), icon: <Package className="w-4 h-4" />, visible: true },
    { id: 'favorites', label: t('navFavorites'), icon: <Star className="w-4 h-4" />, visible: true },
    { id: 'visits', label: t('navVisits'), icon: <CalendarCheck className="w-4 h-4" />, visible: true },
    { id: 'reports', label: t('navReports'), icon: <BarChart3 className="w-4 h-4" />, visible: permissions.canViewReports },
    { id: 'staff', label: t('navStaff'), icon: <Users className="w-4 h-4" />, visible: isWorkspaceOwner && !isLocalGuestMode },
    { id: 'backup-restore', label: t('navBackup'), icon: <DatabaseBackup className="w-4 h-4" />, visible: isWorkspaceOwner },
    {
      id: 'recycle-bin',
      label: t('navRecycle'),
      icon: <Trash2 className="w-4 h-4" />,
      visible: isWorkspaceOwner || permissions.canDeleteMedical,
      badge: deletedMedicals.length || undefined,
    },
    { id: 'settings', label: t('navSettings'), icon: <Settings className="w-4 h-4" />, visible: isWorkspaceOwner },
    { id: 'sop', label: t('navSop'), icon: <BookOpen className="w-4 h-4" />, visible: true },
    { id: 'super-admin', label: t('navSuperAdmin'), icon: <ShieldCheck className="w-4 h-4" />, visible: isSuperAdmin },
  ];

  const handleNavClick = (view: AppView) => {
    setCurrentView(view);
    setMobileMenuOpen(false);
  };

  const QuotaBanner = (
    <>
      {firestoreQuotaExceeded && (
        <div className="bg-rose-50 border-b border-rose-200 text-rose-900 px-4 py-2.5 text-xs md:text-sm sticky top-0 z-50 shadow-sm flex items-center justify-center gap-3">
          <span className="text-center">
            {lang === 'gu'
              ? 'Firestore ડેટાબેઝની આજની ફ્રી દૈનિક લિમિટ (Free daily read units) પૂરી થઈ ગઈ છે (આવતીકાલે રિસેટ થશે; PIN Codes, Cached ડેટા, Nearby/Wholesale અને Excel ડાઉનલોડ ચાલુ છે). '
              : 'Database daily free-tier limit reached (resets tomorrow; Cached Workspace, All-India PIN Codes & Excel downloads continue working). '}
            <a
              href={FIRESTORE_UPGRADE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-rose-950 hover:text-rose-800 mr-2"
            >
              Upgrade Plan
            </a>
            <a
              href={FIRESTORE_PRICING_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-medium text-rose-900 hover:text-rose-800"
            >
              Spark Enterprise Quota
            </a>
          </span>
          <button
            type="button"
            onClick={onDismissFirestoreQuota}
            className="rounded p-1 text-rose-900 hover:bg-rose-100 cursor-pointer shrink-0"
            aria-label="Dismiss database notice"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
      {gmpQuotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm sticky top-0 z-50 shadow-sm flex items-center justify-center gap-3">
          <span className="text-center">
            {lang === 'gu'
              ? 'Google Maps Demo Key ની દૈનિક લિમિટ (100/day) અથવા ઝડપ મર્યાદા પૂરી થઈ છે (Saved Workspace, All-India PIN Codes અને Excel ડાઉનલોડ ચાલુ છે). અનલિમિટેડ સ્કેન માટે Google Cloud બિલિંગ પ્રોજેક્ટ કનેક્ટ કરો: '
              : 'Google Maps live scan rate/daily Demo limit temporarily reached (Saved Workspace, All-India PIN Codes & Excel downloads continue working). '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>
          </span>
          <button
            type="button"
            onClick={onDismissQuota}
            className="rounded p-1 text-amber-900 hover:bg-amber-100 cursor-pointer shrink-0"
            aria-label="Dismiss notice"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </>
  );

  if (!authReady) {
    return (
      <>
        {QuotaBanner}
        <div className="min-h-screen flex items-center justify-center bg-slate-50">
          <div className="text-center space-y-2">
            <div className="w-8 h-8 border-2 border-teal-600 border-t-transparent rounded-full animate-spin mx-auto" />
            <p className="text-xs font-medium text-slate-600">Loading MEDI LOCATOR Workspace…</p>
          </div>
        </div>
      </>
    );
  }

  if (authModalOpen || needsEmailVerification) {
    return (
      <>
        {QuotaBanner}
        <AuthScreen />
      </>
    );
  }

  if (platformSettings?.maintenanceMode && !isSuperAdmin) {
    return (
      <>
        {QuotaBanner}
        <div className="min-h-screen flex items-center justify-center bg-slate-50 p-6">
          <div className="max-w-md w-full rounded-xl border border-slate-200 bg-white p-8 text-center space-y-3">
            <h1 className="text-lg font-bold text-slate-900">Scheduled Platform Maintenance</h1>
            <p className="text-xs text-slate-600">
              MEDI LOCATOR is undergoing scheduled maintenance. Your private workspace data and cloud backups remain safely preserved.
            </p>
            <button
              type="button"
              onClick={() => void logout()}
              className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 cursor-pointer"
            >
              Sign Out
            </button>
          </div>
        </div>
      </>
    );
  }

  if (isWorkspaceLocked && !(isSuperAdmin && currentView === 'super-admin')) {
    return (
      <>
        {QuotaBanner}
        <LockedWorkspaceScreen />
      </>
    );
  }

  const content = (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {QuotaBanner}
      <OfflineIndicator />
      <div className="px-4 md:px-6 pt-2 empty:hidden">
        <TrialWarningBanner onOpenBackups={() => handleNavClick('backup-restore')} />
      </div>

      {platformSettings?.announcementBanner && (
        <div className="bg-slate-900 text-white px-4 py-2 text-xs text-center">
          {platformSettings.announcementBanner}
        </div>
      )}

      <div className="flex flex-1 min-h-0">
        {/* Desktop Sidebar */}
        <aside className="hidden lg:flex lg:w-64 lg:flex-col border-r border-slate-200 bg-white shrink-0">
          <div className="px-5 py-4 border-b border-slate-100 flex items-center gap-3">
            <img src="/pwa-192x192.png" alt="Medi Locator" className="w-8 h-8 rounded-lg" />
            <div className="min-w-0">
              <div className="text-sm font-bold tracking-tight text-slate-900 truncate">{t('appTitle')}</div>
              <div className="text-[11px] text-slate-500 truncate">{t('appSubtitle')}</div>
            </div>
          </div>

          <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
            {navItems
              .filter((item) => item.visible)
              .map((item) => {
                const active = currentView === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleNavClick(item.id)}
                    className={`w-full flex items-center justify-between gap-2.5 rounded-lg px-3 py-2 text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-teal-50 text-teal-800'
                        : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0 truncate">
                      {item.icon}
                      <span className="truncate">{item.label}</span>
                    </span>
                    {item.badge ? (
                      <span className="font-mono text-[11px] text-slate-500 tabular-nums">{item.badge}</span>
                    ) : null}
                  </button>
                );
              })}
          </nav>

          <div className="p-3 border-t border-slate-100 space-y-2.5">
            <div className="px-2 text-xs">
              <div className="font-semibold text-slate-900 truncate">{userProfile?.displayName}</div>
              {firebaseUser?.email ? (
                <div className="text-[11px] text-teal-700 truncate" title={firebaseUser.email}>
                  {firebaseUser.email}
                </div>
              ) : (
                <div className="text-[11px] text-teal-700 truncate">Direct Device Mode (No Login)</div>
              )}
              <div className="text-[11px] text-slate-500 truncate">{workspace?.businessName}</div>
              <div className="text-[10px] font-mono text-slate-400 mt-0.5">v{APP_VERSION}</div>
            </div>
            {firebaseUser ? (
              <button
                type="button"
                onClick={() => void logout()}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" /> {t('signOut')}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => openAuthModal()}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50 px-3 py-2 text-xs font-semibold text-teal-800 hover:bg-teal-100 cursor-pointer"
              >
                <ShieldCheck className="w-3.5 h-3.5" /> Cloud Sign In (Optional)
              </button>
            )}
          </div>
        </aside>

        {/* Main Viewport */}
        <div className="flex-1 flex flex-col min-w-0">
          {/* Top Bar */}
          <header className="sticky top-0 z-20 bg-white border-b border-slate-200 px-3 md:px-6 h-14 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="lg:hidden rounded-lg border border-slate-200 p-2 text-slate-700 cursor-pointer"
                aria-label="Open Navigation"
              >
                <Menu className="w-4 h-4" />
              </button>
              <span className="text-xs font-semibold text-slate-500 truncate">
                {workspace?.businessName || userProfile?.displayName || 'Medi Locator Workspace'}
              </span>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              {/* Language Switcher */}
              <div className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5">
                <Globe className="w-3.5 h-3.5 text-slate-400 mx-1.5 hidden sm:block" />
                {(['en', 'gu', 'hi'] as AppLanguage[]).map((code) => (
                  <button
                    key={code}
                    type="button"
                    onClick={() => setLang(code)}
                    className={`rounded-md px-2 py-1 text-[11px] font-semibold cursor-pointer transition-colors ${
                      lang === code ? 'bg-white text-teal-800 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                    title={LANGUAGE_LABELS[code]}
                  >
                    {code === 'en' ? 'EN' : code === 'gu' ? 'ગુજ' : 'हिं'}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => handleNavClick('sop')}
                className={`hidden md:inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-semibold cursor-pointer ${
                  currentView === 'sop'
                    ? 'border-teal-300 bg-teal-50 text-teal-800'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <BookOpen className="w-3.5 h-3.5 text-teal-700" />
                <span>SOP</span>
              </button>

              <AppUpdateButton compact />
              <PWAInstallButton />
              {permissions.canAddMedical && (
                <button
                  type="button"
                  onClick={() => openAddModal()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-700 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">{t('addMedical')}</span>
                </button>
              )}
            </div>
          </header>

          {/* Active Page View */}
          <main className="flex-1 p-4 md:p-6 pb-20 lg:pb-8 max-w-7xl w-full mx-auto">
            {currentView === 'dashboard' && (
              <DashboardView
                onNavigate={handleNavClick}
                onOpenAddMedical={() => openAddModal()}
                onSelectMedical={(med) => setSelectedMedicalId(med.medicalId)}
              />
            )}
            {currentView === 'my-map' && (
              <MyWorkingMapView
                onSelectMedical={(med) => setSelectedMedicalId(med.medicalId)}
                onOpenAddMedical={() => openAddModal()}
                onNavigate={handleNavClick}
              />
            )}
            {currentView === 'district-map' && (
              <DistrictTerritoryMapView
                onSelectMedical={(med) => setSelectedMedicalId(med.medicalId)}
                onOpenAddMedical={(prefill) => openAddModal(prefill)}
              />
            )}
            {currentView === 'live-map' && (
              <LiveMapView
                onSelectMedical={(med) => setSelectedMedicalId(med.medicalId)}
                onOpenAddMedical={(prefill) => openAddModal(prefill)}
              />
            )}
            {currentView === 'nearby' && <NearbyMedicalView />}
            {currentView === 'directory' && (
              <MedicalDirectoryView
                onSelectMedical={(med) => setSelectedMedicalId(med.medicalId)}
                onOpenAddMedical={() => openAddModal()}
              />
            )}
            {currentView === 'district-directory' && (
              <DistrictDirectoryView
                onSelectMedical={(med) => setSelectedMedicalId(med.medicalId)}
                onOpenAddMedical={(prefill) => openAddModal(prefill)}
              />
            )}
            {currentView === 'wholesale-agencies' && (
              <WholesaleAgenciesView
                onSelectMedical={(med) => setSelectedMedicalId(med.medicalId)}
                onOpenAddMedical={(prefill) => openAddModal(prefill)}
              />
            )}
            {currentView === 'favorites' && (
              <FavoritesView onSelectMedical={(med) => setSelectedMedicalId(med.medicalId)} />
            )}
            {currentView === 'visits' && <VisitsView />}
            {currentView === 'staff' && <StaffManagementView />}
            {currentView === 'reports' && <ReportsView />}
            {currentView === 'backup-restore' && <BackupRestoreView />}
            {currentView === 'recycle-bin' && <RecycleBinView />}
            {currentView === 'settings' && <WorkspaceSettingsView />}
            {currentView === 'sop' && <SopContent />}
            {currentView === 'super-admin' && <SuperAdminView />}
          </main>

          {/* Mobile Bottom Navigation */}
          <nav className="lg:hidden fixed bottom-0 inset-x-0 z-20 border-t border-slate-200 bg-white grid grid-cols-5 h-14">
            {(
              [
                ['dashboard', 'Home', <LayoutDashboard className="w-4 h-4" />],
                ['my-map', 'My Map', <MapPin className="w-4 h-4" />],
                ['nearby', 'Nearby', <Compass className="w-4 h-4" />],
                ['district-directory', 'Pincode', <FolderTree className="w-4 h-4" />],
                ['visits', 'Visits', <CalendarCheck className="w-4 h-4" />],
              ] as Array<[AppView, string, React.ReactNode]>
            ).map(([id, label, icon]) => (
              <button
                key={id}
                type="button"
                onClick={() => handleNavClick(id)}
                className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold cursor-pointer ${
                  currentView === id ? 'text-teal-700' : 'text-slate-500'
                }`}
              >
                {icon}
                <span>{label}</span>
              </button>
            ))}
          </nav>
        </div>
      </div>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-slate-900/50" onClick={() => setMobileMenuOpen(false)} />
          <div className="relative w-72 max-w-[85vw] bg-white h-full flex flex-col shadow-xl">
            <div className="px-4 py-3.5 border-b border-slate-100 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <img src="/pwa-192x192.png" alt="Medi Locator" className="w-7 h-7 rounded-lg" />
                <div>
                  <span className="text-sm font-bold text-slate-900 block leading-tight">MEDI LOCATOR</span>
                  <span className="text-[10px] font-mono text-slate-400">v{APP_VERSION}</span>
                </div>
              </div>
              <button type="button" onClick={() => setMobileMenuOpen(false)} className="p-1.5 text-slate-500">
                <X className="w-4 h-4" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
              {navItems
                .filter((i) => i.visible)
                .map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleNavClick(item.id)}
                    className={`w-full flex items-center justify-between gap-2.5 rounded-lg px-3 py-2.5 text-xs font-semibold ${
                      currentView === item.id ? 'bg-teal-50 text-teal-800' : 'text-slate-700'
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      {item.icon}
                      {item.label}
                    </span>
                    {item.badge ? <span className="font-mono text-[11px] text-slate-500">{item.badge}</span> : null}
                  </button>
                ))}
            </nav>
            <div className="p-3 border-t border-slate-100 space-y-2">
              <div className="px-1 text-xs">
                <div className="font-semibold text-slate-900 truncate">{userProfile?.displayName}</div>
                {firebaseUser?.email ? (
                  <div className="text-[11px] text-teal-700 truncate">{firebaseUser.email}</div>
                ) : (
                  <div className="text-[11px] text-teal-700 truncate">Direct Device Mode (No Login)</div>
                )}
              </div>
              <div className="grid grid-cols-3 gap-1 rounded-lg bg-slate-100 p-1">
                {(['en', 'gu', 'hi'] as AppLanguage[]).map((code) => (
                  <button
                    key={code}
                    type="button"
                    onClick={() => setLang(code)}
                    className={`rounded-md py-1.5 text-[11px] font-semibold cursor-pointer ${
                      lang === code ? 'bg-white text-teal-800 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    {LANGUAGE_LABELS[code]}
                  </button>
                ))}
              </div>
              <AppUpdateButton className="w-full" />
              {firebaseUser ? (
                <button
                  type="button"
                  onClick={() => void logout()}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700"
                >
                  <LogOut className="w-3.5 h-3.5" /> {t('signOut')}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    openAuthModal();
                  }}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50 px-3 py-2 text-xs font-semibold text-teal-800"
                >
                  <ShieldCheck className="w-3.5 h-3.5" /> Cloud Sign In (Optional)
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {addModalOpen && <AddMedicalModal prefill={addPrefill} onClose={() => setAddModalOpen(false)} />}
      {selectedMedical && (
        <MedicalProfileModal medical={selectedMedical} onClose={() => setSelectedMedicalId(null)} />
      )}
    </div>
  );

  if (mapsApiKey) {
    return (
      <APIProvider apiKey={mapsApiKey} language="en" region="IN">
        {content}
      </APIProvider>
    );
  }
  return content;
};

export default function App() {
  const [gmpQuotaExceeded, setGmpQuotaExceeded] = useState(false);
  const [firestoreQuotaExceeded, setFirestoreQuotaExceeded] = useState(false);

  useEffect(() => {
    const onQuota = () => setGmpQuotaExceeded(true);
    const onQuotaOk = () => setGmpQuotaExceeded(false);
    const onFsQuota = () => setFirestoreQuotaExceeded(true);
    const onFsQuotaOk = () => setFirestoreQuotaExceeded(false);
    window.addEventListener('gmp-quota-exceeded', onQuota);
    window.addEventListener('gmp-quota-ok', onQuotaOk);
    window.addEventListener('firestore-quota-exceeded', onFsQuota);
    window.addEventListener('firestore-quota-ok', onFsQuotaOk);
    return () => {
      window.removeEventListener('gmp-quota-exceeded', onQuota);
      window.removeEventListener('gmp-quota-ok', onQuotaOk);
      window.removeEventListener('firestore-quota-exceeded', onFsQuota);
      window.removeEventListener('firestore-quota-ok', onFsQuotaOk);
    };
  }, []);

  return (
    <ErrorBoundary>
      <LanguageProvider>
        <AuthWorkspaceProvider>
          <AppShell
            gmpQuotaExceeded={gmpQuotaExceeded}
            onDismissQuota={() => setGmpQuotaExceeded(false)}
            firestoreQuotaExceeded={firestoreQuotaExceeded}
            onDismissFirestoreQuota={() => setFirestoreQuotaExceeded(false)}
          />
        </AuthWorkspaceProvider>
      </LanguageProvider>
    </ErrorBoundary>
  );
}
