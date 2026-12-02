export function inviteRequestRetentionDays(value: string | undefined): number {
  if (!value || !/^[1-9][0-9]{0,2}$/.test(value)) return 30;
  const days = Number(value);
  return days <= 365 ? days : 30;
}
