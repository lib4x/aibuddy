import type { RbacOrg } from "@aibuddy/common";

/** Fixed-size nodes, centered on their visible children. Coordinates are presentation only. */
export function computeOrganizationLayout(orgs: RbacOrg[], collapsed: string[]) {
  const positions = new Map<string, { x: number; y: number }>();
  const visited = new Set<string>();
  const children = new Map<string | null, RbacOrg[]>();
  const ids = new Set(orgs.map((org) => org.id));
  for (const org of [...orgs].sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name))) {
    const parent = org.parentId && ids.has(org.parentId) ? org.parentId : null;
    children.set(parent, [...(children.get(parent) ?? []), org]);
  }
  let row = 0;
  function visit(org: RbacOrg, depth: number) {
    if (visited.has(org.id)) return;
    visited.add(org.id);
    const visible = collapsed.includes(org.id)
      ? []
      : (children.get(org.id) ?? []).filter((child) => !visited.has(child.id));
    const first = row;
    for (const child of visible) visit(child, depth + 1);
    if (row === first) row++;
    positions.set(org.id, { x: depth * 320, y: ((first + row - 1) / 2) * 96 });
  }
  for (const root of children.get(null) ?? []) visit(root, 0);
  return positions;
}
