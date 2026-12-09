import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  User,
  onAuthStateChanged,
  sendEmailVerification,
  signOut,
} from 'firebase/auth';
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  ActivityLog,
  BackupPayloadSnapshot,
  BusinessCategory,
  MedicalSource,
  MedicalStore,
  PlatformSettings,
  RecoveryHistory,
  StaffInvite,
  StaffMember,
  StaffPermissions,
  TransferLog,
  UserProfile,
  VisitLog,
  Workspace,
  WorkspaceBackup,
  WorkspaceSettings,
} from '../types';
import {
  OperationType,
  auth,
  db,
  handleFirestoreError,
  isFirestoreQuotaError,
  provisionStaffAuthAccount,
  testConnection,
  triggerFirestoreQuotaEventIfNeeded,
} from '../lib/firebase';
import { computeSha256, findDuplicateMedical, toMillis } from '../lib/geo';
import { matchIndianStateName, normalizeIndianDistrictName } from '../lib/placesHelpers';

const SUPER_ADMIN_EMAIL = 'avmstore4848@gmail.com';
const LOCAL_DEVICE_UID = 'local_device';
const AUTO_BACKUP_INTERVAL_MS = 24 * 60 * 60 * 1000;

interface CachedWorkspaceSnapshot {
  userProfile?: UserProfile | null;
  workspace?: Workspace | null;
  medicals?: MedicalStore[];
  visits?: VisitLog[];
  backups?: WorkspaceBackup[];
  recoveryHistory?: RecoveryHistory[];
  transferLogs?: TransferLog[];
  activityLogs?: ActivityLog[];
  updatedAtMs?: number;
}

function cacheKeyForUid(uid: string): string {
  return `medi_locator_ws_cache_v1_${uid}`;
}

function serializeForLocalCache(val: unknown): unknown {
  if (val === null || val === undefined) return val;
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    if (typeof (obj as { toDate?: () => Date }).toDate === 'function') {
      return (obj as { toDate: () => Date }).toDate().toISOString();
    }
    if (Array.isArray(val)) {
      return val.map(serializeForLocalCache);
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      out[k] = serializeForLocalCache(v);
    }
    return out;
  }
  return val;
}

function readWorkspaceCache(uid: string): CachedWorkspaceSnapshot | null {
  try {
    const raw = window.localStorage.getItem(cacheKeyForUid(uid));
    if (!raw) return null;
    return JSON.parse(raw) as CachedWorkspaceSnapshot;
  } catch {
    return null;
  }
}

function writeWorkspaceCache(uid: string, patch: Partial<CachedWorkspaceSnapshot>): void {
  try {
    const existing = readWorkspaceCache(uid) || {};
    const next: CachedWorkspaceSnapshot = {
      ...existing,
      ...patch,
      updatedAtMs: Date.now(),
    };
    window.localStorage.setItem(cacheKeyForUid(uid), JSON.stringify(serializeForLocalCache(next)));
  } catch {
    // ignore storage quota errors
  }
}

function buildLocalDeviceSession(): {
  profile: UserProfile;
  workspace: Workspace;
  medicals: MedicalStore[];
  visits: VisitLog[];
  backups: WorkspaceBackup[];
  recoveryHistory: RecoveryHistory[];
  transferLogs: TransferLog[];
  activityLogs: ActivityLog[];
} {
  const cached = readWorkspaceCache(LOCAL_DEVICE_UID);
  const displayName = cached?.userProfile?.displayName || 'Direct Device User';
  const workspaceId = `ws_${LOCAL_DEVICE_UID}`;

  const profile: UserProfile = cached?.userProfile || {
    uid: LOCAL_DEVICE_UID,
    email: '',
    displayName,
    phone: '',
    role: 'WORKSPACE_ADMIN',
    workspaceId,
    createdAt: null,
    updatedAt: null,
  };

  const workspace: Workspace = cached?.workspace || {
    workspaceId,
    ownerUid: LOCAL_DEVICE_UID,
    ownerEmail: '',
    ownerName: displayName,
    businessName: 'My Medical Directory',
    accountStatus: 'APPROVED',
    trialStartAt: null,
    trialEndAt: null,
    approvedAt: null,
    approvedBy: null,
    accessExpiresAt: null,
    lastAutoBackupAt: null,
    lastBackupStatus: 'IDLE',
    autoBackupEnabled: true,
    totalMedicals: cached?.medicals?.length || 0,
    totalVisits: cached?.visits?.length || 0,
    settings: {
      defaultRadiusKm: 10,
      backupFrequencyHours: 24,
      requireFollowUpAlert: true,
      autoSyncEnabled: false,
      autoSyncMode: 'NOTIFY',
    },
    createdAt: null,
    updatedAt: null,
  };

  return {
    profile,
    workspace,
    medicals: Array.isArray(cached?.medicals) ? cached.medicals : [],
    visits: Array.isArray(cached?.visits) ? cached.visits : [],
    backups: Array.isArray(cached?.backups) ? cached.backups : [],
    recoveryHistory: Array.isArray(cached?.recoveryHistory) ? cached.recoveryHistory : [],
    transferLogs: Array.isArray(cached?.transferLogs) ? cached.transferLogs : [],
    activityLogs: Array.isArray(cached?.activityLogs) ? cached.activityLogs : [],
  };
}

function buildQuotaFallbackSession(user: User): {
  profile: UserProfile;
  workspace: Workspace;
  medicals: MedicalStore[];
  visits: VisitLog[];
} {
  const cached = readWorkspaceCache(user.uid);
  const emailLower = (user.email || '').toLowerCase();
  const isOwnerAdmin = emailLower === SUPER_ADMIN_EMAIL;
  const displayName =
    cached?.userProfile?.displayName ||
    user.displayName ||
    emailLower.split('@')[0] ||
    'Workspace User';
  const workspaceId = cached?.userProfile?.workspaceId || `ws_${user.uid}`;

  const profile: UserProfile = cached?.userProfile || {
    uid: user.uid,
    email: emailLower,
    displayName,
    phone: '',
    role: isOwnerAdmin ? 'SUPER_ADMIN' : 'WORKSPACE_ADMIN',
    workspaceId,
    createdAt: null,
    updatedAt: null,
  };

  const workspace: Workspace = cached?.workspace || {
    workspaceId,
    ownerUid: user.uid,
    ownerEmail: emailLower,
    ownerName: displayName,
    businessName: `${displayName} Medical Directory`,
    accountStatus: 'APPROVED',
    trialStartAt: null,
    trialEndAt: null,
    approvedAt: null,
    approvedBy: null,
    accessExpiresAt: null,
    lastAutoBackupAt: null,
    lastBackupStatus: 'IDLE',
    autoBackupEnabled: false,
    totalMedicals: cached?.medicals?.length || 0,
    totalVisits: cached?.visits?.length || 0,
    settings: {
      defaultRadiusKm: 10,
      backupFrequencyHours: 24,
      requireFollowUpAlert: true,
      autoSyncEnabled: false,
      autoSyncMode: 'NOTIFY',
    },
    createdAt: null,
    updatedAt: null,
  };

  return {
    profile,
    workspace,
    medicals: Array.isArray(cached?.medicals) ? cached.medicals : [],
    visits: Array.isArray(cached?.visits) ? cached.visits : [],
  };
}

interface PendingWorkspaceSetup {
  displayName: string;
  businessName: string;
  phone?: string;
}

interface AuthWorkspaceContextValue {
  firebaseUser: User | null;
  authReady: boolean;
  isLocalGuestMode: boolean;
  authModalOpen: boolean;
  openAuthModal: () => void;
  closeAuthModal: () => void;
  needsEmailVerification: boolean;
  userProfile: UserProfile | null;
  workspace: Workspace | null;
  staffSelf: StaffMember | null;
  platformSettings: PlatformSettings | null;
  isSuperAdmin: boolean;
  isWorkspaceOwner: boolean;
  isWorkspaceLocked: boolean;
  trialDaysRemaining: number;
  trialWarning: boolean;
  permissions: StaffPermissions;
  mapsApiKey: string;
  superAdminSessionToken: string | null;
  setSuperAdminSessionToken: (token: string | null) => void;
  medicals: MedicalStore[];
  activeMedicals: MedicalStore[];
  deletedMedicals: MedicalStore[];
  visits: VisitLog[];
  staffMembers: StaffMember[];
  staffInvites: StaffInvite[];
  backups: WorkspaceBackup[];
  recoveryHistory: RecoveryHistory[];
  transferLogs: TransferLog[];
  activityLogs: ActivityLog[];
  backupAlert: string | null;
  dismissBackupAlert: () => void;
  setPendingSetup: (setup: PendingWorkspaceSetup) => void;
  resendVerification: () => Promise<void>;
  refreshVerification: () => Promise<boolean>;
  logout: () => Promise<void>;
  addMedical: (input: {
    name: string;
    ownerName?: string;
    phone: string;
    whatsapp?: string;
    address: string;
    state: string;
    district: string;
    taluka?: string;
    village?: string;
    city: string;
    pincode?: string;
    mapsLink?: string;
    placeId?: string;
    lat: number;
    lng: number;
    notes?: string;
    isFavorite?: boolean;
    source: MedicalSource;
    businessCategory?: BusinessCategory;
  }) => Promise<string>;
  updateMedical: (medicalId: string, patch: Partial<MedicalStore>) => Promise<void>;
  toggleFavorite: (medicalId: string, nextVal: boolean) => Promise<void>;
  toggleArchive: (medicalId: string, nextVal: boolean) => Promise<void>;
  softDeleteMedical: (medicalId: string) => Promise<void>;
  restoreMedical: (medicalId: string) => Promise<void>;
  permanentlyDeleteMedical: (medicalId: string) => Promise<void>;
  logVisit: (input: {
    medicalId: string;
    medicalName: string;
    visitAt: Date;
    notes: string;
    nextFollowUpAt?: Date | null;
  }) => Promise<void>;
  updateVisitFollowUp: (visitId: string, status: 'NONE' | 'PENDING' | 'COMPLETED', notes?: string) => Promise<void>;
  createStaffAccount: (input: {
    name: string;
    email: string;
    phone?: string;
    tempPassword?: string;
    permissions: StaffPermissions;
  }) => Promise<{ inviteId: string; mode: 'DIRECT_AND_INVITE' | 'INVITE_ONLY'; warning?: string }>;
  updateStaffMember: (
    staffUid: string,
    patch: { status?: 'ACTIVE' | 'DISABLED'; permissions?: StaffPermissions; name?: string; phone?: string }
  ) => Promise<void>;
  removeStaffMember: (staffUid: string) => Promise<void>;
  revokeStaffInvite: (inviteId: string) => Promise<void>;
  createBackup: (backupType: 'AUTO_24H' | 'MANUAL' | 'PRE_RESTORE_SAFETY') => Promise<WorkspaceBackup>;
  restoreFromBackup: (backup: WorkspaceBackup) => Promise<void>;
  importMedicalsBatch: (
    rows: Array<{
      name: string;
      ownerName?: string;
      phone: string;
      whatsapp?: string;
      address: string;
      state: string;
      district: string;
      taluka?: string;
      village?: string;
      city: string;
      pincode?: string;
      placeId?: string;
      lat: number;
      lng: number;
      mapsLink?: string;
      notes?: string;
      source?: MedicalSource;
      businessCategory?: BusinessCategory;
    }>,
    format: 'JSON' | 'CSV'
  ) => Promise<{ imported: number; skippedDuplicates: number }>;
  recordExportLog: (format: 'JSON' | 'CSV', recordCount: number) => Promise<void>;
  updateWorkspaceSettings: (patch: { businessName?: string; ownerName?: string; autoBackupEnabled?: boolean; settings?: WorkspaceSettings }) => Promise<void>;
  submitDataSharingRequest: (toOwnerEmail: string, notes: string) => Promise<void>;
}

const AuthWorkspaceContext = createContext<AuthWorkspaceContextValue | null>(null);

