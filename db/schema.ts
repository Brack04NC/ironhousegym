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
 staffRole:text('staff_role',{enum:['trainer','reception']}),
},t=>[
 check('member_staff_role',sql`${t.staffRole} IS NULL OR ${t.staffRole} IN ('trainer','reception')`),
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
 previousStaffRole:text('previous_staff_role'),newStaffRole:text('new_staff_role'),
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
export const membershipPeriods = sqliteTable('membership_periods', {
 id:text('id').primaryKey().notNull(),memberId:text('member_id').notNull().references(()=>members.id,{onDelete:'cascade'}),
 subscriptionType:text('subscription_type'),startsOn:text('starts_on'),endsOn:text('ends_on'),priceCents:integer('price_cents'),
 note:text('note').notNull().default(''),actorId:text('actor_id'),recordedAt:text('recorded_at').notNull(),
 correctsId:text('corrects_id').references(():AnySQLiteColumn=>membershipPeriods.id),
},t=>[
 uniqueIndex('membership_periods_corrects_id_unique').on(t.correctsId),
 index('idx_membership_periods_member').on(t.memberId,sql`${t.recordedAt} DESC`,sql`${t.id} DESC`),
 check('membership_periods_price',sql`${t.priceCents} IS NULL OR ${t.priceCents} BETWEEN 0 AND 100000000`),
 check('membership_periods_dates',sql`${t.startsOn} IS NULL OR ${t.endsOn} IS NULL OR ${t.startsOn} <= ${t.endsOn}`),
]);
export const gymAnnouncements = sqliteTable('gym_announcements', {
 id:text('id').primaryKey().notNull(),title:text('title').notNull(),body:text('body').notNull(),
 category:text('category',{enum:['info','news','maintenance','urgent','closure']}).notNull(),
 startsOn:text('starts_on').notNull(),endsOn:text('ends_on'),createdBy:text('created_by').notNull(),
 createdAt:text('created_at').notNull(),archivedAt:text('archived_at'),notifyAt:text('notify_at'),
},t=>[
 index('idx_announcements_publication').on(t.archivedAt,sql`${t.startsOn} DESC`,sql`${t.createdAt} DESC`),
 check('gym_announcements_category',sql`${t.category} IN ('info','news','maintenance','urgent','closure')`),
 check('gym_announcements_dates',sql`${t.endsOn} IS NULL OR ${t.startsOn} <= ${t.endsOn}`),
]);
export const gymAnnouncementReads = sqliteTable('gym_announcement_reads', {
 announcementId:text('announcement_id').notNull().references(()=>gymAnnouncements.id,{onDelete:'cascade'}),
 memberId:text('member_id').notNull().references(()=>members.id,{onDelete:'cascade'}),
 readAt:text('read_at').notNull(),
},t=>[primaryKey({columns:[t.announcementId,t.memberId]})]);
export const pushSubscriptions = sqliteTable('push_subscriptions', {
 endpoint:text('endpoint').primaryKey().notNull(), memberId:text('member_id').notNull().references(()=>members.id,{onDelete:'cascade'}),
 sessionHash:text('session_hash').notNull(), auth:text('auth').notNull(), key:text('p256dh').notNull(),
 morning:integer('morning').notNull(), evening:integer('evening').notNull(), inviteRequests:integer('invite_requests').notNull().default(0), workoutReminders:integer('workout_reminders').notNull().default(0),
 gymAnnouncements:integer('gym_announcements').notNull().default(0),
 morningDate:text('morning_date'), eveningDate:text('evening_date'),
 lastAttempt:integer('last_attempt').notNull().default(0), lastTest:integer('last_test').notNull().default(0),
},t=>[index('idx_push_member').on(t.memberId),index('idx_push_session').on(t.sessionHash)]);
export const gymAnnouncementPush=sqliteTable('gym_announcement_push',{
 announcementId:text('announcement_id').notNull().references(()=>gymAnnouncements.id,{onDelete:'cascade'}),
 endpoint:text('endpoint').notNull().references(()=>pushSubscriptions.endpoint,{onDelete:'cascade'}),sessionHash:text('session_hash').notNull(),
 lastAttempt:integer('last_attempt').notNull(),attempts:integer('attempts').notNull().default(1),delivered:integer('delivered').notNull().default(0),
},t=>[primaryKey({columns:[t.announcementId,t.endpoint]})]);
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
 expiresOn:text('expires_on'),
},t=>[
 index('idx_workouts_member').on(t.memberId,t.archived),
 uniqueIndex('idx_workouts_variant').on(t.variantOfWorkoutId,t.variantNumber),
 index('idx_workouts_official_listing').on(t.archived,t.updatedAt,t.id).where(sql`${t.official}=1`),
 index('idx_workouts_expiry').on(t.expiresOn).where(sql`${t.official}=1 AND ${t.archived}=0 AND ${t.expiresOn} IS NOT NULL`),
]);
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
 advancedJson:text('advanced_json'),
 id:text('id').primaryKey(), workoutId:text('workout_id').notNull().references(()=>workouts.id), exerciseId:text('exercise_id').notNull().references(()=>exercises.id),machineId:text('machine_id').references(()=>machines.id,{onDelete:'set null'}),machineName:text('machine_name').notNull().default(''), position:integer('position').notNull(), sets:integer('sets').notNull(), reps:text('reps').notNull(), targetWeight:real('target_weight'), notes:text('notes').notNull().default(''), description:text('description').notNull().default(''),
},t=>[
 index('idx_items_workout').on(t.workoutId,t.position),
 index('idx_items_exercise').on(t.exerciseId),
 check('workout_items_valid_advanced_json',sql`${t.advancedJson} IS NULL OR json_valid(${t.advancedJson})`),
]);
export const annotations = sqliteTable('annotations', {
 memberId:text('member_id').notNull().references(()=>members.id), itemId:text('item_id').notNull().references(()=>workoutItems.id,{onDelete:'cascade'}), weight:real('weight'), note:text('note').notNull().default(''), updatedAt:text('updated_at').notNull(),
 revision:text('revision'), sourceEntryId:text('source_entry_id'), weightUpdatedAt:text('weight_updated_at'),
},t=>[primaryKey({columns:[t.memberId,t.itemId]})]);
export const trainingGoals = sqliteTable('training_goals', {
 id:text('id').primaryKey().notNull(), memberId:text('member_id').notNull().references(()=>members.id,{onDelete:'cascade'}),
 kind:text('kind').notNull(), exerciseId:text('exercise_id').references(()=>exercises.id),
 target:real('target').notNull(), baseline:real('baseline').notNull(),
 startedOn:text('started_on').notNull(), deadline:text('deadline'), archivedOn:text('archived_on'),
 revision:integer('revision').notNull(), lastOperation:text('last_operation').notNull(), updatedAt:text('updated_at').notNull(),
},t=>[
 index('idx_training_goals_member').on(t.memberId,t.updatedAt),
 check('training_goals_kind',sql`${t.kind} IN ('weekly_sessions','monthly_sessions','weight','reps','monthly_volume','monthly_distance','monthly_hours')`),
 check('training_goals_target',sql`${t.target} > 0`),
 check('training_goals_baseline',sql`${t.baseline} >= 0`),
 check('training_goals_revision',sql`${t.revision} > 0`),
 check('training_goals_exercise',sql`(${t.kind} IN ('weight','reps')) = (${t.exerciseId} IS NOT NULL)`),
]);
export const trainingProgressionPreferences = sqliteTable('training_progression_preferences', {
 memberId:text('member_id').notNull().references(()=>members.id,{onDelete:'cascade'}),
 exerciseId:text('exercise_id').notNull().references(()=>exercises.id,{onDelete:'cascade'}),
 incrementKg:real('increment_kg').notNull(), referenceKg:real('reference_kg'),
 revision:integer('revision').notNull(), lastOperation:text('last_operation').notNull(),
},t=>[
 primaryKey({columns:[t.memberId,t.exerciseId]}),
 check('training_progression_increment',sql`${t.incrementKg} BETWEEN 0.25 AND 20`),
 check('training_progression_reference',sql`${t.referenceKg} BETWEEN 0 AND 2000`),
 check('training_progression_revision',sql`${t.revision} > 0`),
]);
export const workoutSessions = sqliteTable('workout_sessions', {
 id:text('id').primaryKey().notNull(), memberId:text('member_id').notNull().references(()=>members.id,{onDelete:'cascade'}),
 workoutId:text('workout_id').notNull().references(()=>workouts.id), workoutVersion:integer('workout_version').notNull(),
 title:text('title').notNull(), startedAt:text('started_at').notNull(), finishedAt:text('finished_at'),
 status:text('status').notNull().default('in_progress'), occurrenceDate:text('occurrence_date'),
 planJson:text('plan_json').notNull(), plannedSteps:integer('planned_steps').notNull(), mutationId:text('mutation_id').notNull(),
},t=>[
 index('idx_workout_sessions_history').on(t.memberId,t.startedAt,t.id),
 index('idx_workout_sessions_workout').on(t.memberId,t.workoutId,t.startedAt,t.id),
 index('idx_workout_sessions_occurrence').on(t.memberId,t.workoutId,t.occurrenceDate),
 check('workout_session_status',sql`${t.status} IN ('in_progress','completed','partial','interrupted')`),
 check('workout_session_finished',sql`(${t.finishedAt} IS NULL) = (${t.status} = 'in_progress')`),
 check('workout_session_planned_steps',sql`${t.plannedSteps} >= 0`),
]);
export const entries = sqliteTable('entries', {
 id:text('id').primaryKey(), memberId:text('member_id').notNull().references(()=>members.id), kind:text('kind').notNull().default('weight'),duration:real('duration'),distance:real('distance'),speed:real('speed'), exerciseId:text('exercise_id').notNull().references(()=>exercises.id), workoutId:text('workout_id').references(()=>workouts.id), workoutItemId:text('workout_item_id'), seriesNumber:integer('series_number'), weight:real('weight').notNull(), reps:integer('reps').notNull(), sets:integer('sets').notNull(), note:text('note').notNull().default(''), performedAt:text('performed_at').notNull(), createdAt:text('created_at').notNull(),
 sessionId:text('session_id').references(()=>workoutSessions.id,{onDelete:'set null'}),
 seriesStep:integer('series_step'), rpe:real('rpe'), rir:integer('rir'),
},t=>[
 index('idx_entries_member_date').on(t.memberId,t.performedAt,t.createdAt,t.id),
 index('idx_entries_member_exercise_history').on(t.memberId,t.exerciseId,t.performedAt,t.createdAt,t.id),
 index('idx_entries_member_workout_history').on(t.memberId,t.workoutId,t.kind,t.performedAt,t.createdAt,t.id),
 index('idx_entries_training_session').on(t.sessionId,t.memberId),
 uniqueIndex('idx_workout_session_series').on(t.sessionId,t.workoutItemId,t.seriesNumber,t.seriesStep)
  .where(sql`${t.sessionId} IS NOT NULL AND ${t.kind} IN ('weight','cardio')`),
]);
export const machines = sqliteTable('machines', {
 id:text('id').primaryKey(),exerciseId:text('exercise_id').references(()=>exercises.id),name:text('name').notNull(),muscle:text('muscle').notNull(),description:text('description').notNull().default(''),status:text('status').notNull().default('available'),settingsJson:text('settings_json').notNull().default('[]'),
 availabilityRevision:integer('availability_revision').notNull().default(0),availabilityMutationId:text('availability_mutation_id'),
 alternativeExerciseId:text('alternative_exercise_id').references(()=>exercises.id,{onDelete:'set null'}),
 alternativeMachineId:text('alternative_machine_id'),maintenanceStartedOn:text('maintenance_started_on'),
 maintenanceExpectedOn:text('maintenance_expected_on'),
},t=>[index('idx_machines_exercise').on(t.exerciseId)]);
export const machineSettings = sqliteTable('machine_settings', {
 memberId:text('member_id').notNull().references(()=>members.id),machineId:text('machine_id').notNull().references(()=>machines.id,{onDelete:'cascade'}),fieldsJson:text('fields_json').notNull().default('[]'),version:integer('version').notNull().default(1),updatedAt:text('updated_at').notNull(),
},t=>[primaryKey({columns:[t.memberId,t.machineId]})]);

