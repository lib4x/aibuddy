import { ListTodo, Milestone } from "lucide-react";

import type { PlanningMode } from "@zapvol/common";

import { useSelectedPlanningMode, useTaskUIActions } from "@/stores/task-ui-store";

import { ModeSelector, type ModeMeta } from "./mode-selector";

// Planning-mode metadata. Each mode maps to which planning tool the backend
// injects into the loadout (classic write_todos vs metronome plan/advance —
// see PlanningMode / buildRuntimeConfig).
const PLANNING_MODE_METAS: readonly ModeMeta<PlanningMode>[] = [
  { mode: "classic", icon: ListTodo },
  { mode: "metronome", icon: Milestone },
];

// PlanningModeSelector — picks the task's planning mode before the first send.
// On an existing task the mode is locked (captured at create), so it renders a
// static, non-interactive chip instead (handled by ModeSelector).
export function PlanningModeSelector({ lockedMode }: { lockedMode?: PlanningMode | null }) {
  const selected = useSelectedPlanningMode();
  const { setSelectedPlanningMode } = useTaskUIActions();
  return (
    <ModeSelector
      metas={PLANNING_MODE_METAS}
      selected={selected}
      onSelect={setSelectedPlanningMode}
      lockedMode={lockedMode}
      i18nPrefix="planning"
    />
  );
}
