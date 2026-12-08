ALTER TABLE `members` ADD `recovery_email` text;--> statement-breakpoint
ALTER TABLE `password_setup_tokens` ADD `purpose` text DEFAULT 'invite' NOT NULL;
--> statement-breakpoint
-- Earlier links for activated accounts may have been disclosed to administrators.
UPDATE member_invitations
SET revoked_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE accepted_at IS NULL AND revoked_at IS NULL AND (purpose = 'reset' OR member_id IN (
  SELECT m.id FROM members m WHERE m.auth_id IS NOT NULL OR m.google_subject IS NOT NULL
  OR EXISTS (SELECT 1 FROM member_credentials c WHERE c.member_id=m.id)
));
--> statement-breakpoint
DELETE FROM password_setup_tokens WHERE member_id IN (
  SELECT m.id FROM members m WHERE m.auth_id IS NOT NULL OR m.google_subject IS NOT NULL
  OR EXISTS (SELECT 1 FROM member_credentials c WHERE c.member_id=m.id)
) OR EXISTS (
  SELECT 1 FROM member_invitations i WHERE i.token_hash=password_setup_tokens.token_hash AND i.purpose='reset'
);
