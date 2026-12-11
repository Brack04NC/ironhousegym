import type {Member} from './gym-types';

export function memberProfile(member: Partial<Member>) {
  return {
    name: member.name ?? '',
    email: member.email ?? '',
    role: member.role ?? 'user',
    status: member.status ?? 'active',
    subscription_type: member.subscription_type ?? null,
    subscription_expires_on: member.subscription_expires_on ?? null,
    medical_certificate_expires_on: member.medical_certificate_expires_on ?? null,
    badge_code: member.badge_code ?? null,
    badge_active: member.badge_active !== 0,
    app_access_blocked: member.app_access_blocked === 1,
  };
}

export type MemberProfileField = keyof ReturnType<typeof memberProfile>;

function normalizedProfile(profile: ReturnType<typeof memberProfile>) {
  return {
    ...profile,
    name: profile.name.trim(),
    email: profile.email.trim().toLowerCase(),
    subscription_type: profile.subscription_type?.trim() || null,
    badge_code: profile.badge_code?.trim() || null,
  };
}

export function memberProfileChanges(member: Partial<Member>, baseline: Member) {
  const expected = memberProfile(baseline);
  const previous = normalizedProfile(expected);
  const next = normalizedProfile(memberProfile(member));
  if (previous.badge_code && !next.badge_code) next.badge_active = true;
  const fields = Object.keys(next) as MemberProfileField[];
  const changes = Object.fromEntries(fields.filter(field => next[field] !== previous[field]).map(field => [field, next[field]]));
  return {expected, changes};
}
