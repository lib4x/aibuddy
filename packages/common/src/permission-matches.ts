/** Pure matching of a permission key against stored grants. Empty grants deny. */
export function permissionMatches(grants: readonly string[], key: string): boolean {
  return grants.includes("*:*") || grants.includes(key) || grants.includes(`${key.split(":")[0]}:*`);
}
