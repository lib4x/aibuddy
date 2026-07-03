"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Download, FileText, FileWarning, RefreshCw, type LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import type { ToolComponentProps } from "@zapvol/common";
import type { Artifact, CompleteOutput } from "@zapvol/common/tools/complete.tool";

import { cn } from "@/lib/utils";
import { MessageResponse } from "@/components/ai-elements/message";
import { ToolBarHeader, ToolHeaderFile, ToolRoot, ToolStatusBar } from "@/components/ai-elements/tool-view";
import { MaskScrollArea } from "@/components/ui/mask-scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { useArtifactContent } from "@/hooks/queries/use-task";
import {
  artifactBasename,
  downloadArtifact,
  fetchArtifactObjectUrl,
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

  // 默认选中第一个可预览(markdown / html / image)产物,否则退回第一个 —— 开面板即落在
  // 能看的东西上,而非排在前面的下载回退类型。
  const defaultPath = useMemo(() => {
    const previewable = artifacts.find((a) => previewKind(artifactBasename(a.path)) !== "unsupported");
    return (previewable ?? artifacts[0])?.path ?? null;
  }, [artifacts]);

  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const activePath = selectedPath ?? defaultPath;
  const selected = artifacts.find((a) => a.path === activePath) ?? null;

  // 快捷切换 —— 相邻文件循环跳转(左右到头回绕)。← / → 键 + 头部前后按钮共用一处逻辑。
  const activeIndex = useMemo(() => artifacts.findIndex((a) => a.path === activePath), [artifacts, activePath]);
  const goRelative = useCallback(
    (delta: number) => {
      if (artifacts.length < 2) return;
      const base = activeIndex < 0 ? 0 : activeIndex;
      setSelectedPath(artifacts[(base + delta + artifacts.length) % artifacts.length].path);
    },
    [artifacts, activeIndex],
  );

  const onNavKeyDown = (e: React.KeyboardEvent) => {
    if (artifacts.length < 2) return;
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      goRelative(-1);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      goRelative(1);
    }
  };

  // 键盘 ← / → 挂在预览子树容器上(下方 tabIndex 容器),事件从选中的 chip / 按钮冒泡上来,
  // 故点过 chip 后方向键仍生效;唯一例外是焦点落进 html 预览 iframe(独立文档,事件不外冒)—
  // 此时用前后按钮切换。开面板即聚焦容器,方向键开箱即用。
  const navRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (artifacts.length > 1) navRef.current?.focus({ preventScroll: true });
  }, [artifacts.length]);

  if (artifacts.length === 0) {
    return <ArtifactStatePlaceholder icon={FileText} title={t("workspace.artifact.empty")} />;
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

      <div ref={navRef} tabIndex={-1} onKeyDown={onNavKeyDown} className="flex min-h-0 flex-1 flex-col outline-none">
        {/* Tab 栏 —— 全部文件常驻可见的 chip(单击即切,即命名随机访问);flex-wrap 折行代替
            横向滚动条。顺序翻页(前/后)不在这里,而是叠在下方预览区里(gallery 式)。 */}
        {artifacts.length > 1 && (
          <div className="border-border/40 flex shrink-0 flex-wrap gap-1 border-b px-3 py-2">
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
                    "font-prose flex max-w-[12rem] cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 text-xs transition-colors",
                    isActive
                      ? "border-border bg-accent text-foreground"
                      : "text-muted-foreground hover:bg-accent/50 border-transparent",
                  )}
                >
                  <TabIcon className="size-3 shrink-0" />
                  <span className="truncate">{name}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* 预览区 —— 顺序翻页叠在内容之上(lightbox / 浏览器式):左右边缘 hover 显形的翻页
            箭头 + 底部 i/N 计数。叠层是 ArtifactPreview 的兄弟节点且在其后,故绘制在 iframe
            之上、可点击;箭头外的区域不拦指针(pointer-events-none),iframe / 滚动照常交互。
            hover 命中父容器(含 iframe 子节点)即整组显形。 */}
        <div className="group/preview relative min-h-0 flex-1">
          {selected && taskId && <ArtifactPreview taskId={taskId} artifact={selected} />}

          {artifacts.length > 1 && (
            <div className="pointer-events-none absolute inset-0 opacity-0 transition-opacity group-hover/preview:opacity-100">
              <button
                type="button"
                aria-label={t("workspace.artifact.prevFile")}
                title={t("workspace.artifact.prevFile")}
                onClick={() => goRelative(-1)}
                className="border-border/60 bg-background/80 text-muted-foreground hover:text-foreground pointer-events-auto absolute top-1/2 left-2 flex size-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border shadow-sm backdrop-blur transition-colors"
              >
                <ChevronLeft className="size-4" />
              </button>
              <button
                type="button"
                aria-label={t("workspace.artifact.nextFile")}
                title={t("workspace.artifact.nextFile")}
                onClick={() => goRelative(1)}
                className="border-border/60 bg-background/80 text-muted-foreground hover:text-foreground pointer-events-auto absolute top-1/2 right-2 flex size-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border shadow-sm backdrop-blur transition-colors"
              >
                <ChevronRight className="size-4" />
              </button>
              <span className="border-border/60 bg-background/80 text-muted-foreground text-2xs absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full border px-2 py-0.5 tabular-nums shadow-sm backdrop-blur select-none">
                {(activeIndex < 0 ? 0 : activeIndex) + 1}/{artifacts.length}
              </span>
            </div>
          )}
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

