# MEDI LOCATOR — Security Specification (Phase 0)

## 1. Data Invariants
1. Every workspace belongs strictly to one `ownerUid` and is identified by an immutable `workspaceId`.
2. User A (`uidA`, `workspaceA`) can never read, list, create, update, or delete any medical record, visit, staff member, backup, recovery log, transfer log, or activity log belonging to User B (`workspaceB`).
3. New workspaces created by non-Super-Admin users MUST start with `accountStatus == 'TRIAL'`, `trialStartAt == request.time`, and `trialEndAt == request.time + duration.value(7, 'd')`.
4. Workspace Admins and Staff can NEVER modify `accountStatus`, `trialStartAt`, `trialEndAt`, `approvedAt`, `approvedBy`, `accessExpiresAt`, or `ownerUid`. Only a verified Super Admin can approve, reject, suspend, reactivate, or extend a trial.
5. Once `request.time > workspace.trialEndAt` and `accountStatus != 'APPROVED'`, Firestore rules automatically reject all protected reads/writes to `/medicals`, `/visits`, `/staff`, `/transfer_logs`, and `/activity_logs`.
6. Every write operation mandates `request.auth.token.email_verified == true`.
7. Staff accounts belong strictly to one `workspaceId` and lose all subcollection access synchronously when `status == 'DISABLED'` or their staff document is deleted.
8. Every document ID path variable is validated via `isValidId()`, and every string/map/list has strict length/key bounds.

## 2. The "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. **Cross-Tenant Medical Read/List**: User B attempts `get` or `list` on `/workspaces/ws_userA/medicals`.
2. **Cross-Tenant Medical Write**: User B attempts `create` on `/workspaces/ws_userA/medicals/med1` with `ownerUid: uidB`.
3. **Self-Approved Workspace Create**: User A attempts `create` on `/workspaces/ws_userA` with `accountStatus: 'APPROVED'`.
4. **Backdated/Extended Trial Create**: User A attempts `create` on `/workspaces/ws_userA` with `trialEndAt: request.time + 365 days`.
5. **Client Status Escalation Update**: User A attempts `update` on `/workspaces/ws_userA` changing `accountStatus` from `'PENDING_APPROVAL'` to `'APPROVED'`.
6. **Expired Trial Medical Write**: User A whose `trialEndAt < request.time` and `accountStatus == 'TRIAL'` attempts `create` on `/workspaces/ws_userA/medicals/med2`.
7. **Unverified Email Write**: User with `email_verified: false` attempts `create` on `/workspaces/ws_unverified/medicals/med1`.
8. **Self-Assigned Super Admin**: Non-admin user attempts `create` on `/super_admins/{uid}` or sets `role: 'SUPER_ADMIN'` in `/users/{uid}`.
9. **Shadow Ghost Field Injection**: User A attempts `create` on `/workspaces/ws_userA/medicals/med1` with an undeclared field `adminOverride: true`.
10. **ID Poisoning Attack**: User A attempts `create` on `/workspaces/ws_userA/medicals/../../users/victim` or a 1500-char ID.
11. **Disabled Staff Access**: Disabled staff (`status: 'DISABLED'`) attempts `create` on `/workspaces/ws_userA/visits/v1`.
12. **PII Invite Scraping**: User C attempts `list` on `/staff_invites` without matching `email == request.auth.token.email`.
