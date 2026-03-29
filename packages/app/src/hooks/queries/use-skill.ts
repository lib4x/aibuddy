import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { SkillSource } from "@zapvol/common";

import { useSkillService } from "../../context/service-context";

export function useSkillList() {
  const skill = useSkillService();
  return useQuery({
    queryKey: ["skill", "list"],
    queryFn: () => skill.list(),
  });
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
    mutationFn: (name: string) => skill.remove(name),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["skill", "list"] });
    },
  });
}
