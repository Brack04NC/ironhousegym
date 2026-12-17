CREATE TABLE staff_owner_migration_check (ready INTEGER NOT NULL CHECK(ready=1));
--> statement-breakpoint
INSERT INTO staff_owner_migration_check SELECT COUNT(*) FROM members m JOIN gym g ON g.id='main'
 WHERE m.role='admin' AND m.status='active' AND m.app_access_blocked=0
 AND CASE WHEN substr(g.owner_auth_id,1,11)='standalone:'
   THEN g.owner_auth_id='standalone:'||m.id ELSE g.owner_auth_id=m.auth_id END
 HAVING EXISTS (SELECT 1 FROM gym WHERE id='main');
--> statement-breakpoint
DROP TABLE staff_owner_migration_check;
--> statement-breakpoint
ALTER TABLE members ADD COLUMN staff_role TEXT CHECK(staff_role IS NULL OR staff_role IN ('trainer','reception'));
--> statement-breakpoint
ALTER TABLE member_access_audit ADD COLUMN previous_staff_role TEXT;
--> statement-breakpoint
ALTER TABLE member_access_audit ADD COLUMN new_staff_role TEXT;
