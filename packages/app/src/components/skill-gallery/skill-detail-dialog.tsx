import { useEffect, useState, type ReactNode } from "react";

import type { SkillDetail } from "@aibuddy/common";

import { humanizeSkillName, skillCoverMeta } from "@/lib/skill-category";
import { cn } from "@/lib/utils";
import { DetailSkeleton, FileTree, ViewModeToggle, type SkillViewMode } from "@/components/skill-viewer";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export interface SkillDetailDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  detail: SkillDetail | undefined;
  isLoading?: boolean;
  /** Domain-specific header buttons (enable/publish switch, delete, badges). */
  controls?: ReactNode;
  /** Optional strip below the header (e.g. example-prompt starters). */
  promptStrip?: ReactNode;
  /** Shown when the fetch settles with no detail (e.g. a 404) instead of a
   *  perpetual skeleton. */
  emptyLabel?: ReactNode;
  /** Render the content pane for the current file — the caller owns the
   *  data-source-specific file fetch (user vs admin endpoint). */
  renderContent: (args: { selectedFile: string | null; viewMode: SkillViewMode }) => ReactNode;
}

/**
 * Shared skill-detail modal shell. Owns the Dialog chrome, header layout, and
 * file-tree navigation state (selected file / expansion / view mode) — reused
 * verbatim by the end-user library and the admin manager. Everything that
 * differs (header controls, an optional prompt strip, the file-content fetch)
 * is injected, so neither caller re-implements the tree + viewer plumbing.
 */
export function SkillDetailDialog({
  open,
  onOpenChange,
  detail,
  isLoading,
  controls,
  promptStrip,
  emptyLabel,
  renderContent,
}: SkillDetailDialogProps) {
  const [selectedFile, setSelectedFile] = useState<string | null>("SKILL.md");
  const [expandedNodes, setExpandedNodes] = useState<Set<string>>(new Set());
  const [viewMode, setViewMode] = useState<SkillViewMode>("preview");

  // Reset navigation when the opened skill changes so file/expansion/view mode
  // don't leak from the previously viewed skill.
  const name = detail?.name;
  useEffect(() => {
    setSelectedFile("SKILL.md");
    setExpandedNodes(new Set());
    setViewMode("preview");
  }, [name]);

  const toggleNode = (path: string) =>
    setExpandedNodes((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });

  const locked = detail ? !detail.accessible : false;
  const isViewingMarkdown = !selectedFile || selectedFile === "SKILL.md" || selectedFile.endsWith(".md");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[82vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-4xl">
        {isLoading ? (
          <>
            <DialogHeader className="sr-only">
              <DialogTitle>{name ? humanizeSkillName(name) : ""}</DialogTitle>
              <DialogDescription>Skill detail</DialogDescription>
            </DialogHeader>
            <DetailSkeleton />
          </>
        ) : !detail ? (
          <>
            <DialogHeader className="sr-only">
              <DialogTitle>{name ? humanizeSkillName(name) : ""}</DialogTitle>
              <DialogDescription>Skill detail</DialogDescription>
            </DialogHeader>
            <div className="text-muted-foreground flex flex-1 items-center justify-center p-8 text-sm">
              {emptyLabel}
            </div>
          </>
        ) : (
          <>
            <DialogHeader className="flex-row items-center gap-3 border-b px-5 py-3.5 pr-12 text-left">
              <CategoryTile detail={detail} />
              <div className="min-w-0 flex-1">
                <DialogTitle className="truncate text-base">{humanizeSkillName(detail.name)}</DialogTitle>
                <DialogDescription className="sr-only">{detail.description}</DialogDescription>
              </div>
              <div className="flex shrink-0 items-center gap-2.5">
                {isViewingMarkdown && !locked && <ViewModeToggle value={viewMode} onChange={setViewMode} />}
                {controls}
              </div>
            </DialogHeader>

            {promptStrip}

            <div className="flex min-h-0 flex-1 overflow-hidden">
              <FileTree
                tree={detail.tree}
                selectedFile={selectedFile}
                expandedNodes={expandedNodes}
                onSelectFile={(path) => setSelectedFile(path || null)}
                onToggleNode={toggleNode}
                locked={locked}
              />
              <div className="min-w-0 flex-1 overflow-hidden">{renderContent({ selectedFile, viewMode })}</div>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function CategoryTile({ detail }: { detail: SkillDetail }) {
  const meta = skillCoverMeta(detail.category?.[0]);
  const Icon = meta.icon;
  return (
    <span className="bg-muted grid size-8 shrink-0 place-items-center rounded-md">
      <Icon className={cn("size-4", meta.tint)} />
    </span>
  );
}
