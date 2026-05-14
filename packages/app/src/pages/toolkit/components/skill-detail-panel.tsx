import { useState } from "react";
import { FileText, Loader2, Lock, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { SkillDetail } from "@zapvol/common";

import { usePlatform } from "@/context/platform-context";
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
import {
  DetailSkeleton,
  FileContentView,
  FileTree,
  SkillMdView,
  ViewModeToggle,
} from "@/components/skill-viewer";
import { useRemoveSkill, useSkillDetail, useSkillFile, useSkillList, useToggleSkill } from "@/hooks/queries/use-skill";

import { useSkillStore } from "../store/skill-store";

// ============================================================================
// Empty state
// ============================================================================

/**
 * Two empty-state flavors:
 *   - "Select a skill" — generic, shown when the library has skills but none is
 *     selected. Same shape on web and desktop.
 *   - "Upload your first skill" — shown on web only when the user has no
 *     user-scoped skills. Replaces the passive prompt with a single CTA so
 *     the first-run experience leads somewhere.
 */
function EmptyState() {
  const { t } = useTranslation("toolkit");
  const platform = usePlatform();
  const { data } = useSkillList();
  const setUploadOpen = useSkillStore((s) => s.setUploadOpen);

  const noUserSkills = (data?.user.length ?? 0) === 0;
  const showFirstUploadCta = platform === "web" && noUserSkills;

  if (showFirstUploadCta) {
    return (
      <div className="flex h-full items-center justify-center">
        <div className="text-center">
          <p className="mb-1 text-sm font-medium">{t("skills.firstUpload.title")}</p>
          <p className="text-muted-foreground mb-4 max-w-xs text-xs">{t("skills.firstUpload.description")}</p>
          <Button size="sm" onClick={() => setUploadOpen(true)}>
            <FileText className="size-3.5" />
            {t("skills.upload.action")}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full items-center justify-center">
      <p className="text-muted-foreground text-sm">{t("skills.selectSkill")}</p>
    </div>
  );
}

// ============================================================================
// Delete confirmation
// ============================================================================

/**
 * Destructive confirm for user-scope skill deletion. System skills route
 * through the toggle path and never reach this dialog.
 */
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

// ============================================================================
// Top bar
// ============================================================================

function TopBar({ detail, showViewToggle }: { detail: SkillDetail; showViewToggle: boolean }) {
  const { t } = useTranslation("toolkit");
  const { viewMode, setViewMode } = useSkillStore();
  const toggleMutation = useToggleSkill();
  const [confirmDelete, setConfirmDelete] = useState(false);

  const handleToggle = (checked: boolean) => {
    toggleMutation.mutate({ name: detail.name, source: detail.source, enabled: checked });
  };

  const canDelete = detail.source === "user";

  return (
    <div className="flex h-11 shrink-0 items-center px-4">
      <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">{detail.name}</h2>

      <div className="flex items-center gap-2.5">
        <span className="bg-muted text-muted-foreground rounded px-1.5 py-0.5 text-[11px]">
          {detail.source === "user" ? t("skills.user") : t("skills.systemSource")}
        </span>
        {detail.minTier && (
          <span className="bg-muted text-muted-foreground rounded px-1.5 py-0.5 text-[11px] capitalize">
            {detail.minTier}
          </span>
        )}

        {showViewToggle && <ViewModeToggle value={viewMode} onChange={setViewMode} />}

        {detail.accessible ? (
          <Switch checked={detail.enabled} onCheckedChange={handleToggle} disabled={toggleMutation.isPending} />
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
      </div>

      {canDelete && <DeleteSkillDialog detail={detail} open={confirmDelete} onOpenChange={setConfirmDelete} />}
    </div>
  );
}

// ============================================================================
// Content area — route between SKILL.md view and arbitrary file content
// ============================================================================

function ContentArea({ detail }: { detail: SkillDetail }) {
  const { t } = useTranslation("toolkit");
  const { selectedFile, viewMode } = useSkillStore();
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
// Main
// ============================================================================

export function SkillDetailPanel() {
  const { selectedSkill, selectedFile, expandedNodes, selectFile, toggleNode } = useSkillStore();
  const { data: detail, isLoading } = useSkillDetail(selectedSkill?.name ?? null, selectedSkill?.source);

  if (!selectedSkill) return <EmptyState />;
  if (isLoading) return <DetailSkeleton />;
  if (!detail) return <EmptyState />;

  const isSkillMd = !selectedFile || selectedFile === "SKILL.md";
  const isViewingMarkdown = isSkillMd || (selectedFile?.endsWith(".md") ?? false);
  const locked = !detail.accessible;

  return (
    <div className="flex h-full flex-col">
      <TopBar detail={detail} showViewToggle={isViewingMarkdown && !locked} />

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <FileTree
          tree={detail.tree}
          selectedFile={selectedFile}
          expandedNodes={expandedNodes}
          onSelectFile={selectFile}
          onToggleNode={toggleNode}
          locked={locked}
        />
        <div className="min-w-0 flex-1 overflow-hidden">
          <ContentArea detail={detail} />
        </div>
      </div>
    </div>
  );
}
