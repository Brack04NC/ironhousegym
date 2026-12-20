// SQL source for reads of a membership. Bind the Rome calendar day first and
// then the optional account selector. A single-account read scans only its ledger.
type MemberSelector = 'id=?' | 'auth_id=?' | 'id=? AND google_subject=?' | "role='user'";

export function membersWithCoverage(selector?: MemberSelector) {
  // Ends are inclusive. The running maximum also covers intervals nested inside
  // a longer one. Stop at the first *future* break so expired coverage stays
  // visible during a gap, and the next period starts without a scheduled write.
  return `(
    WITH reference AS (SELECT ? AS today),
    selected AS (SELECT * FROM members ${selector ? 'WHERE ' + selector : ''}),
    periods AS (
      SELECT p.member_id, p.subscription_type, COALESCE(p.starts_on,'0001-01-01') AS start_day,
        p.ends_on, p.rowid AS sequence,
        MAX(p.ends_on) OVER (
          PARTITION BY p.member_id ORDER BY p.starts_on,p.rowid
          ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
        ) AS previous_end
      FROM selected m JOIN membership_periods p ON p.member_id=m.id
      WHERE p.ends_on IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM membership_periods correction WHERE correction.corrects_id=p.id
      )
    ),
    cutoffs AS (
      SELECT member_id, MIN(CASE WHEN start_day>today
        AND (previous_end IS NULL OR julianday(start_day)-julianday(previous_end)>1)
        THEN start_day END) AS next_start
      FROM periods CROSS JOIN reference GROUP BY member_id
    ),
    coverage AS (
      SELECT c.member_id, c.next_start,
        MAX(CASE WHEN c.next_start IS NULL OR p.start_day<c.next_start THEN p.ends_on END) AS expires_on
      FROM cutoffs c JOIN periods p ON p.member_id=c.member_id GROUP BY c.member_id
    )
    SELECT m.*, c.next_start AS subscription_starts_on,
      CASE WHEN c.member_id IS NULL THEN m.subscription_expires_on ELSE c.expires_on END AS effective_expires_on,
      CASE WHEN c.member_id IS NULL THEN m.subscription_type ELSE (
        SELECT p.subscription_type FROM periods p CROSS JOIN reference
        WHERE p.member_id=m.id AND p.start_day<=today ORDER BY p.ends_on DESC,p.sequence DESC LIMIT 1
      ) END AS effective_subscription_type
    FROM selected m LEFT JOIN coverage c ON c.member_id=m.id
  )`;
}
