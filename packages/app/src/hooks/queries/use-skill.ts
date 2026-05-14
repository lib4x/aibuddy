import { useMemo } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { Skill, SkillSource } from "@zapvol/common";

import { useSkillService } from "../../context/service-context";

export function useSkillList() {
  const skill = useSkillService();
  return useQuery({
    queryKey: ["skill", "list"],
    queryFn: () => skill.list(),
  });
}

/**
 * Single source for "skills the current user is allowed to invoke" —
 * `enabled && accessible`, flattened across system + user sources.
 *
 * Both the slash-picker (which lists candidates) and the inline mirror
 * (which decides chip eligibility) consume this so the two surfaces never
 * drift on what counts as a real skill. Returns both shapes the consumers
 * need: an ordered list (for ranking) and a name set (for O(1) lookup).
 */
export function useAvailableSkills(): {
  list: Skill[];
  names: ReadonlySet<string>;
} {
  const { data } = useSkillList();
  return useMemo(() => {
    if (!data) return { list: [], names: new Set<string>() };
    const list = [...data.system, ...data.user].filter((s) => s.enabled && s.accessible);
    return { list, names: new Set(list.map((s) => s.name)) };
  }, [data]);
}

export function useSkillDetail(name: string | null, source: SkillSource = "system") {
  const skill = useSkillService();
  return useQuery({
    queryKey: ["skill", "detail", name, source],
    queryFn: () => skill.getDetail(name!, source),
    enabled: !!name,
    placeholderData: keepPreviousData,
  });
}

export function useSkillFile(name: string | null, source: SkillSource = "system", filePath: string | null) {
  const skill = useSkillService();
  return useQuery({
    queryKey: ["skill", "file", name, source, filePath],
    queryFn: () => skill.getFile(name!, source, filePath!),
    enabled: !!name && !!filePath,
    placeholderData: keepPreviousData,
  });
}

export function useInstallSkill() {
  const skill = useSkillService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ name, source }: { name: string; source?: string }) => skill.install(name, source),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["skill", "list"] });
    },
  });
}

export function useUpdateSkill() {
  const skill = useSkillService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ name, data }: { name: string; data: { enabled?: boolean } }) => skill.update(name, data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["skill", "list"] });
    },
  });
}

export function useToggleSkill() {
  const skill = useSkillService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { name: string; source: SkillSource; enabled: boolean }) =>
      skill.toggle(input.name, input.source, input.enabled),
    onSuccess: (_, input) => {
      void queryClient.invalidateQueries({ queryKey: ["skill", "list"] });
      void queryClient.invalidateQueries({ queryKey: ["skill", "detail", input.name, input.source] });
    },
  });
}

export function useRemoveSkill() {
  const skill = useSkillService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { name: string; source?: SkillSource }) => skill.remove(input.name, input.source),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["skill", "list"] });
    },
  });
}

/**
 * Upload a zip bundle containing one skill. On success the skill list is
 * invalidated so the new entry appears in `useSkillList`.
 */
export function useUploadSkill() {
  const skill = useSkillService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (file: File) => skill.uploadSkill(file),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["skill", "list"] });
    },
  });
}
