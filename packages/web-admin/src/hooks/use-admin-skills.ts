import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { SkillMetaPatch } from "@aibuddy/common";
import { useAdminClient } from "@aibuddy/web-admin/context/admin-clients";

// ---------------------------------------------------------------------------
// System skills (admin-managed)
// ---------------------------------------------------------------------------

export function useAdminSystemSkills() {
  const admin = useAdminClient();
  return useQuery({
    queryKey: ["admin", "skills"],
    queryFn: () => admin.listSystemSkills(),
  });
}

export function useAdminSystemSkillDetail(name: string | null) {
  const admin = useAdminClient();
  return useQuery({
    queryKey: ["admin", "skills", "detail", name],
    queryFn: () => admin.getSystemSkillDetail(name!),
    enabled: Boolean(name),
  });
}

export function useAdminSystemSkillFile(name: string | null, filePath: string | null) {
  const admin = useAdminClient();
  return useQuery({
    queryKey: ["admin", "skills", "file", name, filePath],
    queryFn: () => admin.getSystemSkillFile(name!, filePath!),
    enabled: Boolean(name && filePath),
  });
}

export function useAdminUploadSystemSkill() {
  const admin = useAdminClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (file: File) => admin.uploadSystemSkill(file),
    onSuccess: () => {
      // System library changed — refresh both the admin list and the
      // end-user-facing skill list (so a freshly uploaded skill shows up in
      // /settings/skills immediately for any open session).
      void queryClient.invalidateQueries({ queryKey: ["admin", "skills"] });
      void queryClient.invalidateQueries({ queryKey: ["skill", "list"] });
    },
  });
}

export function useAdminDeleteSystemSkill() {
  const admin = useAdminClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => admin.deleteSystemSkill(name),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "skills"] });
      void queryClient.invalidateQueries({ queryKey: ["skill", "list"] });
    },
  });
}

/**
 * Global publish/unpublish toggle — storage untouched, only the
 * `system_skill_setting` row flips. End-user list refreshes so a freshly
 * unpublished skill disappears from any open session.
 */
export function useAdminToggleSystemSkill() {
  const admin = useAdminClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ name, enabled }: { name: string; enabled: boolean }) =>
      admin.toggleSystemSkillEnabled(name, enabled),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "skills"] });
      void queryClient.invalidateQueries({ queryKey: ["skill", "list"] });
    },
  });
}

/**
 * Force-refresh the skill metadata cache. Used after out-of-band updates to
 * the R2 prefix (CI publish, rclone, etc.) so end users don't have to wait
 * for the 24h TTL.
 */
export function useAdminRefreshSystemSkillCache() {
  const admin = useAdminClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => admin.refreshSystemSkillCache(),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "skills"] });
      void queryClient.invalidateQueries({ queryKey: ["skill", "list"] });
    },
  });
}

/** Read-only DB mirror ↔ storage drift diff for the admin sync view. */
export function useAdminSkillSyncStatus() {
  const admin = useAdminClient();
  return useQuery({
    queryKey: ["admin", "skills", "sync"],
    queryFn: () => admin.getSkillSyncStatus(),
  });
}

/** One-click align — reconcile the DB mirror to storage. Invalidates the skill
 *  list, sync status, and end-user list on success. */
export function useAlignSkillSync() {
  const admin = useAdminClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => admin.alignSkillSync(),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "skills"] });
      void queryClient.invalidateQueries({ queryKey: ["skill", "list"] });
    },
  });
}

/** Upload a cover image for a system skill. */
export function useSetSkillCover() {
  const admin = useAdminClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ name, file }: { name: string; file: File }) => admin.setSkillCover(name, file),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "skills"] });
      void queryClient.invalidateQueries({ queryKey: ["skill", "list"] });
    },
  });
}

/** Remove a system skill's uploaded cover. */
export function useRemoveSkillCover() {
  const admin = useAdminClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ name }: { name: string }) => admin.removeSkillCover(name),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "skills"] });
      void queryClient.invalidateQueries({ queryKey: ["skill", "list"] });
    },
  });
}

/** Edit a system skill's category / example prompts (writes SKILL.md). */
export function useUpdateSkillMeta() {
  const admin = useAdminClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ name, patch }: { name: string; patch: SkillMetaPatch }) => admin.updateSkillMeta(name, patch),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "skills"] });
      void queryClient.invalidateQueries({ queryKey: ["skill", "list"] });
    },
  });
}
