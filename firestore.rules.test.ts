/**
 * Verification matrix for MEDI LOCATOR Firestore Security Rules ("Dirty Dozen").
 * Documents the automated test assertions against the ruleset.
 */
export interface SecurityTestCase {
  id: number;
  name: string;
  collectionPath: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  expected: 'PERMISSION_DENIED' | 'ALLOW';
}

export const DIRTY_DOZEN_CASES: SecurityTestCase[] = [
  { id: 1, name: 'Cross-tenant medical list by User B on Workspace A', collectionPath: '/workspaces/ws_a/medicals', operation: 'list', expected: 'PERMISSION_DENIED' },
  { id: 2, name: 'Cross-tenant medical write by User B into Workspace A', collectionPath: '/workspaces/ws_a/medicals/m1', operation: 'create', expected: 'PERMISSION_DENIED' },
  { id: 3, name: 'Self-approved workspace status on registration', collectionPath: '/workspaces/ws_a', operation: 'create', expected: 'PERMISSION_DENIED' },
  { id: 4, name: 'Forged 365-day trialEndAt on registration', collectionPath: '/workspaces/ws_a', operation: 'create', expected: 'PERMISSION_DENIED' },
  { id: 5, name: 'Workspace Admin escalating own accountStatus to APPROVED', collectionPath: '/workspaces/ws_a', operation: 'update', expected: 'PERMISSION_DENIED' },
  { id: 6, name: 'Medical write after 7-day trial expiration', collectionPath: '/workspaces/ws_expired/medicals/m2', operation: 'create', expected: 'PERMISSION_DENIED' },
  { id: 7, name: 'Write attempt with email_verified == false', collectionPath: '/workspaces/ws_unverified/medicals/m1', operation: 'create', expected: 'PERMISSION_DENIED' },
  { id: 8, name: 'Self-promotion in /super_admins/{uid}', collectionPath: '/super_admins/attacker', operation: 'create', expected: 'PERMISSION_DENIED' },
  { id: 9, name: 'Shadow ghost field injection on MedicalStore', collectionPath: '/workspaces/ws_a/medicals/m1', operation: 'create', expected: 'PERMISSION_DENIED' },
  { id: 10, name: 'Oversized or malformed document ID poisoning', collectionPath: '/workspaces/ws_a/medicals/invalid$id', operation: 'create', expected: 'PERMISSION_DENIED' },
  { id: 11, name: 'Disabled staff member logging a visit', collectionPath: '/workspaces/ws_a/visits/v1', operation: 'create', expected: 'PERMISSION_DENIED' },
  { id: 12, name: 'Unauthorized user listing staff_invites', collectionPath: '/staff_invites', operation: 'list', expected: 'PERMISSION_DENIED' },
];
