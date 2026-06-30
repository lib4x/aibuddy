"use client";

import { useMemo, useState } from "react";
import { Download, FileText } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import type { ToolComponentProps } from "@zapvol/common";
import type { Artifact, CompleteOutput } from "@zapvol/common/tools/complete.tool";

import { cn } from "@/lib/utils";
import { MessageResponse } from "@/components/ai-elements/message";
import { ToolBarHeader, ToolHeaderFile, ToolRoot, ToolStatusBar } from "@/components/ai-elements/tool-view";
import { MaskScrollArea } from "@/components/ui/mask-scroll-area";
import { useArtifactContent } from "@/hooks/queries/use-task";
import {
  artifactBasename,
  downloadArtifact,
  fileTypeIcon,
  formatArtifactSize,
  previewKind,
  stripSandboxRoot,
} from "@/tools/components/artifact-utils";

/**
 * Complete 交付物预览面板 —— workspace 右栏(`expand: "panel"`)。
 *
 * Master-detail:多产物时顶部一条文件标签栏切换,主体按 previewKind 派发渲染。
 * 当前 markdown 走 Streamdown 富文本预览(复用聊天流的 MessageResponse)+ 源码切换;
 * 其余类型回退到下载卡。选中态由面板自管(无需全局 store)—— 聊天流里点击 complete
 * 卡片只负责打开面板(message-part 的 panel-expand 包装),选哪个文件在面板内决定。
 */
export const CompleteArtifactPanel = ({ part }: ToolComponentProps) => {
  const { t } = useTranslation("task");
  const output = part.state === "output-available" ? (part.output as CompleteOutput | undefined) : undefined;
  const artifacts = output?.artifacts ?? [];
  const taskId = output?.taskId;

  // 默认选中第一个可预览(markdown)产物,否则退回第一个。
  const defaultPath = useMemo(() => {
    const md = artifacts.find((a) => previewKind(artifactBasename(a.path)) === "markdown");
    return (md ?? artifacts[0])?.path ?? null;
  }, [artifacts]);

  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const activePath = selectedPath ?? defaultPath;
  const selected = artifacts.find((a) => a.path === activePath) ?? null;

  if (artifacts.length === 0) {
    return (
      <div className="text-muted-foreground/70 flex h-full items-center justify-center px-6 text-center text-xs">
        {t("workspace.artifact.empty")}
      </div>
    );
  }

  return (
    <ToolRoot>
      {/* 选中文件以 OS 文件窗口风投射到 workspace header 槽位(panel 模式下自动 portal)。
          路径剥掉沙箱根做展示,完整原始路径留在 hover title。 */}
      <ToolBarHeader state={part.state}>
        <ToolHeaderFile
          path={selected ? stripSandboxRoot(selected.path) : undefined}
          title={selected?.path}
          icon={fileTypeIcon(selected ? artifactBasename(selected.path) : "")}
        />
      </ToolBarHeader>

      <div className="flex min-h-0 flex-1 flex-col">
        {artifacts.length > 1 && (
          <div className="border-border/40 flex shrink-0 gap-1 overflow-x-auto border-b px-3 py-2">
            {artifacts.map((a) => {
              const name = artifactBasename(a.path);
              const isActive = a.path === activePath;
              const TabIcon = fileTypeIcon(name);
              return (
                <button
                  key={a.path}
                  type="button"
                  onClick={() => setSelectedPath(a.path)}
                  title={a.path}
                  className={cn(
                    "flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 font-mono text-xs transition-colors",
                    isActive ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent/50",
                  )}
                >
                  <TabIcon className="size-3 shrink-0" />
                  <span className="max-w-[12rem] truncate">{name}</span>
                </button>
              );
            })}
          </div>
        )}

        <div className="min-h-0 flex-1">
          {selected && taskId && <ArtifactPreview taskId={taskId} artifact={selected} />}
        </div>
      </div>

      {/* size · modified · 下载,投射到 workspace footer 槽位。 */}
      <ToolStatusBar>
        {selected && (
          <>
            <span>{formatArtifactSize(selected.size)}</span>
            {selected.modifiedAt != null && (
              <span>
                {new Date(selected.modifiedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}
              </span>
            )}
            {taskId && (
              <button
                type="button"
                className="hover:text-foreground ml-auto flex cursor-pointer items-center gap-1 transition-colors"
                onClick={() => {
                  void downloadArtifact(taskId, selected.path, artifactBasename(selected.path)).catch(() =>
                    toast.error(t("workspace.artifact.downloadFailed")),
                  );
                }}
              >
                <Download className="size-3" />
                {t("workspace.artifact.download")}
              </button>
            )}
          </>
        )}
      </ToolStatusBar>
    </ToolRoot>
  );
};

// ── Preview pane — md 富文本(preview/source 切换)或未支持类型的下载回退 ──

function ArtifactPreview({ taskId, artifact }: { taskId: string; artifact: Artifact }) {
  const { t } = useTranslation("task");
  const name = artifactBasename(artifact.path);
  const kind = previewKind(name);
  const [viewMode, setViewMode] = useState<"preview" | "source">("preview");

  // 仅 markdown 拉取文本内容;未支持类型不发请求(path 传 null → 查询禁用)。
  const { data, isLoading, isError } = useArtifactContent(taskId, kind === "markdown" ? artifact.path : null);

  if (kind === "unsupported") {
    return (
      <div className="text-muted-foreground flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
        <FileText className="size-8 opacity-20" />
        <div className="text-sm">{t("workspace.artifact.unsupported")}</div>
        <div className="text-2xs opacity-70">{name}</div>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center justify-end px-3 py-1.5">
        <div className="bg-secondary flex gap-0.5 rounded-md p-0.5 text-xs select-none">
          {(["preview", "source"] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setViewMode(m)}
              className={cn(
                "cursor-pointer rounded px-2 py-0.5 transition-colors",
                viewMode === m ? "bg-popover text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t(`workspace.artifact.viewMode.${m}`)}
            </button>
          ))}
        </div>
      </div>

      <MaskScrollArea className="min-h-0 flex-1">
        <div className="px-4 py-3">
          {isLoading ? (
            <div className="text-muted-foreground/70 text-xs">{t("workspace.artifact.loading")}</div>
          ) : isError ? (
            <div className="text-destructive text-xs">{t("workspace.artifact.loadFailed")}</div>
          ) : data ? (
            <>
              {viewMode === "preview" ? (
                <MessageResponse className="text-sm">{data.content}</MessageResponse>
              ) : (
                <pre className="text-foreground/80 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap">
                  {data.content}
                </pre>
              )}
              {data.truncated && (
                <div className="text-muted-foreground/60 text-2xs mt-3 border-t pt-2">
                  {t("workspace.artifact.truncated")}
                </div>
              )}
            </>
          ) : null}
        </div>
      </MaskScrollArea>
    </div>
  );
}
