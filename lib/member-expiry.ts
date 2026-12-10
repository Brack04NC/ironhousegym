export const MEMBER_EXPIRY_SOON_DAYS = 30;

const dayMs = 86_400_000;
const romeCalendar = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit',
});
const italianCalendar = new Intl.DateTimeFormat('it-IT', {
  timeZone: 'UTC', year: 'numeric', month: 'long', day: 'numeric',
});

export function romeDate(date: Date | number = new Date()): string {
  return romeCalendar.format(date);
}

function dayTime(date: string): number {
  return Date.parse(date + 'T00:00:00Z');
}

export function isMemberExpiryDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date.startsWith('0000-')) return false;
  const timestamp = dayTime(date);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === date;
}

export function addCalendarDays(date: string, days: number): string {
  return new Date(dayTime(date) + days * dayMs).toISOString().slice(0, 10);
}

export function daysUntilExpiry(expiresOn: string, today = romeDate()): number {
  return (dayTime(expiresOn) - dayTime(today)) / dayMs;
}

export function expiryStatus(expiresOn?: string | null, today = romeDate()): 'missing' | 'expired' | 'soon' | 'valid' {
  if (!expiresOn || !isMemberExpiryDate(expiresOn)) return 'missing';
  const days = daysUntilExpiry(expiresOn, today);
  if (days < 0) return 'expired';
  return days <= MEMBER_EXPIRY_SOON_DAYS ? 'soon' : 'valid';
}

export function formatMemberExpiryDate(date: string): string {
  return italianCalendar.format(dayTime(date));
}
