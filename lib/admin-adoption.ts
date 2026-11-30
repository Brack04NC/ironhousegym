import {database, first} from './gym-db';

type AdoptionMetric = {count: number; total: number};

export type AdminAdoptionSummary = {
  invitations: AdoptionMetric;
  firstWorkout: AdoptionMetric;
  repeatWorkouts: AdoptionMetric;
};

type AdoptionCounts = {
  invitations: number;
  invited: number;
  firstWorkout: number;
  firstCohort: number;
  repeatWorkouts: number;
  repeatCohort: number;
};

export async function getAdminAdoption(): Promise<AdminAdoptionSummary> {
  // Use 30-day cohorts whose observation windows have already closed.
  const counts = await first<AdoptionCounts>(database(), `
    WITH clock AS (SELECT julianday(?) AS instant),
    cohorts AS (
      SELECT id, julianday(created_at) AS joined, instant - julianday(created_at) AS age
      FROM members CROSS JOIN clock
      WHERE role = 'user' AND julianday(created_at) > instant - 60
        AND julianday(created_at) <= instant - 7
    ),
    invitation_cohort AS (
      SELECT i.member_id, MAX(CASE WHEN julianday(i.accepted_at) >= julianday(i.created_at)
        AND julianday(i.accepted_at) < julianday(i.expires_at, 'unixepoch') THEN 1 ELSE 0 END) AS accepted
      FROM member_invitations i
      JOIN members m ON m.id = i.member_id
      CROSS JOIN clock
      WHERE m.role = 'user' AND i.purpose = 'invite'
        AND julianday(i.created_at) > instant - 31 AND julianday(i.created_at) <= instant - 1
        AND julianday(i.expires_at, 'unixepoch') <= instant
      GROUP BY i.member_id
    )
    SELECT
      (SELECT COUNT(*) FROM invitation_cohort WHERE accepted = 1) AS invitations,
      (SELECT COUNT(*) FROM invitation_cohort) AS invited,
      (SELECT COUNT(*) FROM cohorts c WHERE c.age < 37) AS firstCohort,
      (SELECT COUNT(*) FROM cohorts c WHERE c.age < 37 AND EXISTS (
        SELECT 1 FROM entries e WHERE e.member_id = c.id
          AND julianday(e.created_at) >= c.joined AND julianday(e.created_at) < c.joined + 7
      )) AS firstWorkout,
      (SELECT COUNT(*) FROM cohorts c WHERE c.age >= 30) AS repeatCohort,
      (SELECT COUNT(*) FROM cohorts c WHERE c.age >= 30 AND (
        SELECT COUNT(DISTINCT e.performed_at) FROM entries e WHERE e.member_id = c.id
          AND julianday(e.created_at) >= c.joined AND julianday(e.created_at) < c.joined + 30
      ) >= 2) AS repeatWorkouts
  `, new Date().toISOString());
  if (!counts) throw new Error('Indicatori non disponibili');
  return {
    invitations: {count: counts.invitations, total: counts.invited},
    firstWorkout: {count: counts.firstWorkout, total: counts.firstCohort},
    repeatWorkouts: {count: counts.repeatWorkouts, total: counts.repeatCohort},
  };
}
