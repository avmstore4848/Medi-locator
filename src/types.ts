export type AccountStatus =
  | 'TRIAL'
  | 'PENDING_APPROVAL'
  | 'APPROVED'
  | 'REJECTED'
  | 'SUSPENDED';

export type UserRole = 'SUPER_ADMIN' | 'WORKSPACE_ADMIN' | 'STAFF';

export type MedicalSource = 'MANUAL' | 'MAPS_LINK' | 'NEARBY_SEARCH' | 'IMPORT';

export type BusinessCategory =
  | 'RETAIL_MEDICAL'
  | 'PHARMA_WHOLESALE'
  | 'COSMETIC_WHOLESALE'
  | 'AYURVEDIC_WHOLESALE';

export type AppView =
  | 'dashboard'
  | 'my-map'
  | 'district-map'
  | 'live-map'
  | 'nearby'
  | 'directory'
  | 'district-directory'
  | 'wholesale-agencies'
  | 'favorites'
  | 'visits'
  | 'staff'
  | 'reports'
  | 'backup-restore'
  | 'recycle-bin'
  | 'settings'
  | 'sop'
  | 'super-admin';

export interface StaffPermissions {
  canAddMedical: boolean;
  canEditMedical: boolean;
  canDeleteMedical: boolean;
  canLogVisits: boolean;
  canViewReports: boolean;
  canExportData: boolean;
}

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  phone?: string;
  role: UserRole;
  workspaceId: string;
  staffId?: string;
  createdAt: any;
  updatedAt: any;
}

export interface WorkspaceSettings {
  defaultState?: string;
  defaultRadiusKm?: number;
  backupFrequencyHours?: number;
  requireFollowUpAlert?: boolean;
  autoSyncEnabled?: boolean;
  autoSyncMode?: 'NOTIFY' | 'AUTO_ADD';
  autoSyncAreas?: string[];
  lastGoogleSyncAt?: string;
}

export interface Workspace {
  workspaceId: string;
  ownerUid: string;
  ownerEmail: string;
  ownerName: string;
  businessName: string;
  accountStatus: AccountStatus;
  trialStartAt: any;
  trialEndAt: any;
  approvedAt?: any | null;
  approvedBy?: string | null;
  accessExpiresAt?: any | null;
  rejectionReason?: string;
  lastAutoBackupAt?: any | null;
  lastBackupStatus: 'IDLE' | 'COMPLETED' | 'FAILED';
  autoBackupEnabled: boolean;
  totalMedicals?: number;
  totalVisits?: number;
  settings?: WorkspaceSettings;
  createdAt: any;
  updatedAt: any;
}

export interface MedicalStore {
  medicalId: string;
  workspaceId: string;
  ownerUid: string;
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
  isFavorite: boolean;
  isArchived: boolean;
  isDeleted: boolean;
  deletedAt?: any | null;
  deletedBy?: string | null;
  deletedByName?: string | null;
  addedBy: string;
  addedByName: string;
  lastVisitAt?: any | null;
  visitCount: number;
  source: MedicalSource;
  businessCategory?: BusinessCategory;
  createdAt: any;
  updatedAt: any;
}

export interface VisitLog {
  visitId: string;
  workspaceId: string;
  medicalId: string;
  medicalName: string;
  staffUid: string;
  staffName: string;
  visitAt: any;
  notes: string;
  nextFollowUpAt?: any | null;
  followUpStatus: 'NONE' | 'PENDING' | 'COMPLETED';
  createdAt: any;
  updatedAt: any;
}

export interface StaffMember {
  staffUid: string;
  workspaceId: string;
  name: string;
  email: string;
  phone?: string;
  role: 'STAFF';
  status: 'ACTIVE' | 'DISABLED';
  permissions: StaffPermissions;
  inviteId?: string;
  createdBy: string;
  createdAt: any;
  updatedAt: any;
}

export interface StaffInvite {
  inviteId: string;
  workspaceId: string;
  workspaceOwnerUid: string;
  businessName: string;
  email: string;
  name: string;
  phone?: string;
  permissions: StaffPermissions;
  status: 'PENDING' | 'CLAIMED' | 'REVOKED';
  claimedByUid?: string;
  createdAt: any;
  updatedAt: any;
}

export interface BackupPayloadSnapshot {
  medicals: any[];
  visits: any[];
  staff: any[];
  settings?: WorkspaceSettings;
  exportedAt: string;
}

export interface WorkspaceBackup {
  backupId: string;
  workspaceId: string;
  backupType: 'AUTO_24H' | 'MANUAL' | 'PRE_RESTORE_SAFETY';
  status: 'COMPLETED' | 'FAILED';
  checksum: string;
  recordCounts: {
    medicals: number;
    visits: number;
    staff: number;
  };
  payload?: BackupPayloadSnapshot;
  errorMessage?: string;
  createdBy: string;
  createdByName: string;
  createdAt: any;
}

export interface RecoveryHistory {
  recoveryId: string;
  workspaceId: string;
  sourceBackupId: string;
  safetyBackupId: string;
  restoredBy: string;
  restoredByName: string;
  restoredMedicalsCount: number;
  restoredVisitsCount: number;
  restoredAt: any;
}

export interface TransferLog {
  logId: string;
  workspaceId: string;
  type: 'IMPORT' | 'EXPORT';
  format: 'JSON' | 'CSV';
  recordCount: number;
  performedBy: string;
  performedByName: string;
  createdAt: any;
}

export interface ActivityLog {
  logId: string;
  workspaceId: string;
  actorUid: string;
  actorName: string;
  actorRole: UserRole;
  action: string;
  targetName?: string;
  createdAt: any;
}

export interface AdminNotification {
  notifId: string;
  type: 'NEW_REGISTRATION' | 'TRIAL_EXPIRED' | 'DATA_SHARE_REQUEST' | 'BACKUP_ALERT';
  workspaceId: string;
  workspaceOwnerUid: string;
  ownerEmail: string;
  businessName: string;
  message: string;
  isRead: boolean;
  createdAt: any;
}

export interface PlatformSettings {
  settingId: string;
  trialDurationDays: number;
  defaultBackupIntervalHours: number;
  appVersion: string;
  maintenanceMode: boolean;
  mapsDefaultRegion: string;
  announcementBanner?: string;
  updatedBy?: string;
  updatedAt: any;
}

export interface DataSharingRequest {
  requestId: string;
  fromWorkspaceId: string;
  fromOwnerUid: string;
  fromOwnerEmail: string;
  toOwnerEmail: string;
  toWorkspaceId?: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'COMPLETED';
  recordCount: number;
  notes?: string;
  createdAt: any;
  updatedAt: any;
}

export interface DiscoveredPharmacy {
  placeId: string;
  name: string;
  address: string;
  phone?: string;
  lat: number;
  lng: number;
  rating?: number;
  userRatingCount?: number;
  mapsUri?: string;
  distanceKm?: number;
  city?: string;
  district?: string;
  state?: string;
  pincode?: string;
  businessCategory?: BusinessCategory;
}
