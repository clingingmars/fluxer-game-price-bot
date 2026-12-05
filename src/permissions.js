/** Manager role check for shop filters and watched channels. */

export function managerNames() {
  return (process.env.MANAGER_ROLE_NAMES || 'Admin,Moderator')
    .split(',')
    .map((name) => name.trim().toLowerCase())
    .filter(Boolean);
}

export async function memberHasManagerRole(guild, userId) {
  if (!guild || !userId) return false;
  const allowed = managerNames();
  try {
    const member = await guild.members.resolve(String(userId));
    const roleIds = member?.roles?.roleIds ? [...member.roles.roleIds] : [];
    let roles = [];
    if (member?.roles) {
      try {
        roles = [...(member.roles.cache?.values?.() || [])];
      } catch {
        roles = [];
      }
    }
    if (!roles.length && guild.fetchRoles) {
      const all = await guild.fetchRoles().catch(() => []);
      roles = all.filter((role) => roleIds.includes(String(role.id)));
    }
    return roles.some((role) => allowed.includes(String(role.name || '').toLowerCase()));
  } catch (error) {
    console.error('manager role check failed', error?.message || error);
    return false;
  }
}