// ── Shared non-content states — 加载骨架 + 终态占位(error / empty / unsupported / 图片失败)──

/**
 * 文档加载骨架 —— 长得像正在渲染的正文:一条标题 + 几段变宽的段落条。占位与最终富文本
 * 共用 `px-4 py-3` 内边距,布局不跳变。宽度全走 Tailwind 标准分数(无 arbitrary 字号/尺寸)。
 */
function DocPreviewSkeleton() {
  const blocks = [
    ["w-full", "w-11/12", "w-full", "w-3/4"],
    ["w-11/12", "w-full", "w-5/6", "w-2/3"],
    ["w-full", "w-4/5"],
  ];
  return (
    <div className="flex flex-col gap-6 px-4 py-3" aria-hidden>
      <Skeleton className="h-6 w-2/5" />
      {blocks.map((lines, i) => (
        <div key={i} className="flex flex-col gap-2.5">
          {lines.map((w, j) => (
            <Skeleton key={j} className={cn("h-3.5", w)} />
          ))}
        </div>
      ))}
    </div>
  );
}

/** 终态小动作按钮(重试 / 下载)—— 边框 ghost 风,与 tab / 切换头同语言。 */
function PlaceholderAction({ icon: Icon, label, onClick }: { icon: LucideIcon; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="border-border/60 text-muted-foreground hover:text-foreground hover:bg-accent/50 flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs transition-colors"
    >
      <Icon className="size-3.5" />
      {label}
    </button>
  );
}

/**
 * 居中终态占位 —— error / empty / unsupported / 图片失败共用一套视觉语法:柔和圆底里的图标 +
 * 标题 + 副文(文件名)+ 可选动作。tone 决定图标色(muted 常规 / destructive 错误)。
 */
function ArtifactStatePlaceholder({
  icon: Icon,
  title,
  subtext,
  tone = "muted",
  children,
}: {
  icon: LucideIcon;
  title: string;
  subtext?: string;
  tone?: "muted" | "destructive";
  children?: React.ReactNode;
}) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
      <div
        className={cn(
          "flex size-12 items-center justify-center rounded-full",
          tone === "destructive" ? "bg-destructive/10 text-destructive/70" : "bg-muted text-muted-foreground/50",
        )}
      >
        <Icon className="size-6" />
      </div>
      <div className="flex flex-col gap-1">
        <div className="text-foreground/80 text-sm">{title}</div>
        {subtext && <div className="text-muted-foreground/60 text-2xs font-mono break-all">{subtext}</div>}
      </div>
      {children && <div className="mt-1 flex items-center gap-2">{children}</div>}
    </div>
  );
}

// ── Preview pane — 按 previewKind 派发:image / 富文档(md·html,可切 preview/source)/ 未支持回退 ──

function ArtifactPreview({ taskId, artifact }: { taskId: string; artifact: Artifact }) {
  const { t } = useTranslation("task");
  const name = artifactBasename(artifact.path);
  const kind = previewKind(name);

  if (kind === "image") {
    return <ArtifactImagePreview taskId={taskId} artifact={artifact} />;
  }

  if (kind === "unsupported") {
    return (
      <ArtifactStatePlaceholder icon={FileText} title={t("workspace.artifact.unsupported")} subtext={name}>
        <PlaceholderAction
          icon={Download}
          label={t("workspace.artifact.download")}
          onClick={() => {
            void downloadArtifact(taskId, artifact.path, name).catch(() =>
              toast.error(t("workspace.artifact.downloadFailed")),
            );
          }}
        />
      </ArtifactStatePlaceholder>
    );
  }

  // markdown | html —— 均为文本拉取,共享 preview/source 切换头;preview 态各自渲染。
  return <ArtifactDocPreview taskId={taskId} artifact={artifact} kind={kind} />;
}

