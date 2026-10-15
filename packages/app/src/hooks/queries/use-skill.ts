import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import type { Skill, SkillDetail, SkillListData, SkillSource } from "@aibuddy/common";

import { useSkillClient } from "../../context/service-context";

export function useSkillList() {
  const skill = useSkillClient();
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
  const skill = useSkillClient();
  return useQuery({
    queryKey: ["skill", "detail", name, source],
    queryFn: () => skill.getDetail(name!, source),
    enabled: !!name,
  });
}

export function useSkillFile(name: string | null, source: SkillSource = "system", filePath: string | null) {
  const skill = useSkillClient();
  return useQuery({
    queryKey: ["skill", "file", name, source, filePath],
    queryFn: () => skill.getFile(name!, source, filePath!),
    enabled: !!name && !!filePath,
  });
}

export function useInstallSkill() {
  const skill = useSkillClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ name, source }: { name: string; source?: string }) => skill.install(name, source),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["skill", "list"] });
    },
  });
}

export function useUpdateSkill() {
  const skill = useSkillClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ name, data }: { name: string; data: { enabled?: boolean } }) => skill.update(name, data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["skill", "list"] });
    },
  });
}

export function useToggleSkill(target: Skill, feedback: "membership" | "activation" = "membership") {
  const skill = useSkillClient();
  const queryClient = useQueryClient();
  const { t } = useTranslation("toolkit");
  return useMutation({
    mutationKey: ["skill", "toggle", target.source, target.name],
    mutationFn: (input: { name: string; source: SkillSource; enabled: boolean }) =>
      skill.toggle(input.name, input.source, input.enabled),
    onSuccess: async (_, input) => {
      const detailKey = ["skill", "detail", input.name, input.source];
      // Cancel older reads before publishing the confirmed state to both surfaces.
      await Promise.all([
        queryClient.cancelQueries({ queryKey: ["skill", "list"] }),
        queryClient.cancelQueries({ queryKey: detailKey }),
      ]);
      const updateMembership = (item: Skill) =>
        item.name === input.name && item.source === input.source ? { ...item, enabled: input.enabled } : item;
      queryClient.setQueryData<SkillListData>(
        ["skill", "list"],
        (current) =>
          current && {
            ...current,
            system: current.system.map(updateMembership),
            user: current.user.map(updateMembership),
          },
      );
      queryClient.setQueryData<SkillDetail>(detailKey, (current) =>
        current ? { ...current, enabled: input.enabled } : current,
      );
      toast.success(
        feedback === "activation"
          ? t(input.enabled ? "skills.personal.enabled" : "skills.personal.disabled")
          : t(input.enabled ? "skills.catalog.addSuccess" : "skills.catalog.removeSuccess"),
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["skill", "list"] }),
        queryClient.invalidateQueries({ queryKey: detailKey }),
      ]);
    },
    onError: () => toast.error(t("skills.catalog.actionFailed")),
  });
}

export function useRemoveSkill() {
  const skill = useSkillClient();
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
  const skill = useSkillClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (file: File) => skill.uploadSkill(file),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["skill", "list"] });
    },
  });
}