export const machineInterventions = sqliteTable('machine_interventions', {
 id:text('id').primaryKey().notNull(),machineId:text('machine_id').notNull().references(()=>machines.id),
 actorMemberId:text('actor_member_id').references(()=>members.id,{onDelete:'set null'}),
 previousStatus:text('previous_status').notNull(),status:text('status').notNull(),
 startedOn:text('started_on'),expectedOn:text('expected_on'),
 alternativeExerciseId:text('alternative_exercise_id').references(()=>exercises.id,{onDelete:'set null'}),
 alternativeName:text('alternative_name'),
 reason:text('reason').notNull().default(''),notes:text('notes').notNull().default(''),
 recordedAt:text('recorded_at').notNull(),
},t=>[index('idx_machine_interventions_history').on(t.machineId,sql`${t.recordedAt} DESC`,sql`${t.id} DESC`)]);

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

export const workoutSchedulePeriods = sqliteTable('workout_schedule_periods', {
 workoutId:text('workout_id').notNull().references(()=>workouts.id,{onDelete:'cascade'}),
 revision:integer('revision').notNull(),weekdayMask:integer('weekday_mask').notNull(),since:text('since').notNull(),
},t=>[primaryKey({columns:[t.workoutId,t.revision]})]);
export const workoutCalendarExceptions = sqliteTable('workout_calendar_exceptions', {
 workoutId:text('workout_id').notNull().references(()=>workouts.id,{onDelete:'cascade'}),
 sourceDate:text('source_date').notNull(),targetDate:text('target_date'),reminder:text('reminder'),
 revision:integer('revision').notNull(),mutationId:text('mutation_id').notNull(),
},t=>[primaryKey({columns:[t.workoutId,t.sourceDate]}),index('idx_workout_calendar_target').on(t.targetDate,t.workoutId),
 check('workout_calendar_revision',sql`${t.revision}>0`)]);