/** preview / source 两态分段切换 —— markdown 与 html 预览共用。 */
function ViewModeToggle({
  mode,
  onChange,
}: {
  mode: "preview" | "source";
  onChange: (mode: "preview" | "source") => void;
}) {
  const { t } = useTranslation("task");
  return (
    <div className="bg-secondary flex gap-0.5 rounded-md p-0.5 text-xs select-none">
      {(["preview", "source"] as const).map((m) => (
        <button
          key={m}
          type="button"
          onClick={() => onChange(m)}
          className={cn(
            "cursor-pointer rounded px-2 py-0.5 transition-colors",
            mode === m ? "bg-popover text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {t(`workspace.artifact.viewMode.${m}`)}
        </button>
      ))}
    </div>
  );
}

/**
 * 文本类交付物预览(markdown / html)—— 拉取文本 + preview/source 切换。
 * - markdown:preview → MessageResponse 富文本(带内边距,走 MaskScrollArea 滚动)。
 * - html:preview → 满幅沙箱 iframe(srcDoc)的浏览器式渲染。`sandbox="allow-scripts"`
 *   不含 allow-same-origin —— 内容跑在 opaque origin,脚本可执行(交互式仪表盘正常),但
 *   拿不到 app 的会话 / cookie / localStorage;iframe 自带滚动,无需 MaskScrollArea。
 *   (残留风险:脚本仍可对外发请求;真要封死需给内容加 CSP,当前不做。)
 * source 态两者一致:<pre> 原文。截断提示上移为切换头下的独立条 —— 满幅 iframe 无处安放
 * 正文内的尾注,统一到头下反而 md/html 一致。
 */
function ArtifactDocPreview({
  taskId,
  artifact,
  kind,
}: {
  taskId: string;
  artifact: Artifact;
  kind: "markdown" | "html";
}) {
  const { t } = useTranslation("task");
  const name = artifactBasename(artifact.path);
  const [viewMode, setViewMode] = useState<"preview" | "source">("preview");
  const { data, isLoading, isError, refetch } = useArtifactContent(taskId, artifact.path);

  const htmlPreview = kind === "html" && viewMode === "preview";

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center justify-end px-3 py-1.5">
        <ViewModeToggle mode={viewMode} onChange={setViewMode} />
      </div>

      {data?.truncated && (
        <div className="text-muted-foreground/60 text-2xs border-border/40 shrink-0 border-b px-4 py-1">
          {t("workspace.artifact.truncated")}
        </div>
      )}

      {isLoading ? (
        <MaskScrollArea className="min-h-0 flex-1">
          <DocPreviewSkeleton />
        </MaskScrollArea>
      ) : isError ? (
        <ArtifactStatePlaceholder
          icon={FileWarning}
          tone="destructive"
          title={t("workspace.artifact.loadFailed")}
          subtext={name}
        >
          <PlaceholderAction icon={RefreshCw} label={t("workspace.artifact.retry")} onClick={() => void refetch()} />
          <PlaceholderAction
            icon={Download}
            label={t("workspace.artifact.download")}
            onClick={() => {
              void downloadArtifact(taskId, artifact.path, name).catch(() =>
                toast.error(t("workspace.artifact.downloadFailed")),
              );
            }}
          />
        </ArtifactStatePlaceholder>
      ) : data ? (
        htmlPreview ? (
          <iframe
            title={name}
            sandbox="allow-scripts"
            srcDoc={data.content}
            className="min-h-0 flex-1 border-0 bg-white"
          />
        ) : (
          <MaskScrollArea className="min-h-0 flex-1">
            <div className="px-4 py-3">
              {viewMode === "preview" ? (
                <MessageResponse className="text-sm">{data.content}</MessageResponse>
              ) : (
                <pre className="text-foreground/80 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap">
                  {data.content}
                </pre>
              )}
            </div>
          </MaskScrollArea>
        )
      ) : null}
    </div>
  );
}

// ── Image preview — 拉取二进制生成 object URL,居中 <img> 展示。web-only(同下载) ──

/** 加载 artifact 图片为 object URL,卸载 / 切换文件时释放。web-only。 */
function useArtifactImageUrl(taskId: string, path: string) {
  const [url, setUrl] = useState<string | null>(null);
  const [isError, setIsError] = useState(false);

  useEffect(() => {
    let objectUrl: string | null = null;
    let cancelled = false;
    setUrl(null);
    setIsError(false);

    fetchArtifactObjectUrl(taskId, path)
      .then((u) => {
        if (cancelled) {
          URL.revokeObjectURL(u);
          return;
        }
        objectUrl = u;
        setUrl(u);
      })
      .catch(() => {
        if (!cancelled) setIsError(true);
      });

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [taskId, path]);

  return { url, isError };
}

function ArtifactImagePreview({ taskId, artifact }: { taskId: string; artifact: Artifact }) {
  const { t } = useTranslation("task");
  const name = artifactBasename(artifact.path);
  const { url, isError } = useArtifactImageUrl(taskId, artifact.path);

  if (isError) {
    return (
      <ArtifactStatePlaceholder
        icon={FileWarning}
        tone="destructive"
        title={t("workspace.artifact.loadFailed")}
        subtext={name}
      >
        <PlaceholderAction
          icon={Download}
          label={t("workspace.artifact.download")}
          onClick={() => {
            void downloadArtifact(taskId, artifact.path, name).catch(() =>
              toast.error(t("workspace.artifact.downloadFailed")),
            );
          }}
        />
      </ArtifactStatePlaceholder>
    );
  }

  return (
    <MaskScrollArea className="h-full min-h-0">
      <div className="flex min-h-full items-center justify-center p-4">
        {url ? (
          <img src={url} alt={name} className="max-w-full rounded-md object-contain shadow-sm" />
        ) : (
          // 加载态 —— 居中骨架矩形,占位图片框,与文档骨架同语言。
          <Skeleton className="h-48 w-72 max-w-full rounded-md" />
        )}
      </div>
    </MaskScrollArea>
  );
}
