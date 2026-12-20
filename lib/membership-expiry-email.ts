import {membersWithCoverage} from './membership-coverage';
import {configuredGymEmail} from './gym-email';
import {addCalendarDays, formatMemberExpiryDate, MEMBER_EXPIRY_SOON_DAYS, romeDate} from './member-expiry';

const romeHour = new Intl.DateTimeFormat('it-IT', {timeZone: 'Europe/Rome', hour: '2-digit', hourCycle: 'h23'});
const maxAttemptsPerTick = 30;
const parallelDeliveries = 5;

type ExpiryRecipient = {id: string; email: string; expires_on: string; reminder_days: number};

const eligible = "m.role='user' AND m.status='active' AND m.recovery_email=m.email AND m.email<>''";

export async function dispatchMembershipExpiryEmails(env: Cloudflare.Env, time: number) {
  const db = env.DB;
  if (!db || env.AUTH_MODE !== 'standalone' || env.MEMBERSHIP_EMAIL_ENABLED !== 'true' || romeHour.format(time) !== '08') return;
  const service = configuredGymEmail(env);
  if (!service) {
    console.warn({event: 'iron.membership_email.unavailable'});
    return;
  }
  const date = romeDate(new Date(time));
  // An outage or a late update to a profile still allows the current reminder,
  // without sending any of the earlier reminders all at once.
  const {results} = await db.prepare(`
    WITH eligible_members AS (
      SELECT m.id, m.email, m.effective_expires_on AS expires_on,
        CASE WHEN m.effective_expires_on <= ? THEN 1
             WHEN m.effective_expires_on <= ? THEN 7 ELSE ? END AS reminder_days
      FROM ${membersWithCoverage()} m
      WHERE ${eligible} AND m.effective_expires_on BETWEEN ? AND ?
    )
    SELECT m.id, m.email, m.expires_on, m.reminder_days
    FROM eligible_members m
    WHERE NOT EXISTS (
      SELECT 1 FROM membership_expiry_email_attempts a
      WHERE a.member_id=m.id AND a.expires_on=m.expires_on AND a.reminder_days=m.reminder_days
    )
    ORDER BY m.expires_on,m.id LIMIT ?
  `).bind(addCalendarDays(date, 1), addCalendarDays(date, 7), MEMBER_EXPIRY_SOON_DAYS,
    date, date, addCalendarDays(date, MEMBER_EXPIRY_SOON_DAYS), maxAttemptsPerTick).all<ExpiryRecipient>();

  const summary = {event: 'iron.membership_email.dispatch', date, sent: 0, unconfirmed: 0};
  for (let index = 0; index < results.length; index += parallelDeliveries) {
    await Promise.all(results.slice(index, index + parallelDeliveries).map(async member => {
      // Recheck the address and expiry immediately before claiming. The unique
      // row is written before the external call, including when a cron is replayed.
      const {id, email, expires_on, reminder_days} = member;
      const claim = await db.prepare(`
        INSERT INTO membership_expiry_email_attempts (member_id,expires_on,reminder_days,attempted_at)
        SELECT m.id,m.effective_expires_on,?,?
        FROM ${membersWithCoverage('id=?')} m
        WHERE m.email=? AND m.effective_expires_on=? AND ${eligible}
        ON CONFLICT(member_id,expires_on,reminder_days) DO NOTHING
        RETURNING member_id
      `).bind(reminder_days, Math.floor(time / 1000), date, id, email, expires_on).first();
      if (!claim) return;

      let outcome: 'sent' | 'unconfirmed' = 'sent';
      try {
        await service.send({
          to: email,
          subject: 'Abbonamento in scadenza · Iron House Gym Osimo',
          text: `Ciao,\n\nil tuo abbonamento a Iron House Gym Osimo scade il ${formatMemberExpiryDate(expires_on)}. Per informazioni o per rinnovarlo, contatta la segreteria della palestra.\n\nIron House Gym Osimo`,
        });
      } catch {
        // A provider error can arrive after it accepted the email. Preserve the
        // claim to avoid a second copy, and allow the next reminder period.
        outcome = 'unconfirmed';
      }
      await db.prepare(`
        UPDATE membership_expiry_email_attempts SET outcome=?
        WHERE member_id=? AND expires_on=? AND reminder_days=? AND outcome='claimed'
      `).bind(outcome, id, expires_on, reminder_days).run();
      summary[outcome]++;
    }));
  }
  if (summary.unconfirmed) console.warn(summary);
  else if (summary.sent) console.info(summary);
}