export const workoutReminderPreferences = sqliteTable('workout_reminder_preferences', {
 memberId:text('member_id').primaryKey().notNull().references(()=>members.id,{onDelete:'cascade'}),
 time:text('time').notNull(),
});
export const workoutReminderOverrides = sqliteTable('workout_reminder_overrides', {
 workoutId:text('workout_id').primaryKey().notNull().references(()=>workouts.id,{onDelete:'cascade'}),
 time:text('time').notNull(),
});
export const workoutReminderDispatches = sqliteTable('workout_reminder_dispatches', {
 endpoint:text('endpoint').notNull().references(()=>pushSubscriptions.endpoint,{onDelete:'cascade'}),
 workoutId:text('workout_id').notNull().references(()=>workouts.id,{onDelete:'cascade'}),
 sourceDate:text('source_date').notNull(),dueDate:text('due_date').notNull(),claim:text('claim').notNull(),
 // Dispatches from older Workers are final. Only new claims explicitly start undelivered.
 sessionHash:text('session_hash'), lastAttempt:integer('last_attempt').notNull().default(0),
 attempts:integer('attempts').notNull().default(1), delivered:integer('delivered').notNull().default(1),
},t=>[primaryKey({columns:[t.endpoint,t.workoutId,t.sourceDate,t.dueDate]}),index('idx_workout_reminder_dispatches_date').on(t.dueDate),
 index('idx_workout_reminder_dispatches_attempt').on(t.lastAttempt)]);

export const workoutTemplates = sqliteTable('workout_templates', {
 id:text('id').primaryKey().notNull(), creatorId:text('creator_id').notNull().references(()=>members.id),
 title:text('title').notNull(), description:text('description').notNull(), programJson:text('program_json').notNull(),
 revision:integer('revision').notNull(), updatedAt:text('updated_at').notNull(),
},t=>[index('idx_workout_templates_updated').on(t.updatedAt,t.id)]);
