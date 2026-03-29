import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  Code,
  Eye,
  FileText,
  Folder,
  FolderOpen,
  Lock,
  Sparkle,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import type { SkillDetail, SkillTreeNode } from "@zapvol/common";

import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { useSkillDetail, useSkillFile, useToggleSkill } from "@/hooks/queries/use-skill";

import { useSkillStore } from "../store/skill-store";
import { SkillContentViewer } from "./skill-content-viewer";

// ============================================================================
// View mode toggle
// ============================================================================

function ViewModeToggle() {
  const { t } = useTranslation("toolkit");
  const { viewMode, setViewMode } = useSkillStore();
  return (
    <div className="bg-muted/60 flex items-center gap-0.5 rounded-md p-0.5">
      <button
        className={cn(
          "rounded px-1.5 py-0.5 transition-colors",
          viewMode === "preview"
            ? "bg-background text-foreground shadow-sm"
            : "text-muted-foreground hover:text-foreground",
        )}
        onClick={() => setViewMode("preview")}
        title={t("skills.preview")}
      >
        <Eye className="size-3.5" />
      </button>
      <button
        className={cn(
          "rounded px-1.5 py-0.5 transition-colors",
          viewMode === "source"
            ? "bg-background text-foreground shadow-sm"
            : "text-muted-foreground hover:text-foreground",
        )}
        onClick={() => setViewMode("source")}
        title={t("skills.source")}
      >
        <Code className="size-3.5" />
      </button>
    </div>
  );
}

// ============================================================================
// Empty & Loading
// ============================================================================

function EmptyState() {
  const { t } = useTranslation("toolkit");
  return (
    <div className="flex h-full items-center justify-center">
      <div className="text-muted-foreground text-center">
        <BookOpen className="mx-auto mb-3 size-10 opacity-20" />
        <p className="text-sm">{t("skills.selectSkill")}</p>
      </div>
    </div>
  );
}

function DetailSkeleton() {
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-11 items-center px-4">
        <Skeleton className="h-5 w-32" />
      </div>
      <div className="flex flex-1">
        <div className="w-56 space-y-1.5 p-3">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-6 w-full" />
          ))}
        </div>
        <div className="flex-1 p-6">
          <Skeleton className="h-4 w-full" />
          <Skeleton className="mt-2 h-4 w-5/6" />
          <Skeleton className="mt-2 h-4 w-4/6" />
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// Top bar
// ============================================================================

function TopBar({ detail, showViewToggle }: { detail: SkillDetail; showViewToggle: boolean }) {
  const { t } = useTranslation("toolkit");
  const toggleMutation = useToggleSkill();

  const handleToggle = (checked: boolean) => {
    toggleMutation.mutate({ name: detail.name, source: detail.source, enabled: checked });
  };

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

        {showViewToggle && <ViewModeToggle />}

        {detail.accessible ? (
          <Switch checked={detail.enabled} onCheckedChange={handleToggle} disabled={toggleMutation.isPending} />
        ) : (
          <Badge variant="outline" className="shrink-0 gap-1 text-xs font-normal">
            <Lock className="size-3" />
            {t("skills.upgrade")}
          </Badge>
        )}
      </div>
    </div>
  );
}

// ============================================================================
// File tree
// ============================================================================

const PREVIEWABLE_EXTENSIONS = new Set([
  ".md",
  ".txt",
  ".json",
  ".yaml",
  ".yml",
  ".toml",
  ".ts",
  ".js",
  ".tsx",
  ".jsx",
  ".py",
  ".sh",
  ".bash",
  ".css",
  ".html",
  ".xml",
  ".csv",
  ".sql",
  ".graphql",
  ".env",
  ".gitignore",
  ".editorconfig",
]);

const PREVIEWABLE_NAMES = new Set(["LICENSE", "README", "Makefile", "Dockerfile", "Procfile"]);

function isPreviewable(fileName: string): boolean {
  if (PREVIEWABLE_NAMES.has(fileName)) return true;
  const dotIndex = fileName.lastIndexOf(".");
  if (dotIndex === -1) return false;
  return PREVIEWABLE_EXTENSIONS.has(fileName.slice(dotIndex).toLowerCase());
}