const FULL_PERMISSIONS: StaffPermissions = {
  canAddMedical: true,
  canEditMedical: true,
  canDeleteMedical: true,
  canLogVisits: true,
  canViewReports: true,
  canExportData: true,
};

function makeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now()}_${rand}`;
}

export const AuthWorkspaceProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [needsEmailVerification, setNeedsEmailVerification] = useState(false);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [staffSelf, setStaffSelf] = useState<StaffMember | null>(null);
  const [platformSettings, setPlatformSettings] = useState<PlatformSettings | null>(null);
  const [mapsApiKey, setMapsApiKey] = useState<string>(import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '');
  const [superAdminSessionToken, setSuperAdminSessionToken] = useState<string | null>(null);

  const [medicals, setMedicals] = useState<MedicalStore[]>([]);
  const [visits, setVisits] = useState<VisitLog[]>([]);
  const [staffMembers, setStaffMembers] = useState<StaffMember[]>([]);
  const [staffInvites, setStaffInvites] = useState<StaffInvite[]>([]);
  const [backups, setBackups] = useState<WorkspaceBackup[]>([]);
  const [recoveryHistory, setRecoveryHistory] = useState<RecoveryHistory[]>([]);
  const [transferLogs, setTransferLogs] = useState<TransferLog[]>([]);
  const [activityLogs, setActivityLogs] = useState<ActivityLog[]>([]);
  const [backupAlert, setBackupAlert] = useState<string | null>(null);
  const [quotaFallbackMode, setQuotaFallbackMode] = useState(false);
  const [isLocalGuestMode, setIsLocalGuestMode] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);

  const openAuthModal = useCallback(() => setAuthModalOpen(true), []);
  const closeAuthModal = useCallback(() => setAuthModalOpen(false), []);

  const pendingSetupRef = useRef<PendingWorkspaceSetup | null>(null);
  const autoBackupRunningRef = useRef(false);
  const lastAutoBackupAttemptMsRef = useRef<number>(0);
  const trialNotificationSentRef = useRef<string | null>(null);

  // Connection check runs cleanly once user signs in (avoids unauthenticated permission-denied noise)

  useEffect(() => {
    if (!mapsApiKey) {
      fetch('/api/config/public')
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (data?.mapsApiKey) setMapsApiKey(data.mapsApiKey);
        })
        .catch(() => undefined);
    }
  }, [mapsApiKey]);

  useEffect(() => {
    const onAuthFailed = () => setMapsApiKey('');
    window.addEventListener('gmp-auth-failed', onAuthFailed);
    return () => window.removeEventListener('gmp-auth-failed', onAuthFailed);
  }, []);

  const setPendingSetup = useCallback((setup: PendingWorkspaceSetup) => {
    pendingSetupRef.current = setup;
  }, []);

  const hydrateQuotaFallback = useCallback((user: User): UserProfile => {
    const fallback = buildQuotaFallbackSession(user);
    setQuotaFallbackMode(true);
    setWorkspace(fallback.workspace);
    setMedicals(fallback.medicals);
    setVisits(fallback.visits);
    return fallback.profile;
  }, []);

  const bootstrapUserAndWorkspace = useCallback(async (user: User): Promise<UserProfile | null> => {
    const userPath = `users/${user.uid}`;
    let existingProfile: UserProfile | null = null;
    try {
      const snap = await getDoc(doc(db, 'users', user.uid));
      if (snap.exists()) {
        existingProfile = snap.data() as UserProfile;
      }
    } catch (err) {
      if (isFirestoreQuotaError(err)) {
        triggerFirestoreQuotaEventIfNeeded(err);
        return hydrateQuotaFallback(user);
      }
      handleFirestoreError(err, OperationType.GET, userPath);
    }

    if (existingProfile) {
      writeWorkspaceCache(user.uid, { userProfile: existingProfile });
      return existingProfile;
    }

    const emailLower = (user.email || '').toLowerCase();
    // 1. Check if this user has a pending staff invite (non-fatal if unavailable)
    try {
      const inviteQ = query(
        collection(db, 'staff_invites'),
        where('email', '==', emailLower)
      );
      const inviteSnaps = await getDocs(inviteQ);
      const pendingInviteDoc = inviteSnaps.docs.find((d) => d.data().status === 'PENDING');
      if (pendingInviteDoc) {
        const inv = pendingInviteDoc.data() as StaffInvite;
        const batch = writeBatch(db);
        const staffDocRef = doc(db, 'workspaces', inv.workspaceId, 'staff', user.uid);
        const userDocRef = doc(db, 'users', user.uid);
        const inviteRef = doc(db, 'staff_invites', inv.inviteId);

        const safeStaffName = (user.displayName || inv.name || 'Staff Member').trim().slice(0, 120) || 'Staff Member';
        const safePhone = (inv.phone || '').trim().slice(0, 30);

        const newStaff: StaffMember = {
          staffUid: user.uid,
          workspaceId: inv.workspaceId,
          name: safeStaffName,
          email: emailLower.slice(0, 200),
          phone: safePhone,
          role: 'STAFF',
          status: 'ACTIVE',
          permissions: inv.permissions,
          inviteId: inv.inviteId,
          createdBy: inv.workspaceOwnerUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        const newProfile: UserProfile = {
          uid: user.uid,
          email: emailLower.slice(0, 200),
          displayName: safeStaffName,
          phone: safePhone,
          role: 'STAFF',
          workspaceId: inv.workspaceId,
          staffId: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };

        batch.set(staffDocRef, newStaff);
        batch.set(userDocRef, newProfile);
        batch.update(inviteRef, {
          status: 'CLAIMED',
          claimedByUid: user.uid,
          updatedAt: serverTimestamp(),
        });
        await batch.commit();
        writeWorkspaceCache(user.uid, { userProfile: newProfile });
        return newProfile;
      }
    } catch (err) {
      if (isFirestoreQuotaError(err)) {
        triggerFirestoreQuotaEventIfNeeded(err);
        return hydrateQuotaFallback(user);
      }
      console.warn('Staff invite check skipped; proceeding with workspace bootstrap:', err);
    }

    // 2. Otherwise bootstrap a brand-new isolated private Workspace with 7-day Trial
    const isOwnerAdmin = emailLower === SUPER_ADMIN_EMAIL;
    const workspaceId = `ws_${user.uid}`;
    const setup = pendingSetupRef.current;
    const displayName =
      (setup?.displayName || user.displayName || emailLower.split('@')[0] || 'Workspace Admin')
        .trim()
        .slice(0, 120) || 'Workspace Admin';
    const businessName =
      (setup?.businessName || `${displayName} Medical Directory`).trim().slice(0, 160) ||
      'Medical Directory';
    const safePhone = (setup?.phone || '').trim().slice(0, 30);
    const safeEmail = emailLower.slice(0, 200);
    const trialEndDate = Timestamp.fromMillis(Date.now() + 7 * 24 * 60 * 60 * 1000);

    const wsData: Workspace = {
      workspaceId,
      ownerUid: user.uid,
      ownerEmail: safeEmail,
      ownerName: displayName,
      businessName,
      accountStatus: isOwnerAdmin ? 'APPROVED' : 'TRIAL',
      trialStartAt: serverTimestamp(),
      trialEndAt: trialEndDate,
      approvedAt: isOwnerAdmin ? serverTimestamp() : null,
      approvedBy: isOwnerAdmin ? safeEmail : null,
      accessExpiresAt: null,
      lastAutoBackupAt: null,
      lastBackupStatus: 'IDLE',
      autoBackupEnabled: true,
      totalMedicals: 0,
      totalVisits: 0,
      settings: {
        defaultRadiusKm: 10,
        backupFrequencyHours: 24,
        requireFollowUpAlert: true,
        autoSyncEnabled: false,
        autoSyncMode: 'NOTIFY',
      },
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    const profileData: UserProfile = {
      uid: user.uid,
      email: safeEmail,
      displayName,
      phone: safePhone,
      role: isOwnerAdmin ? 'SUPER_ADMIN' : 'WORKSPACE_ADMIN',
      workspaceId,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    try {
      const wsDocRef = doc(db, 'workspaces', workspaceId);
      let wsAlreadyExists = false;
      try {
        const existingWsSnap = await getDoc(wsDocRef);
        wsAlreadyExists = existingWsSnap.exists();
      } catch {
        // if get fails (e.g. non-existent doc permission check), proceed to create
        wsAlreadyExists = false;
      }

      const batch = writeBatch(db);
      if (!wsAlreadyExists) {
        batch.set(wsDocRef, wsData);
      }
      batch.set(doc(db, 'users', user.uid), profileData);
      if (!isOwnerAdmin && !wsAlreadyExists) {
        const notifId = makeId('notif');
        batch.set(doc(db, 'admin_notifications', notifId), {
          notifId,
          type: 'NEW_REGISTRATION',
          workspaceId,
          workspaceOwnerUid: user.uid,
          ownerEmail: safeEmail,
          businessName,
          message: `New workspace "${businessName}" started a 7-day free trial.`.slice(0, 400),
          isRead: false,
          createdAt: serverTimestamp(),
        });
      }
      await batch.commit();
      pendingSetupRef.current = null;
      writeWorkspaceCache(user.uid, { userProfile: profileData, workspace: wsData });
      return profileData;
    } catch (err) {
      if (isFirestoreQuotaError(err)) {
        triggerFirestoreQuotaEventIfNeeded(err);
        return hydrateQuotaFallback(user);
      }
      handleFirestoreError(err, OperationType.WRITE, `workspaces/${workspaceId}`);
    }
  }, [hydrateQuotaFallback]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      setSuperAdminSessionToken(null);

      if (!user) {
        const localSession = buildLocalDeviceSession();
        setIsLocalGuestMode(true);
        setQuotaFallbackMode(false);
        setNeedsEmailVerification(false);
        setUserProfile(localSession.profile);
        setWorkspace(localSession.workspace);
        setStaffSelf(null);
        setMedicals(localSession.medicals);
        setVisits(localSession.visits);
        setStaffMembers([]);
        setStaffInvites([]);
        setBackups(localSession.backups);
        setRecoveryHistory(localSession.recoveryHistory);
        setTransferLogs(localSession.transferLogs);
        setActivityLogs(localSession.activityLogs);
        setAuthReady(true);
        return;
      }

      let activeUser = user;
      if (!activeUser.emailVerified && activeUser.providerData?.some((p) => p.providerId === 'google.com')) {
        try {
          await activeUser.reload();
          activeUser = auth.currentUser || activeUser;
          setFirebaseUser(activeUser);
        } catch {
          // ignore reload failure if offline
        }
      }

      if (!activeUser.emailVerified) {
        setIsLocalGuestMode(false);
        setNeedsEmailVerification(true);
        setAuthReady(true);
        return;
      }

      void testConnection();
      setIsLocalGuestMode(false);
      setAuthModalOpen(false);
      setNeedsEmailVerification(false);
      setQuotaFallbackMode(false);

      // Immediately pre-hydrate last known local snapshot so business name & saved stores never flash blank while Firestore syncs
      const cachedSnapshot = readWorkspaceCache(activeUser.uid);
      if (cachedSnapshot?.userProfile) {
        setUserProfile((prev) => prev || cachedSnapshot.userProfile!);
      }
      if (cachedSnapshot?.workspace) {
        setWorkspace((prev) => prev || cachedSnapshot.workspace!);
      }
      if (Array.isArray(cachedSnapshot?.medicals) && cachedSnapshot.medicals.length > 0) {
        setMedicals((prev) => (prev.length > 0 ? prev : cachedSnapshot.medicals!));
      }
      if (Array.isArray(cachedSnapshot?.visits) && cachedSnapshot.visits.length > 0) {
        setVisits((prev) => (prev.length > 0 ? prev : cachedSnapshot.visits!));
      }

      try {
        const profile = await bootstrapUserAndWorkspace(activeUser);
        setUserProfile(profile);
      } catch (err: any) {
        if (isFirestoreQuotaError(err)) {
          triggerFirestoreQuotaEventIfNeeded(err);
        } else {
          console.warn('Workspace bootstrap fell back to local session:', err);
        }
        setUserProfile(hydrateQuotaFallback(activeUser));
      } finally {
        setAuthReady(true);
      }
    });

    return () => unsub();
  }, [bootstrapUserAndWorkspace, hydrateQuotaFallback]);

  // Listen to workspace document, platform settings, and staff self record
  useEffect(() => {
    if (!authReady || !firebaseUser || !firebaseUser.emailVerified || !userProfile || quotaFallbackMode) return;

    const wsPath = `workspaces/${userProfile.workspaceId}`;
    const unsubWs = onSnapshot(
      doc(db, 'workspaces', userProfile.workspaceId),
      (snap) => {
        if (snap.exists()) {
          const ws = snap.data() as Workspace;
          setWorkspace(ws);
          writeWorkspaceCache(firebaseUser.uid, { workspace: ws });
        }
      },
      (err) => {
        if (isFirestoreQuotaError(err)) {
          triggerFirestoreQuotaEventIfNeeded(err);
          const fallback = buildQuotaFallbackSession(firebaseUser);
          setQuotaFallbackMode(true);
          setWorkspace(fallback.workspace);
          setMedicals(fallback.medicals);
          setVisits(fallback.visits);
          return;
        }
        if (err?.code === 'permission-denied') {
          console.warn(`Workspace listener access paused (${wsPath}):`, err?.message || err);
          const fallback = buildQuotaFallbackSession(firebaseUser);
          setWorkspace((prev) => prev || fallback.workspace);
        } else {
          console.warn('Workspace listener paused:', err?.message || err);
        }
      }
    );

    const unsubSettings = onSnapshot(
      doc(db, 'platform_settings', 'global'),
      (snap) => {
        if (snap.exists()) {
          setPlatformSettings(snap.data() as PlatformSettings);
        }
      },
      () => undefined
    );

    let unsubStaffSelf: (() => void) | undefined;
    if (userProfile.role === 'STAFF') {
      const staffPath = `workspaces/${userProfile.workspaceId}/staff/${firebaseUser.uid}`;
      unsubStaffSelf = onSnapshot(
        doc(db, 'workspaces', userProfile.workspaceId, 'staff', firebaseUser.uid),
        (snap) => {
          setStaffSelf(snap.exists() ? (snap.data() as StaffMember) : null);
        },
        (err) => {
          if (isFirestoreQuotaError(err)) {
            triggerFirestoreQuotaEventIfNeeded(err);
            setQuotaFallbackMode(true);
            return;
          }
          if (err?.code === 'permission-denied') {
            console.warn(`Staff self listener paused (${staffPath}):`, err?.message || err);
          } else {
            console.warn('Staff self listener paused:', err?.message || err);
          }
        }
      );
    } else {
      setStaffSelf(null);
    }

    return () => {
      unsubWs();
      unsubSettings();
      unsubStaffSelf?.();
    };
  }, [authReady, firebaseUser, userProfile, quotaFallbackMode]);

  const isSuperAdmin = useMemo(() => {
    return (
      Boolean(firebaseUser?.emailVerified) &&
      (firebaseUser?.email?.toLowerCase() === SUPER_ADMIN_EMAIL || userProfile?.role === 'SUPER_ADMIN')
    );
  }, [firebaseUser, userProfile]);

  const isWorkspaceOwner = useMemo(() => {
    if (!workspace) return false;
    if (isLocalGuestMode && workspace.ownerUid === LOCAL_DEVICE_UID) return true;
    return Boolean(firebaseUser && workspace.ownerUid === firebaseUser.uid);
  }, [workspace, firebaseUser, isLocalGuestMode]);

  const trialDaysRemaining = useMemo(() => {
    if (!workspace) return 0;
    const endMs = toMillis(workspace.trialEndAt);
    if (!endMs) return 0;
    const diff = endMs - Date.now();
    return Math.max(0, Math.ceil(diff / (24 * 60 * 60 * 1000)));
  }, [workspace]);

  const isWorkspaceLocked = useMemo(() => {
    if (!workspace) return false;
    if (userProfile?.role === 'STAFF' && staffSelf && staffSelf.status !== 'ACTIVE') {
      return true;
    }
    if (
      workspace.accountStatus === 'PENDING_APPROVAL' ||
      workspace.accountStatus === 'REJECTED' ||
      workspace.accountStatus === 'SUSPENDED'
    ) {
      return true;
    }
    if (workspace.accountStatus === 'TRIAL') {
      const endMs = toMillis(workspace.trialEndAt);
      if (endMs && Date.now() > endMs) return true;
    }
    if (workspace.accountStatus === 'APPROVED' && workspace.accessExpiresAt) {
      const expMs = toMillis(workspace.accessExpiresAt);
      if (expMs && Date.now() > expMs) return true;
    }
    return false;
  }, [workspace, userProfile, staffSelf]);

  const trialWarning = useMemo(() => {
    if (!workspace || workspace.accountStatus !== 'TRIAL') return false;
    return trialDaysRemaining <= 3;
  }, [workspace, trialDaysRemaining]);

  const permissions = useMemo<StaffPermissions>(() => {
    if (isWorkspaceOwner || isSuperAdmin) return FULL_PERMISSIONS;
    if (staffSelf && staffSelf.status === 'ACTIVE') return staffSelf.permissions;
    return {
      canAddMedical: false,
      canEditMedical: false,
      canDeleteMedical: false,
      canLogVisits: false,
      canViewReports: false,
      canExportData: false,
    };
  }, [isWorkspaceOwner, isSuperAdmin, staffSelf]);

  // Automatically transition expired TRIAL -> PENDING_APPROVAL and notify Super Admin
  useEffect(() => {
    if (!workspace || !isWorkspaceOwner || !firebaseUser || isLocalGuestMode || quotaFallbackMode) return;
    if (workspace.accountStatus === 'TRIAL') {
      const endMs = toMillis(workspace.trialEndAt);
      if (endMs && Date.now() > endMs + 15_000 && trialNotificationSentRef.current !== workspace.workspaceId) {
        trialNotificationSentRef.current = workspace.workspaceId;
        const notifId = makeId('notif_exp');
        const batch = writeBatch(db);
        batch.update(doc(db, 'workspaces', workspace.workspaceId), {
          accountStatus: 'PENDING_APPROVAL',
          updatedAt: serverTimestamp(),
        });
        batch.set(doc(db, 'admin_notifications', notifId), {
          notifId,
          type: 'TRIAL_EXPIRED',
          workspaceId: workspace.workspaceId,
          workspaceOwnerUid: workspace.ownerUid,
          ownerEmail: (workspace.ownerEmail || '').slice(0, 200),
          businessName: (workspace.businessName || 'Workspace').slice(0, 160),
          message: `7-day trial expired for "${(workspace.businessName || 'Workspace').slice(0, 120)}". Approval required.`.slice(0, 400),
          isRead: false,
          createdAt: serverTimestamp(),
        });
        batch.commit().catch((err) => {
          if (err?.code === 'permission-denied') {
            trialNotificationSentRef.current = null;
          } else {
            console.warn('Trial transition notice skipped:', err?.message || err);
          }
        });
      }
    }
  }, [workspace, isWorkspaceOwner, firebaseUser, isLocalGuestMode, quotaFallbackMode]);

  // Tenant-isolated subcollection listeners (lean limits + local cache fallback)
  useEffect(() => {
    if (!authReady || !firebaseUser?.emailVerified || !userProfile || !workspace || quotaFallbackMode) return;
    const wsId = workspace.workspaceId;

    const handleListenerError = (err: any, op: OperationType, path: string) => {
      if (isFirestoreQuotaError(err)) {
        triggerFirestoreQuotaEventIfNeeded(err);
        setQuotaFallbackMode(true);
        return;
      }
      if (err?.code === 'permission-denied') {
        console.warn(`Firestore listener access paused (${path}):`, err?.message || 'permission-denied');
        return;
      }
      console.error(`Firestore listener error (${op} ${path}):`, err);
    };

    // Backups remain readable to Workspace Owner even if pending approval
    let unsubBackups: (() => void) | undefined;
    if (isWorkspaceOwner) {
      unsubBackups = onSnapshot(
        query(collection(db, 'workspaces', wsId, 'backups'), orderBy('createdAt', 'desc'), limit(8)),
        (snap) => setBackups(snap.docs.map((d) => d.data() as WorkspaceBackup)),
        (err) => handleListenerError(err, OperationType.LIST, `workspaces/${wsId}/backups`)
      );
    }

    if (isWorkspaceLocked) {
      setMedicals([]);
      setVisits([]);
      setStaffMembers([]);
      setActivityLogs([]);
      return () => {
        unsubBackups?.();
      };
    }

    const unsubMedicals = onSnapshot(
      query(collection(db, 'workspaces', wsId, 'medicals'), where('workspaceId', '==', wsId)),
      (snap) => {
        const items = snap.docs
          .map((d) => d.data() as MedicalStore)
          .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
        setMedicals(items);
        writeWorkspaceCache(firebaseUser.uid, { medicals: items.slice(0, 500) });
      },
      (err) => handleListenerError(err, OperationType.LIST, `workspaces/${wsId}/medicals`)
    );

    const unsubVisits = onSnapshot(
      query(collection(db, 'workspaces', wsId, 'visits'), where('workspaceId', '==', wsId)),
      (snap) => {
        const items = snap.docs
          .map((d) => d.data() as VisitLog)
          .sort((a, b) => toMillis(b.visitAt) - toMillis(a.visitAt));
        setVisits(items);
        writeWorkspaceCache(firebaseUser.uid, { visits: items.slice(0, 200) });
      },
      (err) => handleListenerError(err, OperationType.LIST, `workspaces/${wsId}/visits`)
    );

    const unsubActivity = onSnapshot(
      query(collection(db, 'workspaces', wsId, 'activity_logs'), orderBy('createdAt', 'desc'), limit(15)),
      (snap) => setActivityLogs(snap.docs.map((d) => d.data() as ActivityLog)),
      (err) => handleListenerError(err, OperationType.LIST, `workspaces/${wsId}/activity_logs`)
    );

    let unsubStaff: (() => void) | undefined;
    let unsubInvites: (() => void) | undefined;
    let unsubRecovery: (() => void) | undefined;
    let unsubTransfers: (() => void) | undefined;

    if (isWorkspaceOwner) {
      unsubStaff = onSnapshot(
        query(collection(db, 'workspaces', wsId, 'staff'), orderBy('createdAt', 'desc')),
        (snap) => setStaffMembers(snap.docs.map((d) => d.data() as StaffMember)),
        (err) => handleListenerError(err, OperationType.LIST, `workspaces/${wsId}/staff`)
      );
      unsubInvites = onSnapshot(
        query(collection(db, 'staff_invites'), where('workspaceOwnerUid', '==', firebaseUser.uid)),
        (snap) => setStaffInvites(snap.docs.map((d) => d.data() as StaffInvite)),
        (err) => handleListenerError(err, OperationType.LIST, 'staff_invites')
      );
      unsubRecovery = onSnapshot(
        query(collection(db, 'workspaces', wsId, 'recovery_history'), orderBy('restoredAt', 'desc'), limit(8)),
        (snap) => setRecoveryHistory(snap.docs.map((d) => d.data() as RecoveryHistory)),
        (err) => handleListenerError(err, OperationType.LIST, `workspaces/${wsId}/recovery_history`)
      );
      unsubTransfers = onSnapshot(
        query(collection(db, 'workspaces', wsId, 'transfer_logs'), orderBy('createdAt', 'desc'), limit(8)),
        (snap) => setTransferLogs(snap.docs.map((d) => d.data() as TransferLog)),
        (err) => handleListenerError(err, OperationType.LIST, `workspaces/${wsId}/transfer_logs`)
      );
    }

    return () => {
      unsubBackups?.();
      unsubMedicals();
      unsubVisits();
      unsubActivity();
      unsubStaff?.();
      unsubInvites?.();
      unsubRecovery?.();
      unsubTransfers?.();
    };
  }, [authReady, firebaseUser, userProfile, workspace, isWorkspaceOwner, isWorkspaceLocked, quotaFallbackMode]);

  const activeMedicals = useMemo(() => medicals.filter((m) => !m.isDeleted && !m.isArchived), [medicals]);
  const deletedMedicals = useMemo(() => medicals.filter((m) => m.isDeleted), [medicals]);

  const isLocalOnlyMode = isLocalGuestMode || quotaFallbackMode || !firebaseUser;
  const activeCacheUid = firebaseUser?.uid || LOCAL_DEVICE_UID;
  const activeActorUid = firebaseUser?.uid || LOCAL_DEVICE_UID;

  const writeActivity = useCallback(
    async (action: string, targetName?: string) => {
      if (!userProfile || !workspace) return;
      const logId = makeId('act');
      const entry: ActivityLog = {
        logId,
        workspaceId: workspace.workspaceId,
        actorUid: activeActorUid,
        actorName: userProfile.displayName,
        actorRole: userProfile.role,
        action,
        ...(targetName ? { targetName } : {}),
        createdAt: isLocalOnlyMode ? Timestamp.now() : serverTimestamp(),
      };

      if (isLocalOnlyMode) {
        setActivityLogs((prev) => {
          const next = [entry, ...prev].slice(0, 30);
          writeWorkspaceCache(activeCacheUid, { activityLogs: next });
          return next;
        });
        return;
      }

      try {
        await setDoc(doc(db, 'workspaces', workspace.workspaceId, 'activity_logs', logId), entry);
      } catch (err) {
        console.error('Activity log write skipped:', err);
      }
    },
    [userProfile, workspace, activeActorUid, activeCacheUid, isLocalOnlyMode]
  );

  const createBackup = useCallback(
    async (backupType: 'AUTO_24H' | 'MANUAL' | 'PRE_RESTORE_SAFETY'): Promise<WorkspaceBackup> => {
      if (!userProfile || !workspace) {
        throw new Error('Workspace session is not active.');
      }
      const backupId = makeId('bkp');
      const serializeDoc = (item: Record<string, any>) => {
        const out: Record<string, any> = {};
        for (const [k, v] of Object.entries(item)) {
          if (v && typeof v === 'object' && typeof v.toDate === 'function') {
            out[k] = v.toDate().toISOString();
          } else {
            out[k] = v;
          }
        }
        return out;
      };

      const snapshotPayload: BackupPayloadSnapshot = {
        medicals: medicals.map((m) => serializeDoc(m)),
        visits: visits.map((v) => serializeDoc(v)),
        staff: staffMembers.map((s) => serializeDoc(s)),
        settings: workspace.settings || {},
        exportedAt: new Date().toISOString(),
      };

      const rawJson = JSON.stringify(snapshotPayload);
      const checksum = await computeSha256(rawJson);

      if (isLocalOnlyMode) {
        const nowTs = Timestamp.now();
        const localBackup: WorkspaceBackup = {
          backupId,
          workspaceId: workspace.workspaceId,
          backupType,
          status: 'COMPLETED',
          checksum,
          recordCounts: {
            medicals: medicals.length,
            visits: visits.length,
            staff: staffMembers.length,
          },
          payload: snapshotPayload,
          createdBy: activeActorUid,
          createdByName: userProfile.displayName,
          createdAt: nowTs,
        };
        setBackups((prev) => {
          const next = [localBackup, ...prev].slice(0, 15);
          writeWorkspaceCache(activeCacheUid, { backups: next });
          return next;
        });
        setWorkspace((prev) => {
          if (!prev) return prev;
          const nextWs: Workspace = {
            ...prev,
            lastAutoBackupAt: nowTs,
            lastBackupStatus: 'COMPLETED',
            updatedAt: nowTs,
          };
          writeWorkspaceCache(activeCacheUid, { workspace: nextWs });
          return nextWs;
        });
        setBackupAlert(null);
        await writeActivity(`Created ${backupType.toLowerCase()} device backup`, `${medicals.length} stores`);
        return localBackup;
      }

      // Keep Firestore backup doc under 750KB limit; archive full payload in server vault
      const canInlineInFirestore = rawJson.length < 700_000;
      const backupRecord: WorkspaceBackup = {
        backupId,
        workspaceId: workspace.workspaceId,
        backupType,
        status: 'COMPLETED',
        checksum,
        recordCounts: {
          medicals: medicals.length,
          visits: visits.length,
          staff: staffMembers.length,
        },
        ...(canInlineInFirestore ? { payload: snapshotPayload } : {}),
        createdBy: firebaseUser!.uid,
        createdByName: userProfile.displayName,
        createdAt: serverTimestamp(),
      };

      try {
        await setDoc(doc(db, 'workspaces', workspace.workspaceId, 'backups', backupId), backupRecord);
        // Mirror to local vault on best-effort basis without failing Firestore backup status
        try {
          const token = await firebaseUser!.getIdToken();
          await fetch('/api/backups/save', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              workspaceId: workspace.workspaceId,
              backupId,
              payload: snapshotPayload,
            }),
          });
        } catch (mirrorErr) {
          console.warn('Server backup mirror skipped:', mirrorErr);
        }

        await updateDoc(doc(db, 'workspaces', workspace.workspaceId), {
          lastAutoBackupAt: serverTimestamp(),
          lastBackupStatus: 'COMPLETED',
          updatedAt: serverTimestamp(),
        });
        setBackupAlert(null);
        await writeActivity(`Created ${backupType.toLowerCase()} cloud backup`, `${medicals.length} stores`);
        return backupRecord;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Cloud backup failed';
        setBackupAlert(`Backup alert: ${msg}`);
        try {
          await updateDoc(doc(db, 'workspaces', workspace.workspaceId), {
            lastBackupStatus: 'FAILED',
            updatedAt: serverTimestamp(),
          });
        } catch {
          // ignore
        }
        handleFirestoreError(err, OperationType.WRITE, `workspaces/${workspace.workspaceId}/backups/${backupId}`);
      }
    },
    [
      firebaseUser,
      userProfile,
      workspace,
      medicals,
      visits,
      staffMembers,
      isLocalOnlyMode,
      activeActorUid,
      activeCacheUid,
      writeActivity,
    ]
  );

  // Automatic 24-hour backup scheduler (with 6-hour failure cooldown so saves never trigger repeat backups)
  useEffect(() => {
    if (!workspace || !isWorkspaceOwner || isWorkspaceLocked) return;
    if (!workspace.autoBackupEnabled || medicals.length === 0) return;

    const checkAndRunAutoBackup = () => {
      if (autoBackupRunningRef.current) return;
      const now = Date.now();
      if (lastAutoBackupAttemptMsRef.current && now - lastAutoBackupAttemptMsRef.current < 6 * 60 * 60 * 1000) {
        return;
      }
      const lastMs = toMillis(workspace.lastAutoBackupAt);
      if (!lastMs || now - lastMs >= AUTO_BACKUP_INTERVAL_MS) {
        autoBackupRunningRef.current = true;
        lastAutoBackupAttemptMsRef.current = now;
        createBackup('AUTO_24H')
          .catch((err) => {
            console.error('Auto 24h backup failed:', err);
          })
          .finally(() => {
            autoBackupRunningRef.current = false;
          });
      }
    };

    checkAndRunAutoBackup();
    const timer = setInterval(checkAndRunAutoBackup, 30 * 60 * 1000);
    return () => clearInterval(timer);
  }, [workspace, isWorkspaceOwner, isWorkspaceLocked, medicals.length, createBackup]);

  const addMedical: AuthWorkspaceContextValue['addMedical'] = useCallback(
    async (input) => {
      if (!userProfile || !workspace) throw new Error('Workspace session is not ready.');
      if (!permissions.canAddMedical) throw new Error('You do not have permission to add medical stores.');

      const dup = findDuplicateMedical(
        {
          name: input.name,
          phone: input.phone,
          placeId: input.placeId,
          lat: input.lat,
          lng: input.lng,
          city: input.city,
        },
        medicals
      );
      if (dup) {
        throw new Error(`Duplicate detected: "${dup.name}" (${dup.phone}) already exists in ${dup.city}.`);
      }

      const cleanState = (matchIndianStateName(input.state.trim()) || input.state.trim() || 'India').slice(0, 80);
      const cleanDistrict = (normalizeIndianDistrictName(input.district.trim(), cleanState) || input.district.trim() || 'District').slice(0, 80);
      const safeName = (input.name.trim() || 'Medical Store').slice(0, 180);
      const safePhone = (input.phone.trim() || 'Not listed').slice(0, 30);
      const safeWhatsapp = ((input.whatsapp || safePhone).trim() || safePhone).slice(0, 30);
      const safeAddress = (input.address.trim() || 'Address available on Google Maps').slice(0, 400);
      const safeCity = (input.city.trim() || cleanDistrict).slice(0, 80);
      const safeLat = Number.isFinite(Number(input.lat)) ? Math.max(-90, Math.min(90, Number(input.lat))) : 22.5937;
      const safeLng = Number.isFinite(Number(input.lng)) ? Math.max(-180, Math.min(180, Number(input.lng))) : 78.9629;

      const medicalId = makeId('med');
      const nowTs = Timestamp.now();
      const record: MedicalStore = {
        medicalId,
        workspaceId: workspace.workspaceId,
        ownerUid: workspace.ownerUid,
        name: safeName,
        ownerName: (input.ownerName || '').trim().slice(0, 120),
        phone: safePhone,
        whatsapp: safeWhatsapp,
        address: safeAddress,
        state: cleanState,
        district: cleanDistrict,
        taluka: (input.taluka || '').trim().slice(0, 100),
        village: (input.village || '').trim().slice(0, 120),
        city: safeCity,
        pincode: (input.pincode || '').trim().slice(0, 10),
        mapsLink: (input.mapsLink || '').trim().slice(0, 600),
        placeId: (input.placeId || '').trim().slice(0, 200),
        lat: safeLat,
        lng: safeLng,
        notes: (input.notes || '').trim().slice(0, 2000),
        isFavorite: Boolean(input.isFavorite),
        isArchived: false,
        isDeleted: false,
        deletedAt: null,
        deletedBy: null,
        deletedByName: null,
        addedBy: activeActorUid,
        addedByName: (userProfile.displayName || 'User').slice(0, 120),
        lastVisitAt: null,
        visitCount: 0,
        source: input.source,
        businessCategory: input.businessCategory || 'RETAIL_MEDICAL',
        createdAt: isLocalOnlyMode ? nowTs : serverTimestamp(),
        updatedAt: isLocalOnlyMode ? nowTs : serverTimestamp(),
      };

      if (isLocalOnlyMode) {
        setMedicals((prev) => {
          const next = [record, ...prev];
          writeWorkspaceCache(activeCacheUid, { medicals: next });
          return next;
        });
        await writeActivity('Added medical store', record.name);
        return medicalId;
      }

      const path = `workspaces/${workspace.workspaceId}/medicals/${medicalId}`;
      try {
        await setDoc(doc(db, 'workspaces', workspace.workspaceId, 'medicals', medicalId), record);
        await writeActivity('Added medical store', record.name);
        return medicalId;
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, path);
      }
    },
    [
      userProfile,
      workspace,
      permissions.canAddMedical,
      medicals,
      activeActorUid,
      activeCacheUid,
      isLocalOnlyMode,
      writeActivity,
    ]
  );

  const updateMedical = useCallback(
    async (medicalId: string, patch: Partial<MedicalStore>) => {
      if (!workspace) throw new Error('No active workspace.');
      if (!permissions.canEditMedical) throw new Error('Permission denied to edit medical stores.');
      const path = `workspaces/${workspace.workspaceId}/medicals/${medicalId}`;

      const cleanPatch: Record<string, any> = {};
      if (patch.name !== undefined) cleanPatch.name = (patch.name.trim() || 'Medical Store').slice(0, 180);
      if (patch.ownerName !== undefined) cleanPatch.ownerName = patch.ownerName.trim().slice(0, 120);
      if (patch.phone !== undefined) cleanPatch.phone = (patch.phone.trim() || 'Not listed').slice(0, 30);
      if (patch.whatsapp !== undefined) cleanPatch.whatsapp = patch.whatsapp.trim().slice(0, 30);
      if (patch.address !== undefined) {
        cleanPatch.address = (patch.address.trim() || 'Address available on Google Maps').slice(0, 400);
      }
      if (patch.state !== undefined) {
        cleanPatch.state = (matchIndianStateName(patch.state.trim()) || patch.state.trim() || 'India').slice(0, 80);
      }
      if (patch.district !== undefined) {
        cleanPatch.district = (patch.district.trim() || 'District').slice(0, 80);
      }
      if (patch.taluka !== undefined) cleanPatch.taluka = patch.taluka.trim().slice(0, 100);
      if (patch.village !== undefined) cleanPatch.village = patch.village.trim().slice(0, 120);
      if (patch.city !== undefined) cleanPatch.city = (patch.city.trim() || 'City').slice(0, 80);
      if (patch.pincode !== undefined) cleanPatch.pincode = patch.pincode.trim().slice(0, 10);
      if (patch.mapsLink !== undefined) cleanPatch.mapsLink = patch.mapsLink.trim().slice(0, 600);
      if (patch.placeId !== undefined) cleanPatch.placeId = patch.placeId.trim().slice(0, 200);
      if (patch.notes !== undefined) cleanPatch.notes = patch.notes.trim().slice(0, 2000);
      if (patch.lat !== undefined && Number.isFinite(Number(patch.lat))) {
        cleanPatch.lat = Math.max(-90, Math.min(90, Number(patch.lat)));
      }
      if (patch.lng !== undefined && Number.isFinite(Number(patch.lng))) {
        cleanPatch.lng = Math.max(-180, Math.min(180, Number(patch.lng)));
      }
      if (patch.isFavorite !== undefined) cleanPatch.isFavorite = Boolean(patch.isFavorite);
      if (patch.isArchived !== undefined) cleanPatch.isArchived = Boolean(patch.isArchived);
      if (patch.businessCategory !== undefined) cleanPatch.businessCategory = patch.businessCategory;

      if (isLocalOnlyMode) {
        const nowTs = Timestamp.now();
        setMedicals((prev) => {
          const next = prev.map((m) =>
            m.medicalId === medicalId ? { ...m, ...cleanPatch, updatedAt: nowTs } : m
          );
          writeWorkspaceCache(activeCacheUid, { medicals: next });
          return next;
        });
        await writeActivity('Updated medical store', cleanPatch.name || medicalId);
        return;
      }

      try {
        await updateDoc(doc(db, 'workspaces', workspace.workspaceId, 'medicals', medicalId), {
          ...cleanPatch,
          updatedAt: serverTimestamp(),
        });
        await writeActivity('Updated medical store', cleanPatch.name || medicalId);
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
    },
    [workspace, permissions.canEditMedical, isLocalOnlyMode, activeCacheUid, writeActivity]
  );

  const toggleFavorite = useCallback(
    async (medicalId: string, nextVal: boolean) => {
      if (!workspace) return;
      if (isLocalOnlyMode) {
        const nowTs = Timestamp.now();
        setMedicals((prev) => {
          const next = prev.map((m) =>
            m.medicalId === medicalId ? { ...m, isFavorite: nextVal, updatedAt: nowTs } : m
          );
          writeWorkspaceCache(activeCacheUid, { medicals: next });
          return next;
        });
        return;
      }
      const path = `workspaces/${workspace.workspaceId}/medicals/${medicalId}`;
      try {
        await updateDoc(doc(db, 'workspaces', workspace.workspaceId, 'medicals', medicalId), {
          isFavorite: nextVal,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
    },
    [workspace, isLocalOnlyMode, activeCacheUid]
  );

  const toggleArchive = useCallback(
    async (medicalId: string, nextVal: boolean) => {
      if (!workspace) return;
      if (isLocalOnlyMode) {
        const nowTs = Timestamp.now();
        setMedicals((prev) => {
          const next = prev.map((m) =>
            m.medicalId === medicalId ? { ...m, isArchived: nextVal, updatedAt: nowTs } : m
          );
          writeWorkspaceCache(activeCacheUid, { medicals: next });
          return next;
        });
        await writeActivity(nextVal ? 'Archived medical store' : 'Unarchived medical store', medicalId);
        return;
      }
      const path = `workspaces/${workspace.workspaceId}/medicals/${medicalId}`;
      try {
        await updateDoc(doc(db, 'workspaces', workspace.workspaceId, 'medicals', medicalId), {
          isArchived: nextVal,
          updatedAt: serverTimestamp(),
        });
        await writeActivity(nextVal ? 'Archived medical store' : 'Unarchived medical store', medicalId);
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
    },
    [workspace, isLocalOnlyMode, activeCacheUid, writeActivity]
  );

  const softDeleteMedical = useCallback(
    async (medicalId: string) => {
      if (!userProfile || !workspace) return;
      if (!permissions.canDeleteMedical && !isWorkspaceOwner) {
        throw new Error('Permission denied to move medical record to Recycle Bin.');
      }
      const target = medicals.find((m) => m.medicalId === medicalId);
      if (isLocalOnlyMode) {
        const nowTs = Timestamp.now();
        setMedicals((prev) => {
          const next = prev.map((m) =>
            m.medicalId === medicalId
              ? {
                  ...m,
                  isDeleted: true,
                  deletedAt: nowTs,
                  deletedBy: activeActorUid,
                  deletedByName: userProfile.displayName,
                  updatedAt: nowTs,
                }
              : m
          );
          writeWorkspaceCache(activeCacheUid, { medicals: next });
          return next;
        });
        await writeActivity('Moved medical store to Recycle Bin', target?.name || medicalId);
        return;
      }
      const path = `workspaces/${workspace.workspaceId}/medicals/${medicalId}`;
      try {
        await updateDoc(doc(db, 'workspaces', workspace.workspaceId, 'medicals', medicalId), {
          isDeleted: true,
          deletedAt: serverTimestamp(),
          deletedBy: activeActorUid,
          deletedByName: userProfile.displayName,
          updatedAt: serverTimestamp(),
        });
        await writeActivity('Moved medical store to Recycle Bin', target?.name || medicalId);
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
    },
    [
      userProfile,
      workspace,
      permissions.canDeleteMedical,
      isWorkspaceOwner,
      medicals,
      isLocalOnlyMode,
      activeActorUid,
      activeCacheUid,
      writeActivity,
    ]
  );

  const restoreMedical = useCallback(
    async (medicalId: string) => {
      if (!workspace || !isWorkspaceOwner) throw new Error('Only Workspace Admin can restore deleted records.');
      const target = medicals.find((m) => m.medicalId === medicalId);
      if (isLocalOnlyMode) {
        const nowTs = Timestamp.now();
        setMedicals((prev) => {
          const next = prev.map((m) =>
            m.medicalId === medicalId
              ? {
                  ...m,
                  isDeleted: false,
                  deletedAt: null,
                  deletedBy: null,
                  deletedByName: null,
                  updatedAt: nowTs,
                }
              : m
          );
          writeWorkspaceCache(activeCacheUid, { medicals: next });
          return next;
        });
        await writeActivity('Restored medical store from Recycle Bin', target?.name || medicalId);
        return;
      }
      const path = `workspaces/${workspace.workspaceId}/medicals/${medicalId}`;
      try {
        await updateDoc(doc(db, 'workspaces', workspace.workspaceId, 'medicals', medicalId), {
          isDeleted: false,
          deletedAt: null,
          deletedBy: null,
          deletedByName: null,
          updatedAt: serverTimestamp(),
        });
        await writeActivity('Restored medical store from Recycle Bin', target?.name || medicalId);
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
    },
    [workspace, isWorkspaceOwner, medicals, isLocalOnlyMode, activeCacheUid, writeActivity]
  );

  const permanentlyDeleteMedical = useCallback(
    async (medicalId: string) => {
      if (!workspace || !isWorkspaceOwner) throw new Error('Only Workspace Admin can permanently purge records.');
      const target = medicals.find((m) => m.medicalId === medicalId);
      if (!target?.isDeleted) {
        throw new Error('Records must be in the Recycle Bin before permanent deletion.');
      }
      if (isLocalOnlyMode) {
        setMedicals((prev) => {
          const next = prev.filter((m) => m.medicalId !== medicalId);
          writeWorkspaceCache(activeCacheUid, { medicals: next });
          return next;
        });
        await writeActivity('Permanently deleted medical store', target.name);
        return;
      }
      const path = `workspaces/${workspace.workspaceId}/medicals/${medicalId}`;
      try {
        await deleteDoc(doc(db, 'workspaces', workspace.workspaceId, 'medicals', medicalId));
        await writeActivity('Permanently deleted medical store', target.name);
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, path);
      }
    },
    [workspace, isWorkspaceOwner, medicals, isLocalOnlyMode, activeCacheUid, writeActivity]
  );

  const logVisit: AuthWorkspaceContextValue['logVisit'] = useCallback(
    async (input) => {
      if (!userProfile || !workspace) throw new Error('Workspace session is not ready.');
      if (!permissions.canLogVisits) throw new Error('Permission denied to log visits.');
      const targetMed = medicals.find((m) => m.medicalId === input.medicalId);
      if (!targetMed) {
        throw new Error('Selected medical store no longer exists in your workspace.');
      }
      const visitId = makeId('vis');
      const nextCount = (targetMed.visitCount || 0) + 1;
      const safeMedName = (input.medicalName.trim() || targetMed.name || 'Medical Store').slice(0, 180);
      const safeStaffName = (userProfile.displayName || 'Staff').trim().slice(0, 120) || 'Staff';
      const safeNotes = input.notes.trim().slice(0, 2000);
      const nowTs = Timestamp.now();

      const visitDoc: VisitLog = {
        visitId,
        workspaceId: workspace.workspaceId,
        medicalId: input.medicalId,
        medicalName: safeMedName,
        staffUid: activeActorUid,
        staffName: safeStaffName,
        visitAt: Timestamp.fromDate(input.visitAt),
        notes: safeNotes,
        nextFollowUpAt: input.nextFollowUpAt ? Timestamp.fromDate(input.nextFollowUpAt) : null,
        followUpStatus: input.nextFollowUpAt ? 'PENDING' : 'NONE',
        createdAt: isLocalOnlyMode ? nowTs : serverTimestamp(),
        updatedAt: isLocalOnlyMode ? nowTs : serverTimestamp(),
      };

      if (isLocalOnlyMode) {
        setVisits((prev) => {
          const next = [visitDoc, ...prev];
          writeWorkspaceCache(activeCacheUid, { visits: next });
          return next;
        });
        setMedicals((prev) => {
          const next = prev.map((m) =>
            m.medicalId === input.medicalId
              ? {
                  ...m,
                  lastVisitAt: Timestamp.fromDate(input.visitAt),
                  visitCount: nextCount,
                  updatedAt: nowTs,
                }
              : m
          );
          writeWorkspaceCache(activeCacheUid, { medicals: next });
          return next;
        });
        await writeActivity('Logged store visit', safeMedName);
        return;
      }

      const batch = writeBatch(db);
      batch.set(doc(db, 'workspaces', workspace.workspaceId, 'visits', visitId), visitDoc);
      batch.update(doc(db, 'workspaces', workspace.workspaceId, 'medicals', input.medicalId), {
        lastVisitAt: Timestamp.fromDate(input.visitAt),
        visitCount: nextCount,
        updatedAt: serverTimestamp(),
      });
      try {
        await batch.commit();
        await writeActivity('Logged store visit', safeMedName);
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `workspaces/${workspace.workspaceId}/visits/${visitId}`);
      }
    },
    [
      userProfile,
      workspace,
      permissions.canLogVisits,
      medicals,
      isLocalOnlyMode,
      activeActorUid,
      activeCacheUid,
      writeActivity,
    ]
  );

  const updateVisitFollowUp = useCallback(
    async (visitId: string, status: 'NONE' | 'PENDING' | 'COMPLETED', notes?: string) => {
      if (!workspace) return;
      if (isLocalOnlyMode) {
        const nowTs = Timestamp.now();
        setVisits((prev) => {
          const next = prev.map((v) =>
            v.visitId === visitId
              ? {
                  ...v,
                  followUpStatus: status,
                  ...(notes !== undefined ? { notes: notes.trim().slice(0, 2000) } : {}),
                  updatedAt: nowTs,
                }
              : v
          );
          writeWorkspaceCache(activeCacheUid, { visits: next });
          return next;
        });
        return;
      }
      const path = `workspaces/${workspace.workspaceId}/visits/${visitId}`;
      try {
        await updateDoc(doc(db, 'workspaces', workspace.workspaceId, 'visits', visitId), {
          followUpStatus: status,
          ...(notes !== undefined ? { notes: notes.trim().slice(0, 2000) } : {}),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
    },
    [workspace, isLocalOnlyMode, activeCacheUid]
  );

  const createStaffAccount: AuthWorkspaceContextValue['createStaffAccount'] = useCallback(
    async (input) => {
      if (!firebaseUser || isLocalOnlyMode || !workspace || !isWorkspaceOwner) {
        throw new Error('Sign in with Cloud Sync (in the menu) to manage team staff accounts.');
      }
      const emailLower = input.email.trim().toLowerCase().slice(0, 200);
      const safeName = (input.name.trim() || 'Staff Member').slice(0, 120);
      const safePhone = (input.phone || '').trim().slice(0, 30);
      const safeBusiness = (workspace.businessName || 'Medical Directory').trim().slice(0, 160);
      const inviteId = makeId('inv');
      let directUid: string | null = null;
      let warning: string | undefined;

      if (input.tempPassword && input.tempPassword.length >= 6) {
        try {
          const created = await provisionStaffAuthAccount(emailLower, input.tempPassword);
          directUid = created.uid;
        } catch (err: any) {
          warning =
            err?.code === 'auth/operation-not-allowed'
              ? 'Email/Password login is not enabled in Firebase Console yet; created verified staff invite so staff can sign in with Google.'
              : err?.message || 'Created invite instead of direct password login.';
        }
      }

      try {
        const batch = writeBatch(db);

        if (directUid) {
          const staffDoc: StaffMember = {
            staffUid: directUid,
            workspaceId: workspace.workspaceId,
            name: safeName,
            email: emailLower,
            phone: safePhone,
            role: 'STAFF',
            status: 'ACTIVE',
            permissions: input.permissions,
            createdBy: firebaseUser.uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          batch.set(doc(db, 'workspaces', workspace.workspaceId, 'staff', directUid), staffDoc);
        } else {
          const inviteDoc: StaffInvite = {
            inviteId,
            workspaceId: workspace.workspaceId,
            workspaceOwnerUid: workspace.ownerUid,
            businessName: safeBusiness,
            email: emailLower,
            name: safeName,
            phone: safePhone,
            permissions: input.permissions,
            status: 'PENDING',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          batch.set(doc(db, 'staff_invites', inviteId), inviteDoc);
        }

        await batch.commit();
        await writeActivity('Added staff member', safeName);
        return {
          inviteId,
          mode: directUid ? 'DIRECT_AND_INVITE' : 'INVITE_ONLY',
          warning,
        };
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, directUid ? `workspaces/${workspace.workspaceId}/staff` : 'staff_invites');
      }
    },
    [firebaseUser, workspace, isWorkspaceOwner, writeActivity]
  );

  const updateStaffMember: AuthWorkspaceContextValue['updateStaffMember'] = useCallback(
    async (staffUid, patch) => {
      if (!workspace || !isWorkspaceOwner) throw new Error('Only Workspace Admin can modify staff.');
      const path = `workspaces/${workspace.workspaceId}/staff/${staffUid}`;
      const cleanPatch: Record<string, any> = {};
      if (patch.status !== undefined) cleanPatch.status = patch.status;
      if (patch.permissions !== undefined) cleanPatch.permissions = patch.permissions;
      if (patch.name !== undefined) cleanPatch.name = (patch.name.trim() || 'Staff Member').slice(0, 120);
      if (patch.phone !== undefined) cleanPatch.phone = patch.phone.trim().slice(0, 30);

      try {
        await updateDoc(doc(db, 'workspaces', workspace.workspaceId, 'staff', staffUid), {
          ...cleanPatch,
          updatedAt: serverTimestamp(),
        });
        await writeActivity('Updated staff permissions/status', staffUid);
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
    },
    [workspace, isWorkspaceOwner, writeActivity]
  );

  const removeStaffMember = useCallback(
    async (staffUid: string) => {
      if (!workspace || !isWorkspaceOwner) throw new Error('Only Workspace Admin can remove staff.');
      const target = staffMembers.find((s) => s.staffUid === staffUid);
      const path = `workspaces/${workspace.workspaceId}/staff/${staffUid}`;
      try {
        await deleteDoc(doc(db, 'workspaces', workspace.workspaceId, 'staff', staffUid));
        await writeActivity('Removed staff member', target?.name || staffUid);
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, path);
      }
    },
    [workspace, isWorkspaceOwner, staffMembers, writeActivity]
  );

  const revokeStaffInvite = useCallback(
    async (inviteId: string) => {
      if (!isWorkspaceOwner) return;
      try {
        await deleteDoc(doc(db, 'staff_invites', inviteId));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `staff_invites/${inviteId}`);
      }
    },
    [isWorkspaceOwner]
  );

  const restoreFromBackup = useCallback(
    async (backup: WorkspaceBackup) => {
      if (!userProfile || !workspace || !isWorkspaceOwner) {
        throw new Error('Only Workspace Admin can restore a backup.');
      }
      if (!backup.payload) {
        throw new Error('This backup payload is archived externally; download the JSON file and use Import to restore.');
      }

      // 1. Mandatory Pre-Restore Safety Backup
      const safetyBackup = await createBackup('PRE_RESTORE_SAFETY');

      // 2. Apply backup records into isolated workspace with strict schema validation & batch pacing
      const restoredMedicals = backup.payload.medicals || [];
      const restoredVisits = backup.payload.visits || [];

      const safeTs = (val: any): Timestamp | null => {
        if (!val) return null;
        if (val instanceof Timestamp) return val;
        if (typeof val?.toDate === 'function') return Timestamp.fromDate(val.toDate());
        const ms = Date.parse(String(val));
        return Number.isFinite(ms) ? Timestamp.fromMillis(ms) : null;
      };

      const validCategory = (cat: any): BusinessCategory =>
        cat === 'PHARMA_WHOLESALE' || cat === 'COSMETIC_WHOLESALE' || cat === 'AYURVEDIC_WHOLESALE'
          ? cat
          : 'RETAIL_MEDICAL';

      const validSource = (src: any): MedicalSource =>
        src === 'MANUAL' || src === 'MAPS_LINK' || src === 'NEARBY_SEARCH' || src === 'IMPORT'
          ? src
          : 'IMPORT';

      const safeOwnerActor = (userProfile.displayName || 'Owner').trim().slice(0, 120) || 'Owner';
      const nowTs = Timestamp.now();

      if (isLocalOnlyMode) {
        const restoredMedIds = new Set(restoredMedicals.map((m: any) => m.medicalId));
        const nextMedicalsList: MedicalStore[] = [];

        for (const existingMed of medicals) {
          if (!restoredMedIds.has(existingMed.medicalId) && !existingMed.isDeleted) {
            nextMedicalsList.push({
              ...existingMed,
              isDeleted: true,
              deletedAt: nowTs,
              deletedBy: activeActorUid,
              deletedByName: safeOwnerActor,
              updatedAt: nowTs,
            });
          }
        }

        for (const m of restoredMedicals) {
          const medId = m.medicalId && /^[a-zA-Z0-9_-]{1,128}$/.test(String(m.medicalId))
            ? String(m.medicalId)
            : makeId('med');
          const existingDoc = medicals.find((ex) => ex.medicalId === medId);
          const cleanState = (matchIndianStateName(String(m.state || '').trim()) || String(m.state || 'India').trim() || 'India').slice(0, 80);
          const cleanDistrict = (normalizeIndianDistrictName(String(m.district || '').trim(), cleanState) || String(m.district || 'District').trim() || 'District').slice(0, 80);
          const cleanLat = Number.isFinite(Number(m.lat)) ? Math.max(-90, Math.min(90, Number(m.lat))) : 22.5937;
          const cleanLng = Number.isFinite(Number(m.lng)) ? Math.max(-180, Math.min(180, Number(m.lng))) : 78.9629;

          nextMedicalsList.push({
            medicalId: medId,
            workspaceId: workspace.workspaceId,
            ownerUid: workspace.ownerUid,
            name: (String(m.name || 'Medical Store').trim() || 'Medical Store').slice(0, 180),
            ownerName: String(m.ownerName || '').trim().slice(0, 120),
            phone: (String(m.phone || 'Not listed').trim() || 'Not listed').slice(0, 30),
            whatsapp: String(m.whatsapp || m.phone || '').trim().slice(0, 30),
            address: (String(m.address || 'Address available on Google Maps').trim() || 'Address available on Google Maps').slice(0, 400),
            state: cleanState,
            district: cleanDistrict,
            taluka: String(m.taluka || '').trim().slice(0, 100),
            village: String(m.village || '').trim().slice(0, 120),
            city: (String(m.city || cleanDistrict).trim() || cleanDistrict).slice(0, 80),
            pincode: String(m.pincode || '').trim().slice(0, 10),
            mapsLink: String(m.mapsLink || '').trim().slice(0, 600),
            placeId: String(m.placeId || '').trim().slice(0, 200),
            lat: cleanLat,
            lng: cleanLng,
            notes: String(m.notes || '').trim().slice(0, 2000),
            isFavorite: Boolean(m.isFavorite),
            isArchived: Boolean(m.isArchived),
            isDeleted: Boolean(m.isDeleted),
            deletedAt: safeTs(m.deletedAt),
            deletedBy: m.deletedBy ? String(m.deletedBy).slice(0, 128) : null,
            deletedByName: m.deletedByName ? String(m.deletedByName).slice(0, 120) : null,
            addedBy: existingDoc?.addedBy || activeActorUid,
            addedByName: (String(m.addedByName || safeOwnerActor).trim() || safeOwnerActor).slice(0, 120),
            lastVisitAt: safeTs(m.lastVisitAt),
            visitCount: Math.max(0, Number(m.visitCount) || 0),
            source: validSource(m.source),
            businessCategory: validCategory(m.businessCategory),
            createdAt: existingDoc?.createdAt || nowTs,
            updatedAt: nowTs,
          });
        }

        const restoredVisitIds = new Set(restoredVisits.map((v: any) => v.visitId));
        const nextVisitsList: VisitLog[] = visits.filter((v) => !restoredVisitIds.has(v.visitId));
        for (const v of restoredVisits) {
          const visitId = v.visitId && /^[a-zA-Z0-9_-]{1,128}$/.test(String(v.visitId))
            ? String(v.visitId)
            : makeId('vis');
          const medId = String(v.medicalId || '');
          if (!medId || !/^[a-zA-Z0-9_-]{1,128}$/.test(medId)) continue;
          const existingVisit = visits.find((ex) => ex.visitId === visitId);
          const followStatus =
            v.followUpStatus === 'PENDING' || v.followUpStatus === 'COMPLETED' ? v.followUpStatus : 'NONE';
          nextVisitsList.push({
            visitId,
            workspaceId: workspace.workspaceId,
            medicalId: medId,
            medicalName: (String(v.medicalName || 'Medical Store').trim() || 'Medical Store').slice(0, 180),
            staffUid: existingVisit?.staffUid || activeActorUid,
            staffName: (String(v.staffName || safeOwnerActor).trim() || safeOwnerActor).slice(0, 120),
            visitAt: safeTs(v.visitAt) || nowTs,
            notes: String(v.notes || '').trim().slice(0, 2000),
            nextFollowUpAt: safeTs(v.nextFollowUpAt),
            followUpStatus: followStatus,
            createdAt: existingVisit?.createdAt || nowTs,
            updatedAt: nowTs,
          });
        }

        const recoveryEntry: RecoveryHistory = {
          recoveryId: makeId('rec'),
          workspaceId: workspace.workspaceId,
          sourceBackupId: backup.backupId,
          safetyBackupId: safetyBackup.backupId,
          restoredBy: activeActorUid,
          restoredByName: safeOwnerActor,
          restoredMedicalsCount: restoredMedicals.length,
          restoredVisitsCount: restoredVisits.length,
          restoredAt: nowTs,
        };

        setMedicals(nextMedicalsList);
        setVisits(nextVisitsList);
        setRecoveryHistory((prev) => {
          const nextRec = [recoveryEntry, ...prev].slice(0, 15);
          writeWorkspaceCache(activeCacheUid, {
            medicals: nextMedicalsList,
            visits: nextVisitsList,
            recoveryHistory: nextRec,
          });
          return nextRec;
        });
        await writeActivity('Restored workspace from device backup', backup.backupId);
        return;
      }

      try {
        const batchList: ReturnType<typeof writeBatch>[] = [];
        let currentBatch = writeBatch(db);
        let opCount = 0;

        const enqueueSet = (ref: any, data: any) => {
          currentBatch.set(ref, data);
          opCount++;
          if (opCount >= 120) {
            batchList.push(currentBatch);
            currentBatch = writeBatch(db);
            opCount = 0;
          }
        };

        const enqueueUpdate = (ref: any, data: any) => {
          currentBatch.update(ref, data);
          opCount++;
          if (opCount >= 120) {
            batchList.push(currentBatch);
            currentBatch = writeBatch(db);
            opCount = 0;
          }
        };

        // Soft-archive current medicals not in restored list so nothing is silently erased
        const restoredMedIds = new Set(restoredMedicals.map((m: any) => m.medicalId));
        for (const existingMed of medicals) {
          if (!restoredMedIds.has(existingMed.medicalId) && !existingMed.isDeleted) {
            enqueueUpdate(doc(db, 'workspaces', workspace.workspaceId, 'medicals', existingMed.medicalId), {
              isDeleted: true,
              deletedAt: serverTimestamp(),
              deletedBy: firebaseUser!.uid,
              deletedByName: (userProfile.displayName || 'Owner').slice(0, 120),
              updatedAt: serverTimestamp(),
            });
          }
        }

        for (const m of restoredMedicals) {
          const medId = m.medicalId && /^[a-zA-Z0-9_-]{1,128}$/.test(String(m.medicalId))
            ? String(m.medicalId)
            : makeId('med');
          const existingDoc = medicals.find((ex) => ex.medicalId === medId);
          const cleanState = (matchIndianStateName(String(m.state || '').trim()) || String(m.state || 'India').trim() || 'India').slice(0, 80);
          const cleanDistrict = (normalizeIndianDistrictName(String(m.district || '').trim(), cleanState) || String(m.district || 'District').trim() || 'District').slice(0, 80);
          const cleanLat = Number.isFinite(Number(m.lat)) ? Math.max(-90, Math.min(90, Number(m.lat))) : 22.5937;
          const cleanLng = Number.isFinite(Number(m.lng)) ? Math.max(-180, Math.min(180, Number(m.lng))) : 78.9629;

          const cleanMed: MedicalStore = {
            medicalId: medId,
            workspaceId: workspace.workspaceId,
            ownerUid: workspace.ownerUid,
            name: (String(m.name || 'Medical Store').trim() || 'Medical Store').slice(0, 180),
            ownerName: String(m.ownerName || '').trim().slice(0, 120),
            phone: (String(m.phone || 'Not listed').trim() || 'Not listed').slice(0, 30),
            whatsapp: String(m.whatsapp || m.phone || '').trim().slice(0, 30),
            address: (String(m.address || 'Address available on Google Maps').trim() || 'Address available on Google Maps').slice(0, 400),
            state: cleanState,
            district: cleanDistrict,
            taluka: String(m.taluka || '').trim().slice(0, 100),
            village: String(m.village || '').trim().slice(0, 120),
            city: (String(m.city || cleanDistrict).trim() || cleanDistrict).slice(0, 80),
            pincode: String(m.pincode || '').trim().slice(0, 10),
            mapsLink: String(m.mapsLink || '').trim().slice(0, 600),
            placeId: String(m.placeId || '').trim().slice(0, 200),
            lat: cleanLat,
            lng: cleanLng,
            notes: String(m.notes || '').trim().slice(0, 2000),
            isFavorite: Boolean(m.isFavorite),
            isArchived: Boolean(m.isArchived),
            isDeleted: Boolean(m.isDeleted),
            deletedAt: safeTs(m.deletedAt),
            deletedBy: m.deletedBy ? String(m.deletedBy).slice(0, 128) : null,
            deletedByName: m.deletedByName ? String(m.deletedByName).slice(0, 120) : null,
            addedBy: existingDoc?.addedBy || (m.addedBy && /^[a-zA-Z0-9_-]{1,128}$/.test(String(m.addedBy)) ? String(m.addedBy) : firebaseUser!.uid),
            addedByName: (String(m.addedByName || safeOwnerActor).trim() || safeOwnerActor).slice(0, 120),
            lastVisitAt: safeTs(m.lastVisitAt),
            visitCount: Math.max(0, Number(m.visitCount) || 0),
            source: validSource(m.source),
            businessCategory: validCategory(m.businessCategory),
            createdAt: existingDoc?.createdAt || serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          enqueueSet(doc(db, 'workspaces', workspace.workspaceId, 'medicals', medId), cleanMed);
        }

        for (const v of restoredVisits) {
          const visitId = v.visitId && /^[a-zA-Z0-9_-]{1,128}$/.test(String(v.visitId))
            ? String(v.visitId)
            : makeId('vis');
          const medId = String(v.medicalId || '');
          if (!medId || !/^[a-zA-Z0-9_-]{1,128}$/.test(medId)) continue;
          const existingVisit = visits.find((ex) => ex.visitId === visitId);
          const followStatus =
            v.followUpStatus === 'PENDING' || v.followUpStatus === 'COMPLETED' ? v.followUpStatus : 'NONE';

          const cleanVisit: VisitLog = {
            visitId,
            workspaceId: workspace.workspaceId,
            medicalId: medId,
            medicalName: (String(v.medicalName || 'Medical Store').trim() || 'Medical Store').slice(0, 180),
            staffUid: existingVisit?.staffUid || (v.staffUid && /^[a-zA-Z0-9_-]{1,128}$/.test(String(v.staffUid)) ? String(v.staffUid) : firebaseUser!.uid),
            staffName: (String(v.staffName || safeOwnerActor).trim() || safeOwnerActor).slice(0, 120),
            visitAt: safeTs(v.visitAt) || Timestamp.now(),
            notes: String(v.notes || '').trim().slice(0, 2000),
            nextFollowUpAt: safeTs(v.nextFollowUpAt),
            followUpStatus: followStatus,
            createdAt: existingVisit?.createdAt || serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          enqueueSet(doc(db, 'workspaces', workspace.workspaceId, 'visits', visitId), cleanVisit);
        }

        const recoveryId = makeId('rec');
        enqueueSet(doc(db, 'workspaces', workspace.workspaceId, 'recovery_history', recoveryId), {
          recoveryId,
          workspaceId: workspace.workspaceId,
          sourceBackupId: backup.backupId,
          safetyBackupId: safetyBackup.backupId,
          restoredBy: firebaseUser!.uid,
          restoredByName: safeOwnerActor,
          restoredMedicalsCount: restoredMedicals.length,
          restoredVisitsCount: restoredVisits.length,
          restoredAt: serverTimestamp(),
        });

        if (opCount > 0) batchList.push(currentBatch);

        const sleepMs = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
        const commitWithRetry = async (batch: ReturnType<typeof writeBatch>) => {
          for (let attempt = 0; attempt < 3; attempt++) {
            try {
              await batch.commit();
              return;
            } catch (err: any) {
              const msg = String(err?.message || '');
              const code = String(err?.code || '');
              const isTransient =
                code === 'unavailable' ||
                code === 'aborted' ||
                msg.includes('Write stream exhausted') ||
                (code === 'resource-exhausted' && !msg.includes('Free daily'));
              if (!isTransient || attempt === 2) throw err;
              await sleepMs(700 * (attempt + 1));
            }
          }
        };

        for (let i = 0; i < batchList.length; i++) {
          await commitWithRetry(batchList[i]);
          if (i < batchList.length - 1) {
            await sleepMs(250);
          }
        }

        await writeActivity('Restored workspace from backup', backup.backupId);
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `workspaces/${workspace.workspaceId}/recovery_history`);
      }
    },
    [
      firebaseUser,
      userProfile,
      workspace,
      isWorkspaceOwner,
      createBackup,
      medicals,
      visits,
      isLocalOnlyMode,
      activeActorUid,
      activeCacheUid,
      writeActivity,
    ]
  );

  const importMedicalsBatch: AuthWorkspaceContextValue['importMedicalsBatch'] = useCallback(
    async (rows, format) => {
      if (!userProfile || !workspace) throw new Error('Workspace session is not ready.');
      if (!permissions.canAddMedical) throw new Error('Permission denied to import records.');

      let imported = 0;
      let skippedDuplicates = 0;
      const workingList = [...medicals];
      const newlyAddedRecords: MedicalStore[] = [];
      const batches: ReturnType<typeof writeBatch>[] = [];
      let currentBatch = writeBatch(db);
      let opCount = 0;
      const nowTs = Timestamp.now();

      const commitChunkIfFull = () => {
        if (!isLocalOnlyMode && opCount >= 120) {
          batches.push(currentBatch);
          currentBatch = writeBatch(db);
          opCount = 0;
        }
      };

      for (const row of rows) {
        const dup = findDuplicateMedical(
          {
            name: row.name,
            phone: row.phone,
            placeId: row.placeId,
            lat: row.lat,
            lng: row.lng,
            city: row.city,
          },
          workingList
        );
        if (dup) {
          skippedDuplicates++;
          continue;
        }
        const cleanState = (matchIndianStateName(row.state.trim()) || row.state.trim() || 'India').slice(0, 80);
        const cleanDistrict = (normalizeIndianDistrictName(row.district.trim(), cleanState) || row.district.trim() || 'District').slice(0, 80);
        const safeName = (row.name.trim() || 'Medical Store').slice(0, 180);
        const safePhone = (row.phone.trim() || 'Not listed').slice(0, 30);
        const safeWhatsapp = ((row.whatsapp || safePhone).trim() || safePhone).slice(0, 30);
        const safeAddress = (row.address.trim() || 'Address available on Google Maps').slice(0, 400);
        const safeCity = (row.city.trim() || cleanDistrict).slice(0, 80);
        const safeLat = Number.isFinite(Number(row.lat)) ? Math.max(-90, Math.min(90, Number(row.lat))) : 22.5937;
        const safeLng = Number.isFinite(Number(row.lng)) ? Math.max(-180, Math.min(180, Number(row.lng))) : 78.9629;

        const medicalId = makeId('med');
        const record: MedicalStore = {
          medicalId,
          workspaceId: workspace.workspaceId,
          ownerUid: workspace.ownerUid,
          name: safeName,
          ownerName: (row.ownerName || '').trim().slice(0, 120),
          phone: safePhone,
          whatsapp: safeWhatsapp,
          address: safeAddress,
          state: cleanState,
          district: cleanDistrict,
          taluka: (row.taluka || '').trim().slice(0, 100),
          village: (row.village || '').trim().slice(0, 120),
          city: safeCity,
          pincode: (row.pincode || '').trim().slice(0, 10),
          mapsLink: (row.mapsLink || '').trim().slice(0, 600),
          placeId: (row.placeId || '').trim().slice(0, 200),
          lat: safeLat,
          lng: safeLng,
          notes: (row.notes || '').trim().slice(0, 2000),
          isFavorite: false,
          isArchived: false,
          isDeleted: false,
          deletedAt: null,
          deletedBy: null,
          deletedByName: null,
          addedBy: activeActorUid,
          addedByName: (userProfile.displayName || 'User').slice(0, 120),
          lastVisitAt: null,
          visitCount: 0,
          source: row.source || 'IMPORT',
          businessCategory: row.businessCategory || 'RETAIL_MEDICAL',
          createdAt: isLocalOnlyMode ? nowTs : serverTimestamp(),
          updatedAt: isLocalOnlyMode ? nowTs : serverTimestamp(),
        };
        if (!isLocalOnlyMode) {
          currentBatch.set(doc(db, 'workspaces', workspace.workspaceId, 'medicals', medicalId), record);
          opCount++;
          commitChunkIfFull();
        }
        workingList.push(record);
        newlyAddedRecords.push(record);
        imported++;
      }

      const logId = makeId('trf');
      const importLog: TransferLog = {
        logId,
        workspaceId: workspace.workspaceId,
        type: 'IMPORT',
        format,
        recordCount: imported,
        performedBy: activeActorUid,
        performedByName: (userProfile.displayName || 'User').slice(0, 120),
        createdAt: isLocalOnlyMode ? nowTs : serverTimestamp(),
      };

      if (isLocalOnlyMode) {
        setMedicals((prev) => {
          const next = [...newlyAddedRecords, ...prev];
          writeWorkspaceCache(activeCacheUid, { medicals: next });
          return next;
        });
        setTransferLogs((prev) => {
          const next = [importLog, ...prev].slice(0, 20);
          writeWorkspaceCache(activeCacheUid, { transferLogs: next });
          return next;
        });
        await writeActivity(`Imported ${imported} medical records (${format})`, `${skippedDuplicates} skipped`);
        return { imported, skippedDuplicates };
      }

      currentBatch.set(doc(db, 'workspaces', workspace.workspaceId, 'transfer_logs', logId), importLog);
      opCount++;
      batches.push(currentBatch);

      const sleepMs = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
      const commitWithRetry = async (batch: ReturnType<typeof writeBatch>) => {
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            await batch.commit();
            return;
          } catch (err: any) {
            const msg = String(err?.message || '');
            const code = String(err?.code || '');
            const isTransient =
              code === 'unavailable' ||
              code === 'aborted' ||
              msg.includes('Write stream exhausted') ||
              (code === 'resource-exhausted' && !msg.includes('Free daily'));
            if (!isTransient || attempt === 2) throw err;
            await sleepMs(700 * (attempt + 1));
          }
        }
      };

      try {
        for (let i = 0; i < batches.length; i++) {
          await commitWithRetry(batches[i]);
          if (i < batches.length - 1) {
            await sleepMs(250);
          }
        }
        await writeActivity(`Imported ${imported} medical records (${format})`, `${skippedDuplicates} skipped`);
        return { imported, skippedDuplicates };
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `workspaces/${workspace.workspaceId}/medicals`);
      }
    },
    [
      userProfile,
      workspace,
      permissions.canAddMedical,
      medicals,
      isLocalOnlyMode,
      activeActorUid,
      activeCacheUid,
      writeActivity,
    ]
  );

  const recordExportLog = useCallback(
    async (format: 'JSON' | 'CSV', recordCount: number) => {
      if (!userProfile || !workspace) return;
      const logId = makeId('trf');
      const exportLog: TransferLog = {
        logId,
        workspaceId: workspace.workspaceId,
        type: 'EXPORT',
        format,
        recordCount,
        performedBy: activeActorUid,
        performedByName: userProfile.displayName,
        createdAt: isLocalOnlyMode ? Timestamp.now() : serverTimestamp(),
      };
      if (isLocalOnlyMode) {
        setTransferLogs((prev) => {
          const next = [exportLog, ...prev].slice(0, 20);
          writeWorkspaceCache(activeCacheUid, { transferLogs: next });
          return next;
        });
        await writeActivity(`Exported ${recordCount} medical records (${format})`);
        return;
      }
      try {
        await setDoc(doc(db, 'workspaces', workspace.workspaceId, 'transfer_logs', logId), exportLog);
        await writeActivity(`Exported ${recordCount} medical records (${format})`);
      } catch (err) {
        if (isFirestoreQuotaError(err)) {
          triggerFirestoreQuotaEventIfNeeded(err);
          return;
        }
        console.warn('Export audit log skipped:', err);
      }
    },
    [userProfile, workspace, isLocalOnlyMode, activeActorUid, activeCacheUid, writeActivity]
  );

  const updateWorkspaceSettings: AuthWorkspaceContextValue['updateWorkspaceSettings'] = useCallback(
    async (patch) => {
      if (!workspace || !isWorkspaceOwner) throw new Error('Only Workspace Admin can update settings.');
      const cleanPatch: Record<string, any> = {};
      if (patch.businessName !== undefined) {
        cleanPatch.businessName =
          (patch.businessName.trim() || workspace.businessName || 'Medical Directory').slice(0, 160);
      }
      if (patch.ownerName !== undefined) {
        cleanPatch.ownerName =
          (patch.ownerName.trim() || workspace.ownerName || 'Workspace Owner').slice(0, 120);
      }
      if (patch.autoBackupEnabled !== undefined) {
        cleanPatch.autoBackupEnabled = Boolean(patch.autoBackupEnabled);
      }
      if (patch.settings !== undefined) {
        const cleanSettings: Record<string, any> = {};
        for (const [k, v] of Object.entries(patch.settings)) {
          if (v !== undefined) cleanSettings[k] = v;
        }
        cleanPatch.settings = cleanSettings;
      }

      if (isLocalOnlyMode) {
        const nowTs = Timestamp.now();
        setWorkspace((prev) => {
          if (!prev) return prev;
          const nextWs: Workspace = { ...prev, ...cleanPatch, updatedAt: nowTs };
          writeWorkspaceCache(activeCacheUid, { workspace: nextWs });
          return nextWs;
        });
        if (cleanPatch.ownerName) {
          setUserProfile((prev) => {
            if (!prev) return prev;
            const nextProfile: UserProfile = { ...prev, displayName: cleanPatch.ownerName, updatedAt: nowTs };
            writeWorkspaceCache(activeCacheUid, { userProfile: nextProfile });
            return nextProfile;
          });
        }
        await writeActivity('Updated workspace settings');
        return;
      }

      try {
        await updateDoc(doc(db, 'workspaces', workspace.workspaceId), {
          ...cleanPatch,
          updatedAt: serverTimestamp(),
        });
        await writeActivity('Updated workspace settings');
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `workspaces/${workspace.workspaceId}`);
      }
    },
    [workspace, isWorkspaceOwner, isLocalOnlyMode, activeCacheUid, writeActivity]
  );

  const submitDataSharingRequest = useCallback(
    async (toOwnerEmail: string, notes: string) => {
      if (!firebaseUser || isLocalOnlyMode || !workspace || !isWorkspaceOwner) {
        throw new Error('Sign in with Cloud Sync (in the menu) to request cross-account data sharing.');
      }
      const cleanRecipient = toOwnerEmail.trim().toLowerCase().slice(0, 200);
      if (!cleanRecipient || !cleanRecipient.includes('@')) {
        throw new Error('Enter a valid recipient workspace email address.');
      }
      const cleanNotes = notes.trim().slice(0, 400);
      const requestId = makeId('shr');
      const notifId = makeId('notif_shr');
      const batch = writeBatch(db);
      batch.set(doc(db, 'data_sharing_requests', requestId), {
        requestId,
        fromWorkspaceId: workspace.workspaceId,
        fromOwnerUid: workspace.ownerUid,
        fromOwnerEmail: (workspace.ownerEmail || '').slice(0, 200),
        toOwnerEmail: cleanRecipient,
        status: 'PENDING',
        recordCount: activeMedicals.length,
        notes: cleanNotes,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'admin_notifications', notifId), {
        notifId,
        type: 'DATA_SHARE_REQUEST',
        workspaceId: workspace.workspaceId,
        workspaceOwnerUid: workspace.ownerUid,
        ownerEmail: (workspace.ownerEmail || '').slice(0, 200),
        businessName: (workspace.businessName || 'Workspace').slice(0, 160),
        message: `Data sharing request from ${workspace.ownerEmail} to ${cleanRecipient}.`.slice(0, 400),
        isRead: false,
        createdAt: serverTimestamp(),
      });
      try {
        await batch.commit();
        await writeActivity('Requested approved data sharing', cleanRecipient);
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `data_sharing_requests/${requestId}`);
      }
    },
    [firebaseUser, isLocalOnlyMode, workspace, isWorkspaceOwner, activeMedicals.length, writeActivity]
  );

  const resendVerification = useCallback(async () => {
    if (!auth.currentUser) return;
    await sendEmailVerification(auth.currentUser);
  }, []);

  const refreshVerification = useCallback(async () => {
    if (!auth.currentUser) return false;
    await auth.currentUser.reload();
    const updated = auth.currentUser;
    if (updated.emailVerified) {
      setNeedsEmailVerification(false);
      const profile = await bootstrapUserAndWorkspace(updated);
      setUserProfile(profile);
      return true;
    }
    return false;
  }, [bootstrapUserAndWorkspace]);

  const logout = useCallback(async () => {
    setSuperAdminSessionToken(null);
    if (auth.currentUser) {
      await signOut(auth);
    }
  }, []);

  const value: AuthWorkspaceContextValue = {
    firebaseUser,
    authReady,
    isLocalGuestMode,
    authModalOpen,
    openAuthModal,
    closeAuthModal,
    needsEmailVerification,
    userProfile,
    workspace,
    staffSelf,
    platformSettings,
    isSuperAdmin,
    isWorkspaceOwner,
    isWorkspaceLocked,
    trialDaysRemaining,
    trialWarning,
    permissions,
    mapsApiKey,
    superAdminSessionToken,
    setSuperAdminSessionToken,
    medicals,
    activeMedicals,
    deletedMedicals,
    visits,
    staffMembers,
    staffInvites,
    backups,
    recoveryHistory,
    transferLogs,
    activityLogs,
    backupAlert,
    dismissBackupAlert: () => setBackupAlert(null),
    setPendingSetup,
    resendVerification,
    refreshVerification,
    logout,
    addMedical,
    updateMedical,
    toggleFavorite,
    toggleArchive,
    softDeleteMedical,
    restoreMedical,
    permanentlyDeleteMedical,
    logVisit,
    updateVisitFollowUp,
    createStaffAccount,
    updateStaffMember,
    removeStaffMember,
    revokeStaffInvite,
    createBackup,
    restoreFromBackup,
    importMedicalsBatch,
    recordExportLog,
    updateWorkspaceSettings,
    submitDataSharingRequest,
  };

  return <AuthWorkspaceContext.Provider value={value}>{children}</AuthWorkspaceContext.Provider>;
};

export function useAuthWorkspace() {
  const ctx = useContext(AuthWorkspaceContext);
  if (!ctx) throw new Error('useAuthWorkspace must be used inside AuthWorkspaceProvider');
  return ctx;
}
