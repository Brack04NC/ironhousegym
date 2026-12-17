import { sql } from 'drizzle-orm';
import { sqliteTable, text, integer, real, blob, index, uniqueIndex, primaryKey, check } from 'drizzle-orm/sqlite-core';
import type { AnySQLiteColumn } from 'drizzle-orm/sqlite-core';
export const gym = sqliteTable('gym', { id:text('id').primaryKey(), ownerAuthId:text('owner_auth_id').notNull(), machineCatalogVersion:integer('machine_catalog_version').notNull().default(0), createdAt:text('created_at').notNull() });
export const members = sqliteTable('members', {
 id:text('id').primaryKey(), authId:text('auth_id'), googleSubject:text('google_subject'), name:text('name').notNull(), email:text('email').notNull(), recoveryEmail:text('recovery_email'), role:text('role').notNull().default('user'), status:text('status').notNull().default('active'), subscriptionType:text('subscription_type'), createdAt:text('created_at').notNull(),
 badgeCode:text('badge_code'),
 badgeActive:integer('badge_active').notNull().default(1),
 subscriptionExpiresOn:text('subscription_expires_on'),
 medicalCertificateExpiresOn:text('medical_certificate_expires_on'),
 appAccessBlocked:integer('app_access_blocked').notNull().default(0),
},t=>[
 uniqueIndex('idx_members_auth').on(t.authId),uniqueIndex('idx_members_google').on(t.googleSubject),
 uniqueIndex('idx_members_email').on(t.email),index('idx_members_listing').on(t.createdAt,t.id),
 uniqueIndex('idx_members_badge_code').on(sql`${t.badgeCode} COLLATE NOCASE`),
 index('idx_members_subscription_expiry').on(t.subscriptionExpiresOn),
 index('idx_members_certificate_expiry').on(t.medicalCertificateExpiresOn),
]);
export const memberAccessAudit = sqliteTable('member_access_audit', {
 id:text('id').primaryKey().notNull(),actorMemberId:text('actor_member_id').notNull(),subjectMemberId:text('subject_member_id').notNull(),
 previousRole:text('previous_role'),newRole:text('new_role').notNull(),previousStatus:text('previous_status'),newStatus:text('new_status').notNull(),
 previousAppAccessBlocked:integer('previous_app_access_blocked'),newAppAccessBlocked:integer('new_app_access_blocked').notNull().default(0),
 createdAt:text('created_at').notNull(),
},t=>[index('idx_member_access_audit_subject').on(t.subjectMemberId,t.createdAt)]);
export const membershipExpiryEmailAttempts = sqliteTable('membership_expiry_email_attempts', {
 memberId:text('member_id').notNull().references(()=>members.id,{onDelete:'cascade'}),
 expiresOn:text('expires_on').notNull(),
 reminderDays:integer('reminder_days').notNull(),
 attemptedAt:integer('attempted_at').notNull(),
 outcome:text('outcome').notNull().default('claimed'),
},t=>[primaryKey({columns:[t.memberId,t.expiresOn,t.reminderDays]})]);
export const memberProfilePhotos = sqliteTable('member_profile_photos', {
 memberId:text('member_id').primaryKey().notNull().references(()=>members.id,{onDelete:'cascade'}),
 jpeg:blob('jpeg',{mode:'buffer'}).notNull(),
});
export const pushSubscriptions = sqliteTable('push_subscriptions', {
 endpoint:text('endpoint').primaryKey().notNull(), memberId:text('member_id').notNull().references(()=>members.id,{onDelete:'cascade'}),
 sessionHash:text('session_hash').notNull(), auth:text('auth').notNull(), key:text('p256dh').notNull(),
 morning:integer('morning').notNull(), evening:integer('evening').notNull(), inviteRequests:integer('invite_requests').notNull().default(0),
 morningDate:text('morning_date'), eveningDate:text('evening_date'),
 lastAttempt:integer('last_attempt').notNull().default(0), lastTest:integer('last_test').notNull().default(0),
},t=>[index('idx_push_member').on(t.memberId),index('idx_push_session').on(t.sessionHash)]);
export const googleAuthChallenges = sqliteTable('google_auth_challenges', {
 nonceHash:text('nonce_hash').primaryKey(),expiresAt:integer('expires_at').notNull(),
},t=>[index('idx_google_challenge_expiry').on(t.expiresAt)]);
export const googleSessions = sqliteTable('google_sessions', {
 tokenHash:text('token_hash').primaryKey(),memberId:text('member_id').notNull().references(()=>members.id,{onDelete:'cascade'}),expiresAt:integer('expires_at').notNull(),createdAt:text('created_at').notNull(),provider:text('provider').notNull().default('google'),
},t=>[index('idx_google_session_member').on(t.memberId),index('idx_google_session_expiry').on(t.expiresAt)]);
export const memberCredentials=sqliteTable('member_credentials',{
 memberId:text('member_id').primaryKey().notNull().references(()=>members.id,{onDelete:'cascade'}),username:text('username'),passwordHash:text('password_hash').notNull(),updatedAt:text('updated_at').notNull(),
},t=>[uniqueIndex('idx_credentials_username').on(t.username)]);
export const passwordSetupTokens=sqliteTable('password_setup_tokens',{
 tokenHash:text('token_hash').primaryKey().notNull(),memberId:text('member_id').notNull().references(()=>members.id,{onDelete:'cascade'}),expiresAt:integer('expires_at').notNull(),createdAt:text('created_at').notNull(),purpose:text('purpose').notNull().default('invite'),
},t=>[index('idx_password_setup_member').on(t.memberId),index('idx_password_setup_expiry').on(t.expiresAt)]);
export const authRateLimits=sqliteTable('auth_rate_limits',{
 bucket:text('bucket').primaryKey().notNull(),attempts:integer('attempts').notNull(),expiresAt:integer('expires_at').notNull(),
},t=>[index('idx_auth_rate_expiry').on(t.expiresAt)]);
export const memberInvitations=sqliteTable('member_invitations',{
 id:text('id').primaryKey().notNull(),memberId:text('member_id').notNull().references(()=>members.id,{onDelete:'cascade'}),createdBy:text('created_by').notNull().references(()=>members.id),tokenHash:text('token_hash').notNull(),email:text('email').notNull(),purpose:text('purpose').notNull(),delivery:text('delivery').notNull().default('link'),messageId:text('message_id'),createdAt:text('created_at').notNull(),expiresAt:integer('expires_at').notNull(),acceptedAt:text('accepted_at'),revokedAt:text('revoked_at'),
},t=>[uniqueIndex('idx_invitation_token').on(t.tokenHash),index('idx_invitation_member_created').on(t.memberId,t.createdAt)]);
export const exercises = sqliteTable('exercises', {
 id:text('id').primaryKey(), ownerId:text('owner_id').references(()=>members.id), name:text('name').notNull(), muscle:text('muscle').notNull(), description:text('description').notNull().default(''),equipment:text('equipment').notNull().default('free'),archived:integer('archived').notNull().default(0),identityKey:text('identity_key'),
},t=>[uniqueIndex('idx_exercises_identity').on(t.identityKey),index('idx_exercises_owner').on(t.ownerId)]);
export const workouts = sqliteTable('workouts', {
 id:text('id').primaryKey(), memberId:text('member_id').notNull().references(()=>members.id), creatorId:text('creator_id').notNull().references(()=>members.id), title:text('title').notNull(), description:text('description').notNull().default(''), official:integer('official').notNull().default(0), archived:integer('archived').notNull().default(0), version:integer('version').notNull().default(1), mutationId:text('mutation_id').notNull().default(''), createdAt:text('created_at').notNull(), updatedAt:text('updated_at').notNull(),
 variantOfWorkoutId:text('variant_of_workout_id').references(():AnySQLiteColumn=>workouts.id),
 variantNumber:integer('variant_number'),
},t=>[index('idx_workouts_member').on(t.memberId,t.archived),uniqueIndex('idx_workouts_variant').on(t.variantOfWorkoutId,t.variantNumber),index('idx_workouts_official_listing').on(t.archived,t.updatedAt,t.id).where(sql`${t.official}=1`)]);
export const workoutSchedule = sqliteTable('workout_schedule', {
 workoutId:text('workout_id').primaryKey().notNull().references(()=>workouts.id,{onDelete:'cascade'}),
 weekdayMask:integer('weekday_mask').notNull(),
 revision:integer('revision').notNull(),
 mutationId:text('mutation_id').notNull(),
},t=>[
 check('workout_schedule_valid_weekdays',sql`${t.weekdayMask} BETWEEN 0 AND 127`),
 check('workout_schedule_positive_revision',sql`${t.revision} > 0`),
]);
export const workoutItems = sqliteTable('workout_items', {
 id:text('id').primaryKey(), workoutId:text('workout_id').notNull().references(()=>workouts.id), exerciseId:text('exercise_id').notNull().references(()=>exercises.id),machineId:text('machine_id').references(()=>machines.id,{onDelete:'set null'}),machineName:text('machine_name').notNull().default(''), position:integer('position').notNull(), sets:integer('sets').notNull(), reps:text('reps').notNull(), targetWeight:real('target_weight'), notes:text('notes').notNull().default(''), description:text('description').notNull().default(''),
},t=>[index('idx_items_workout').on(t.workoutId,t.position),index('idx_items_exercise').on(t.exerciseId)]);
export const annotations = sqliteTable('annotations', {
 memberId:text('member_id').notNull().references(()=>members.id), itemId:text('item_id').notNull().references(()=>workoutItems.id,{onDelete:'cascade'}), weight:real('weight'), note:text('note').notNull().default(''), updatedAt:text('updated_at').notNull(),
 revision:text('revision'), sourceEntryId:text('source_entry_id'), weightUpdatedAt:text('weight_updated_at'),
},t=>[primaryKey({columns:[t.memberId,t.itemId]})]);
export const entries = sqliteTable('entries', {
 id:text('id').primaryKey(), memberId:text('member_id').notNull().references(()=>members.id), kind:text('kind').notNull().default('weight'),duration:real('duration'),distance:real('distance'),speed:real('speed'), exerciseId:text('exercise_id').notNull().references(()=>exercises.id), workoutId:text('workout_id').references(()=>workouts.id), workoutItemId:text('workout_item_id'), seriesNumber:integer('series_number'), weight:real('weight').notNull(), reps:integer('reps').notNull(), sets:integer('sets').notNull(), note:text('note').notNull().default(''), performedAt:text('performed_at').notNull(), createdAt:text('created_at').notNull(),
},t=>[
 index('idx_entries_member_date').on(t.memberId,t.performedAt,t.createdAt,t.id),
 index('idx_entries_member_exercise_history').on(t.memberId,t.exerciseId,t.performedAt,t.createdAt,t.id),
 index('idx_entries_member_workout_history').on(t.memberId,t.workoutId,t.kind,t.performedAt,t.createdAt,t.id),
]);
export const machines = sqliteTable('machines', {
 id:text('id').primaryKey(),exerciseId:text('exercise_id').references(()=>exercises.id),name:text('name').notNull(),muscle:text('muscle').notNull(),description:text('description').notNull().default(''),status:text('status').notNull().default('available'),settingsJson:text('settings_json').notNull().default('[]'),
},t=>[index('idx_machines_exercise').on(t.exerciseId)]);
export const machineSettings = sqliteTable('machine_settings', {
 memberId:text('member_id').notNull().references(()=>members.id),machineId:text('machine_id').notNull().references(()=>machines.id,{onDelete:'cascade'}),fieldsJson:text('fields_json').notNull().default('[]'),version:integer('version').notNull().default(1),updatedAt:text('updated_at').notNull(),
},t=>[primaryKey({columns:[t.memberId,t.machineId]})]);

