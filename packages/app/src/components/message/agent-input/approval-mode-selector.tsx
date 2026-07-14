import { Hand, ShieldCheck, ShieldOff } from "lucide-react";

import type { TaskApprovalMode } from "@zapvol/common";

import { useSelectedApprovalMode, useTaskUIActions } from "@/stores/task-ui-store";

import { ModeSelector, type ModeMeta } from "./mode-selector";

// Approval-mode metadata. Each mode maps to which "ask the human" tools the
// backend injects into the loadout (see TaskApprovalMode / buildRuntimeConfig).
const APPROVAL_MODE_METAS: readonly ModeMeta<TaskApprovalMode>[] = [
  { mode: "ask", icon: Hand },
  { mode: "auto", icon: ShieldCheck },
  { mode: "full", icon: ShieldOff },
];

// ApprovalModeSelector — picks the task's approval mode before the first send.
// On an existing task the mode is locked (captured at create), so it renders a
// static, non-interactive chip instead (handled by ModeSelector).
export function ApprovalModeSelector({ lockedMode }: { lockedMode?: TaskApprovalMode | null }) {
  const selected = useSelectedApprovalMode();
  const { setSelectedApprovalMode } = useTaskUIActions();
  return (
    <ModeSelector
      metas={APPROVAL_MODE_METAS}
      selected={selected}
      onSelect={setSelectedApprovalMode}
      lockedMode={lockedMode}
      i18nPrefix="approval"
    />
  );
}
