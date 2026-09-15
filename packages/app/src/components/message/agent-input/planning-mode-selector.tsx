import { ListTodo, Waypoints, Zap } from "lucide-react";

import type { PlanningMode } from "@aibuddy/common";

import { useSelectedPlanningMode, useTaskUIActions } from "@/stores/task-ui-store";

import { ModeSelector, type ModeMeta } from "./mode-selector";

// Planning-mode metadata — canonical list of modes + their icons. Each mode maps
// to which planning tool the backend injects into the loadout (classic write_todos
// vs metronome plan/advance — see PlanningMode / buildRuntimeConfig). Exported as
// the single source so other pickers (e.g. the schedule form) don't re-list modes.
// Labels resolve from the `task` i18n namespace: `planning.{mode}.title` / `.desc`.
export const PLANNING_MODE_METAS: readonly ModeMeta<PlanningMode>[] = [
  // none 是默认（见 DEFAULT_PLANNING_MODE）——不注入规划工具，直接执行；列首。
  // Zap（闪电）读作「直接、快速上手」而非禁止性的 Ban。
  { mode: "none", icon: Zap },
  { mode: "classic", icon: ListTodo },
  // Waypoints（串联节点）比 Milestone（单个路标）更贴「分阶段、逐个推进」的语义。
  { mode: "metronome", icon: Waypoints },
];

// PlanningModeSelector — picks the task's planning mode before the first send.
// Once the task is bound the composer unmounts this and shows the locked value
// in its SealedCluster instead, so this only ever renders the selectable picker.
export function PlanningModeSelector() {
  const selected = useSelectedPlanningMode();
  const { setSelectedPlanningMode } = useTaskUIActions();
  return (
    <ModeSelector
      metas={PLANNING_MODE_METAS}
      selected={selected}
      onSelect={setSelectedPlanningMode}
      i18nPrefix="planning"
    />
  );
}
