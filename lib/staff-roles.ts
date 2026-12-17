export type StaffRole = 'owner' | 'trainer' | 'reception';

export type StaffCapability = 'staff' | 'members' | 'bulkAccess' | 'workouts' | 'catalog' | 'communications';

const staffPermissions: Readonly<Record<StaffRole, readonly StaffCapability[]>> = {
  owner: ['staff', 'members', 'bulkAccess', 'workouts', 'catalog', 'communications'],
  trainer: ['workouts', 'catalog', 'communications'],
  reception: ['members', 'communications'],
};

export const staffRoleLabels: Readonly<Record<StaffRole, string>> = {
  owner: 'Proprietario',
  trainer: 'Trainer',
  reception: 'Reception',
};

export function hasStaffCapability(
  member: {role: string; staff_role?: StaffRole | null} | null | undefined,
  capability: StaffCapability,
): boolean {
  return member?.role === 'admin' && staffPermissions[member.staff_role ?? 'trainer'].includes(capability);
}

// The owner identity is derived from the gym record and cannot be assigned by
// a member mutation. Standalone seeds store a member ID instead of an auth ID.
export function ownerIdentitySql(alias: string): string {
  return `EXISTS (SELECT 1 FROM gym g WHERE g.id='main'
    AND CASE WHEN substr(g.owner_auth_id,1,11)='standalone:'
      THEN g.owner_auth_id='standalone:'||${alias}.id ELSE g.owner_auth_id=${alias}.auth_id END)`;
}

export function effectiveStaffRoleSql(alias: string): string {
  return `(CASE WHEN ${alias}.role<>'admin' THEN NULL
    WHEN ${ownerIdentitySql(alias)} THEN 'owner'
    ELSE COALESCE(${alias}.staff_role,'trainer') END)`;
}

export function staffRoleSql(alias: string, capability: StaffCapability): string {
  const roles = (Object.keys(staffPermissions) as StaffRole[])
    .filter(role => staffPermissions[role].includes(capability))
    .map(role => "'" + role + "'");
  return `${effectiveStaffRoleSql(alias)} IN (${roles.join(',')})`;
}

export function activeStaffSql(alias: string, capability: StaffCapability): string {
  return `${alias}.status='active' AND ${alias}.app_access_blocked=0 AND ${staffRoleSql(alias, capability)}`;
}
