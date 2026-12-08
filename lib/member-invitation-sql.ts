// Queries using these fragments alias members to m and member_invitations to i.
export const memberHasAccess = `(m.auth_id IS NOT NULL OR m.google_subject IS NOT NULL OR
  EXISTS (SELECT 1 FROM member_credentials c WHERE c.member_id=m.id))`;

export const memberInvitationStatus = `CASE
  WHEN i.accepted_at IS NOT NULL THEN 'accepted'
  WHEN i.revoked_at IS NOT NULL OR (i.purpose='invite' AND ${memberHasAccess}) THEN 'revoked'
  WHEN i.expires_at <= unixepoch() THEN 'expired'
  ELSE 'pending'
END`;
