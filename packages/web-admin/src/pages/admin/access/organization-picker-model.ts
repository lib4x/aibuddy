import type { RbacOrg } from "@aibuddy/common";

export function computeOrganizationPickerRows(orgs: RbacOrg[], expanded: string[], search: string) {
  const children = new Map<string | null, RbacOrg[]>();
  const ids = new Set(orgs.map((org) => org.id));
  for (const org of [...orgs].sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name))) {
    const parent = org.parentId && ids.has(org.parentId) ? org.parentId : null;
    children.set(parent, [...(children.get(parent) ?? []), org]);
  }
  const rows: { id: string; name: string; path: string; parentId: string | null; depth: number; children: boolean }[] =
    [];
  const visited = new Set<string>();
  const query = search.trim().toLowerCase();
  function visit(parentId: string | null, depth: number, path: string[]) {
    for (const org of children.get(parentId) ?? []) {
      if (visited.has(org.id)) continue;
      visited.add(org.id);
      const nextPath = [...path, org.name];
      if (!query || nextPath.join(" / ").toLowerCase().includes(query))
        rows.push({
          id: org.id,
          name: org.name,
          path: nextPath.join(" / "),
          parentId,
          depth: query ? 0 : depth,
          children: !!children.get(org.id)?.length,
        });
      if (query || expanded.includes(org.id)) visit(org.id, depth + 1, nextPath);
    }
  }
  visit(null, 0, []);
  return rows;
}
