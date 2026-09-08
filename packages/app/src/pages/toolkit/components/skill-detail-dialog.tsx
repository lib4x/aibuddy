import { useState } from "react";
import { Loader2, Lock, MessageSquarePlus, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { SkillDetail } from "@aibuddy/common";

import { SkillDetailDialog as SharedSkillDetailDialog } from "@/components/skill-gallery";
import { FileContentView, SkillMdView, type SkillViewMode } from "@/components/skill-viewer";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { useRouter } from "@/context/router-context";
import { useRemoveSkill, useSkillDetail, useSkillFile, useToggleSkill } from "@/hooks/queries/use-skill";
import { useTaskUIActions } from "@/stores/task-ui-store";

import { useSkillStore } from "../store/skill-store";

/**
 * End-user skill detail — wraps the shared {@link SharedSkillDetailDialog} with
 * user-scoped controls (enable toggle, delete) and a one-click "start a task
 * with this skill" strip. Opens whenever a skill is selected in the store.
 */
export function SkillDetailDialog() {
  const { t } = useTranslation("toolkit");
  const selectedSkill = useSkillStore((s) => s.selectedSkill);
  const clearSelection = useSkillStore((s) => s.clearSelection);
  const { data: detail, isLoading } = useSkillDetail(selectedSkill?.name ?? null, selectedSkill?.source);

  return (
    <SharedSkillDetailDialog
      open={Boolean(selectedSkill)}
      onOpenChange={(open) => !open && clearSelection()}
      detail={detail}
      isLoading={isLoading}
      emptyLabel={t("skills.notFound")}
      controls={detail && <UserControls detail={detail} />}
      promptStrip={detail && <PromptStrip detail={detail} onStart={clearSelection} />}
      renderContent={({ selectedFile, viewMode }) =>
        detail ? <UserContent detail={detail} selectedFile={selectedFile} viewMode={viewMode} /> : null
      }
    />
  );
}

// ============================================================================
// Prompt strip — one-click task starters
// ============================================================================

function PromptStrip({ detail, onStart }: { detail: SkillDetail; onStart: () => void }) {
  const { t } = useTranslation("toolkit");
  const { navigate } = useRouter();
  const { setInputText, setCurrentTaskId } = useTaskUIActions();

  if (!detail.examplePrompts || detail.examplePrompts.length === 0) return null;

  // Seed the composer with `/<skill> <prompt>` and jump to the new-task page.
  // Order matters: null the task identity FIRST so the new-task page's mount
  // effect (which also nulls it) is a no-op and doesn't wipe the seed.
  const startTask = (prompt: string) => {
    setCurrentTaskId(null);
    setInputText(`/${detail.name} ${prompt}`);
    onStart();
    navigate("/tasks/new");
  };

  return (
    <div className="border-b px-5 py-4">
      <p className="text-muted-foreground mb-2.5 text-xs">{t("skills.startTask")}</p>
      <div className="grid gap-2 sm:grid-cols-3">
        {detail.examplePrompts.map((prompt, i) => (
          <button
            key={i}
            type="button"
            onClick={() => startTask(prompt)}
            className="bg-muted/40 hover:bg-muted flex flex-col gap-2 rounded-lg border p-3 text-left transition"
          >
            <MessageSquarePlus className="text-primary size-4 shrink-0" />
            <span className="text-muted-foreground line-clamp-3 text-sm leading-snug">{prompt}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

// ============================================================================
// Header controls — source/tier badges, enable switch, delete
// ============================================================================

function UserControls({ detail }: { detail: SkillDetail }) {
  const { t } = useTranslation("toolkit");
  const toggleMutation = useToggleSkill();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const canDelete = detail.source === "user";

  return (
    <>
      <span className="bg-muted text-muted-foreground text-2xs rounded px-1.5 py-0.5">
        {detail.source === "user" ? t("skills.user") : t("skills.systemSource")}
      </span>
      {detail.minTier && (
        <span className="bg-muted text-muted-foreground text-2xs rounded px-1.5 py-0.5 capitalize">
          {detail.minTier}
        </span>
      )}

      {detail.accessible ? (
        <Switch
          checked={detail.enabled}
          onCheckedChange={(checked) =>
            toggleMutation.mutate({ name: detail.name, source: detail.source, enabled: checked })
          }
          disabled={toggleMutation.isPending}
        />
      ) : (
        <Badge variant="outline" className="shrink-0 gap-1 text-xs font-normal">
          <Lock className="size-3" />
          {t("skills.upgrade")}
        </Badge>
      )}

      {canDelete && (
        <Button
          variant="ghost"
          size="icon-sm"
          className="text-muted-foreground hover:text-destructive"
          onClick={() => setConfirmDelete(true)}
          aria-label={t("skills.delete.action")}
        >
          <Trash2 className="size-3.5" />
        </Button>
      )}

      {canDelete && <DeleteSkillDialog detail={detail} open={confirmDelete} onOpenChange={setConfirmDelete} />}
    </>
  );
}

// ============================================================================
// Content pane — SKILL.md vs arbitrary file (user endpoint)
// ============================================================================

function UserContent({
  detail,
  selectedFile,
  viewMode,
}: {
  detail: SkillDetail;
  selectedFile: string | null;
  viewMode: SkillViewMode;
}) {
  const { t } = useTranslation("toolkit");
  const fileFetch = useSkillFile(detail.name, detail.source, selectedFile);

  if (!selectedFile || selectedFile === "SKILL.md") {
    return <SkillMdView detail={detail} viewMode={viewMode} />;
  }

  return (
    <FileContentView
      filePath={selectedFile}
      data={fileFetch.data}
      isLoading={fileFetch.isLoading}
      viewMode={viewMode}
      emptyLabel={t("skills.unableToLoad")}
    />
  );
}

// ============================================================================
// Delete confirmation — user-scope skills only
// ============================================================================

function DeleteSkillDialog({
  detail,
  open,
  onOpenChange,
}: {
  detail: SkillDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation("toolkit");
  const removeMutation = useRemoveSkill();
  const clearSelection = useSkillStore((s) => s.clearSelection);

  const onConfirm = () => {
    removeMutation.mutate(
      { name: detail.name, source: detail.source },
      {
        onSuccess: () => {
          onOpenChange(false);
          clearSelection();
        },
      },
    );
  };

  const errorMessage = removeMutation.error instanceof Error ? removeMutation.error.message : null;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) removeMutation.reset();
        onOpenChange(next);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("skills.delete.title")}</DialogTitle>
          <DialogDescription>{t("skills.delete.description", { name: detail.name })}</DialogDescription>
        </DialogHeader>
        {errorMessage && (
          <p className="text-destructive bg-destructive/10 rounded-md px-3 py-2 text-xs">{errorMessage}</p>
        )}
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)} disabled={removeMutation.isPending}>
            {t("skills.delete.cancel")}
          </Button>
          <Button variant="destructive" size="sm" onClick={onConfirm} disabled={removeMutation.isPending}>
            {removeMutation.isPending && <Loader2 className="size-3.5 animate-spin" />}
            {removeMutation.isPending ? t("skills.delete.deleting") : t("skills.delete.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
