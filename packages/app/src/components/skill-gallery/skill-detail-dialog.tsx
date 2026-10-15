import { useEffect, useState, type ReactNode } from "react";
import { ArrowLeft, FileText, X } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { SkillDetail } from "@aibuddy/common";

import { humanizeSkillName } from "@/lib/skill-category";
import { skillDisplayName, skillSummary } from "@/lib/skill-presentation";
import { DetailSkeleton, FileTree, ViewModeToggle, type SkillViewMode } from "@/components/skill-viewer";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";

import { SkillCover } from "./skill-list-item";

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
  const { t, i18n } = useTranslation("toolkit");
  const [showFiles, setShowFiles] = useState(false);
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
    setShowFiles(false);
  }, [name, detail?.source, open]);

  const toggleNode = (path: string) =>
    setExpandedNodes((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });

  const locked = detail ? !detail.accessible : false;
  const isViewingMarkdown = !selectedFile || selectedFile === "SKILL.md" || selectedFile.endsWith(".md");
  const closeButton = (
    <DialogClose asChild>
      <Button
        variant="ghost"
        size="icon-sm"
        className="text-muted-foreground transition-colors duration-150 motion-reduce:transition-none"
        aria-label={t("skills.catalog.close")}
      >
        <X className="size-4" />
      </Button>
    </DialogClose>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="flex h-[82vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-4xl [&_button]:rounded-sm"
      >
        {(isLoading || !detail) && <div className="absolute top-3 right-5 z-10">{closeButton}</div>}
        {isLoading ? (
          <>
            <DialogHeader className="sr-only">
              <DialogTitle>{name ? humanizeSkillName(name) : ""}</DialogTitle>
              <DialogDescription>{t("skills.catalog.details")}</DialogDescription>
            </DialogHeader>
            <DetailSkeleton />
          </>
        ) : !detail ? (
          <>
            <DialogHeader className="sr-only">
              <DialogTitle>{name ? humanizeSkillName(name) : ""}</DialogTitle>
              <DialogDescription>{t("skills.catalog.details")}</DialogDescription>
            </DialogHeader>
            <div className="text-muted-foreground flex flex-1 items-center justify-center p-8 text-sm">
              {emptyLabel}
            </div>
          </>
        ) : (
          <>
            {showFiles ? (
              <>
                <DialogHeader className="shrink-0 flex-row items-center gap-3 border-b px-5 py-3 text-left">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => setShowFiles(false)}
                    aria-label={t("skills.catalog.back")}
                  >
                    <ArrowLeft className="size-4" />
                  </Button>
                  <div className="min-w-0 flex-1">
                    <DialogTitle className="truncate text-base">{t("skills.catalog.detailTitle")}</DialogTitle>
                    <DialogDescription className="sr-only">{detail.description}</DialogDescription>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {isViewingMarkdown && !locked && <ViewModeToggle value={viewMode} onChange={setViewMode} />}
                    {closeButton}
                  </div>
                </DialogHeader>

                <div className="flex min-h-0 flex-1 flex-col overflow-hidden sm:flex-row">
                  <div className="h-36 shrink-0 border-b sm:h-full sm:border-r sm:border-b-0 [&>div]:w-full sm:[&>div]:w-56">
                    <FileTree
                      tree={detail.tree}
                      selectedFile={selectedFile}
                      expandedNodes={expandedNodes}
                      onSelectFile={(path) => setSelectedFile(path || null)}
                      onToggleNode={toggleNode}
                      locked={locked}
                    />
                  </div>
                  <div className="min-w-0 flex-1 overflow-hidden">{renderContent({ selectedFile, viewMode })}</div>
                </div>
              </>
            ) : (
              <>
                <DialogHeader className="shrink-0 flex-row items-center gap-3 border-b px-5 py-3 text-left">
                  <div className="min-w-0 flex-1">
                    <DialogTitle className="truncate text-base" title={skillDisplayName(detail, i18n.language)}>
                      {skillDisplayName(detail, i18n.language)}
                    </DialogTitle>
                    <DialogDescription className="sr-only">{skillSummary(detail, i18n.language)}</DialogDescription>
                  </div>
                  {closeButton}
                </DialogHeader>
                <ScrollArea className="min-h-0 flex-1">
                  <div className="px-6 py-5 sm:px-8 sm:py-6">
                    <div className="flex items-start gap-6 sm:gap-8">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap gap-2">
                          {detail.category?.map((c) => (
                            <span key={c} className="bg-muted text-muted-foreground rounded-full px-2 py-1 text-xs">
                              {t(`skills.categories.${c}`)}
                            </span>
                          ))}
                        </div>
                        <div className="text-muted-foreground mt-3 flex flex-wrap gap-x-3 gap-y-1 text-xs">
                          <span>
                            {detail.publisher ||
                              t(detail.source === "user" ? "skills.sourceMine" : "skills.sourceSystem")}
                          </span>
                          {detail.updatedAt && Number.isFinite(Date.parse(detail.updatedAt)) && (
                            <span>
                              {t("skills.catalog.updated", {
                                date: new Date(detail.updatedAt).toLocaleDateString(i18n.language),
                              })}
                            </span>
                          )}
                          {detail.usageCount != null && (
                            <span>{t("skills.usageCount", { count: detail.usageCount })}</span>
                          )}
                        </div>
                        <p className="text-foreground mt-4 text-sm leading-relaxed whitespace-pre-wrap">
                          {skillSummary(detail, i18n.language)}
                        </p>
                        <div className="mt-4 flex flex-wrap items-center gap-2">
                          {controls}
                          <Button
                            size="sm"
                            variant="outline"
                            className="has-[>svg]:px-3"
                            onClick={() => setShowFiles(true)}
                          >
                            <FileText className="size-3.5" />
                            {t("skills.catalog.details")}
                          </Button>
                        </div>
                      </div>
                      <SkillCover skill={detail} className="mt-2 hidden w-32 shrink-0 sm:flex" />
                    </div>
                    {promptStrip}
                  </div>
                </ScrollArea>
              </>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
