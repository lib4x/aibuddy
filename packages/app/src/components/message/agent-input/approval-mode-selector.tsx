import { useState, type ComponentType } from "react";
import { CheckCheck, ChevronDown, Hand, Lock, ShieldCheck, ShieldOff } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { TaskApprovalMode } from "@zapvol/common";

import { cn } from "@/lib/utils";
import { PromptInputButton } from "@/components/ai-elements/prompt-input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useSelectedApprovalMode, useTaskUIActions } from "@/stores/task-ui-store";

// ─────────────────────────────────────────────
// Approval-mode metadata. Each mode maps to which "ask the human" tools the
// backend injects into the loadout (see TaskApprovalMode / buildAgentConfig).
// `i18nKey` resolves task.json → approval.{key}.{title,desc}.
// ─────────────────────────────────────────────

interface ApprovalModeMeta {
  mode: TaskApprovalMode;
  icon: ComponentType<{ className?: string }>;
}

const APPROVAL_MODE_METAS: readonly ApprovalModeMeta[] = [
  { mode: "ask", icon: Hand },
  { mode: "auto", icon: ShieldCheck },
  { mode: "full", icon: ShieldOff },
];

function metaFor(mode: TaskApprovalMode): ApprovalModeMeta {
  return APPROVAL_MODE_METAS.find((m) => m.mode === mode) ?? APPROVAL_MODE_METAS[0];
}

// ─────────────────────────────────────────────
// ApprovalModeSelector — picks the task's approval mode before the first send.
// On an existing task the mode is locked (captured at create), so render a
// static, non-interactive chip instead — mirrors the locked model selector.
// ─────────────────────────────────────────────

export function ApprovalModeSelector({ lockedMode }: { lockedMode?: TaskApprovalMode | null }) {
  const { t } = useTranslation("task");
  const [open, setOpen] = useState(false);
  const selected = useSelectedApprovalMode();
  const { setSelectedApprovalMode } = useTaskUIActions();

  if (lockedMode) {
    const { icon: Icon } = metaFor(lockedMode);
    return (
      <span
        className="text-muted-foreground inline-flex items-center gap-1.5 px-1.5 text-xs"
        title={t("approval.locked")}
      >
        <Icon className="size-3.5 shrink-0" />
        <span className="max-w-32 truncate">{t(`approval.${lockedMode}.title`)}</span>
        <Lock className="size-3 shrink-0" />
      </span>
    );
  }

  const { icon: SelectedIcon } = metaFor(selected);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <PromptInputButton className="text-muted-foreground gap-1.5">
          <SelectedIcon className="size-4 shrink-0" />
          <span className="max-w-32 truncate text-xs">{t(`approval.${selected}.title`)}</span>
          <ChevronDown className="size-3 shrink-0 opacity-60" />
        </PromptInputButton>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="start"
        sideOffset={8}
        collisionPadding={8}
        className="w-80 p-1"
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        {APPROVAL_MODE_METAS.map(({ mode, icon: Icon }) => {
          const isSelected = mode === selected;
          return (
            <button
              key={mode}
              type="button"
              onClick={() => {
                setSelectedApprovalMode(mode);
                setOpen(false);
              }}
              className="hover:bg-accent/50 flex w-full items-start gap-3 rounded-md px-2 py-2 text-left transition-colors"
            >
              <Icon className="text-muted-foreground mt-0.5 size-4 shrink-0" />
              <div className="min-w-0 flex-1">
                <p className={cn("text-sm leading-tight", isSelected && "text-primary font-medium")}>
                  {t(`approval.${mode}.title`)}
                </p>
                <p className="text-muted-foreground mt-0.5 text-xs leading-snug">{t(`approval.${mode}.desc`)}</p>
              </div>
              {isSelected && <CheckCheck className="text-primary mt-0.5 size-4 shrink-0" />}
            </button>
          );
        })}
      </PopoverContent>
    </Popover>
  );
}