function FileTreeNode({ node, depth = 0, locked }: { node: SkillTreeNode; depth?: number; locked: boolean }) {
  const { expandedNodes, toggleNode, selectedFile, selectFile } = useSkillStore();
  const isDir = node.type === "directory";
  const isExpanded = expandedNodes.has(node.path);
  const isActive = !isDir && selectedFile === node.path;
  const isSkillMd = node.name === "SKILL.md" && depth === 0;
  const canInteract = locked ? isSkillMd : isDir || isPreviewable(node.name);

  const handleClick = () => {
    if (!canInteract) return;
    if (isDir) {
      toggleNode(node.path);
    } else {
      selectFile(node.path);
    }
  };

  return (
    <div>
      <button
        className={cn(
          "flex w-full items-center gap-1 rounded-md py-[3px] text-left text-[13px] transition-colors",
          !canInteract && "cursor-default opacity-30",
          isActive ? "bg-accent text-accent-foreground" : canInteract && "hover:bg-accent/50",
        )}
        style={{ paddingLeft: `${depth * 12 + 8}px`, paddingRight: 8 }}
        onClick={handleClick}
      >
        {isDir ? (
          isExpanded ? (
            <ChevronDown className="text-muted-foreground size-3.5 shrink-0" />
          ) : (
            <ChevronRight className="text-muted-foreground size-3.5 shrink-0" />
          )
        ) : locked && !isSkillMd ? (
          <Lock className="text-muted-foreground size-3 shrink-0" />
        ) : (
          <span className="size-3.5 shrink-0" />
        )}
        {(() => {
          const IconComp = isDir ? (isExpanded ? FolderOpen : Folder) : isSkillMd ? Sparkle : FileText;
          return (
            <IconComp
              className={cn(
                "size-3.5 shrink-0",
                isDir ? "text-amber-500" : isSkillMd ? "text-amber-500" : "text-muted-foreground",
              )}
            />
          );
        })()}
        <span className="truncate">{node.name}</span>
      </button>
      {isDir &&
        isExpanded &&
        node.children?.map((child) => <FileTreeNode key={child.path} node={child} depth={depth + 1} locked={locked} />)}
    </div>
  );
}

function FileTreePane({ tree, locked }: { tree: SkillTreeNode[]; locked: boolean }) {
  return (
    <div className="flex h-full w-56 shrink-0 flex-col">
      <ScrollArea className="min-h-0 flex-1">
        <div className="px-2 py-2">
          {tree.map((node) => (
            <FileTreeNode key={node.path} node={node} locked={locked} />
          ))}
        </div>
      </ScrollArea>
    </div>
  );
}

// ============================================================================
// SKILL.md view
// ============================================================================

function SkillMdView({ detail }: { detail: SkillDetail }) {
  const { viewMode } = useSkillStore();

  return (
    <ScrollAreaShadow className="h-full" enableEndShadow={false} shadowSize={24}>
      <div className="p-6">
        <p className="text-muted-foreground text-sm leading-relaxed">{detail.descriptionZh || detail.description}</p>
        <div className="mt-6">
          <SkillContentViewer content={detail.content} viewMode={viewMode} />
        </div>
      </div>
    </ScrollAreaShadow>
  );
}

// ============================================================================
// Generic file content
// ============================================================================

function FileContent() {
  const { t } = useTranslation("toolkit");
  const { selectedSkill, selectedFile, viewMode } = useSkillStore();
  const { data, isLoading } = useSkillFile(selectedSkill?.name ?? null, selectedSkill?.source, selectedFile);

  if (!selectedFile) return null;

  const fileName = selectedFile.split("/").pop() ?? selectedFile;
  const isMarkdown = fileName.endsWith(".md");

  return (
    <ScrollAreaShadow className="h-full" enableEndShadow={false} shadowSize={24}>
      <div className="p-6">
        {isLoading ? (
          <div className="space-y-2">
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-5/6" />
            <Skeleton className="h-4 w-4/6" />
          </div>
        ) : data?.content ? (
          isMarkdown ? (
            <SkillContentViewer content={data.content} viewMode={viewMode} />
          ) : (
            <pre className="text-foreground/80 font-mono text-[13px] leading-relaxed break-words whitespace-pre-wrap">
              {data.content}
            </pre>
          )
        ) : (
          <p className="text-muted-foreground text-sm">{t("skills.unableToLoad")}</p>
        )}
      </div>
    </ScrollAreaShadow>
  );
}

// ============================================================================
// Content router
// ============================================================================

function ContentPane({ detail }: { detail: SkillDetail }) {
  const { selectedFile } = useSkillStore();

  if (!selectedFile || selectedFile === "SKILL.md") {
    return <SkillMdView detail={detail} />;
  }

  return <FileContent />;
}

// ============================================================================
// Main
// ============================================================================

export function SkillDetailPanel() {
  const { selectedSkill, selectedFile } = useSkillStore();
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
        <FileTreePane tree={detail.tree} locked={locked} />
        <div className="min-w-0 flex-1 overflow-hidden">
          <ContentPane detail={detail} />
        </div>
      </div>
    </div>
  );
}