export const gymOperations = sqliteTable('gym_operations', {
 memberId: text('member_id').notNull().references(() => members.id, { onDelete: 'cascade' }),
 operationId: text('operation_id').notNull(),
 payloadHash: text('payload_hash').notNull(),
 resultJson: text('result_json').notNull(),
 httpStatus: integer('http_status').notNull(),
}, t => [primaryKey({ columns: [t.memberId, t.operationId] })]);

export const workoutShares = sqliteTable('workout_shares', {
 id:text('id').primaryKey().notNull(), tokenHash:text('token_hash').notNull(),
 workoutId:text('workout_id').notNull().references(()=>workouts.id,{onDelete:'cascade'}),
 ownerId:text('owner_id').notNull().references(()=>members.id,{onDelete:'cascade'}),
 title:text('title').notNull(), authorName:text('author_name').notNull(), snapshotJson:text('snapshot_json').notNull(),
 includeWeights:integer('include_weights').notNull().default(0),
 createdAt:text('created_at').notNull(), revokedAt:text('revoked_at'),
},t=>[
 uniqueIndex('idx_workout_shares_token').on(t.tokenHash),
 uniqueIndex('idx_workout_shares_active').on(t.workoutId).where(sql`${t.revokedAt} IS NULL`),
]);

export const workoutShareImports = sqliteTable('workout_share_imports', {
 shareId:text('share_id').notNull().references(()=>workoutShares.id,{onDelete:'cascade'}),
 memberId:text('member_id').notNull().references(()=>members.id,{onDelete:'cascade'}),
 workoutId:text('workout_id').notNull().references(()=>workouts.id,{onDelete:'cascade'}),
 createdAt:text('created_at').notNull(),
},t=>[primaryKey({columns:[t.shareId,t.memberId]}), index('idx_workout_share_imports_workout').on(t.workoutId)]);

export const workoutInviteRequests = sqliteTable('workout_invite_requests', {
 id:text('id').primaryKey().notNull(), shareId:text('share_id').references(()=>workoutShares.id,{onDelete:'set null'}),
 name:text('name').notNull(), email:text('email').notNull(), sharedTitle:text('shared_title').notNull(), sharedBy:text('shared_by').notNull(),
 status:text('status').notNull().default('pending'), createdAt:text('created_at').notNull(),
 handledAt:text('handled_at'), handledBy:text('handled_by').references(()=>members.id,{onDelete:'set null'}),
},t=>[
 uniqueIndex('idx_workout_invite_requests_pending_email').on(t.email).where(sql`${t.status} = 'pending'`),
 index('idx_workout_invite_requests_pending_order').on(t.status,t.createdAt,t.id),
]);
