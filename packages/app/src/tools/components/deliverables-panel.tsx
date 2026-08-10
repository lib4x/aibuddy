"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, ExternalLink, FileText, X } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { Delivery, DeliveryArtifactListItem } from "@aibuddy/common";

import { cn } from "@/lib/utils";
import { MaskScrollArea } from "@/components/ui/mask-scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { useDeliverables, useDeliveries } from "@/hooks/queries/use-deliverables";
import { useDeliverablesPanel, useToolActions } from "@/stores/tool-store";
import { ArtifactPreview, DownloadLink, Placeholder } from "@/tools/components/artifact-preview";
import { artifactBasename, fileTypeIcon, formatArtifactSize, previewKind } from "@/tools/components/artifact-utils";

/**
 * 成果面板 —— 任务级交付物视图,store 驱动(useDeliverablesPanel),占 workspace 分栏。
 * 单一身份、恒为整任务范围:两态总览(度量 + 按交付分组的清单)⇄ 预览(单文件铺满 + 前后翻)。
 * 数据源是持久交付库(与 /deliverables 同源),沙箱回收后仍可读。入口只影响落点(总览 / 某文件预览),
 * 不再有"本次交付"单次范围。
 *
 * 内容渲染器(图片 / md / html / 下载回退)抽到 tools/components/artifact-preview.tsx,与全局
 * /deliverables 页的全框预览 sheet 共用。
 */
export function DeliverablesPanel() {
  const state = useDeliverablesPanel();
  const { data: allArtifacts = [], isLoading } = useDeliverables(state?.taskId);
  const { data: deliveries = [] } = useDeliveries(state?.taskId);

  // Single identity: always the whole task's deliverables. Entry points differ only in
  // landing spot (overview vs. a specific file's preview), not in scope.
  const scoped = allArtifacts;

  if (!state) return null;

  if (state.previewPath) {
    return <PreviewView state={state} scoped={scoped} deliveries={deliveries} />;
  }
  return <OverviewView state={state} scoped={scoped} deliveries={deliveries} isLoading={isLoading} />;
}

// ── Header bits ─────────────────────────────────────────────────────────────

function PanelHead({ children }: { children: React.ReactNode }) {
  return <div className="border-border/60 flex h-12 shrink-0 items-center gap-2 border-b pr-2 pl-4">{children}</div>;
}
function IconBtn({ label, onClick, children }: { label: string; onClick?: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="text-muted-foreground hover:text-foreground hover:bg-muted flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md transition-colors"
    >
      {children}
    </button>
  );
}

// ── Overview ────────────────────────────────────────────────────────────────

interface ViewProps {
  state: { taskId: string; previewPath: string | null };
  scoped: DeliveryArtifactListItem[];
  deliveries: Delivery[];
}

function OverviewView({ scoped, deliveries, isLoading }: ViewProps & { isLoading: boolean }) {
  const { t } = useTranslation("task");
  const { closeDeliverables, setDeliverablesPreview } = useToolActions();

  // Paths delivered in more than one event -> "updated" (re-delivered; only latest is listed).
  const redelivered = useMemo(() => {
    const count = new Map<string, number>();
    for (const d of deliveries) for (const p of d.paths) count.set(p, (count.get(p) ?? 0) + 1);
    return new Set([...count].filter(([, n]) => n > 1).map(([p]) => p));
  }, [deliveries]);

  // Group artifacts under their latest delivery event, reverse-chronological.
  const groups = useMemo(() => {
    const byId = new Map<string, DeliveryArtifactListItem[]>();
    for (const a of scoped) {
      const arr = byId.get(a.lastDeliveryId) ?? [];
      arr.push(a);
      byId.set(a.lastDeliveryId, arr);
    }
    return deliveries.map((d) => ({ delivery: d, files: byId.get(d.id) ?? [] })).filter((g) => g.files.length > 0);
  }, [scoped, deliveries]);

  // Files not under any delivery group (deliveries still loading / event missing) — shown flat.
  const ungrouped = useMemo(() => {
    const placed = new Set(groups.flatMap((g) => g.files.map((f) => f.path)));
    return scoped.filter((a) => !placed.has(a.path));
  }, [groups, scoped]);

  const totalSize = useMemo(() => scoped.reduce((s, a) => s + a.size, 0), [scoped]);

  const row = (a: DeliveryArtifactListItem) => (
    <button
      key={a.path}
      type="button"
      onClick={() => setDeliverablesPreview(a.path)}
      className="bg-muted/50 hover:bg-muted flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2 py-2 text-left transition-colors"
    >
      <FileThumb name={a.path} />
      <span className="text-foreground min-w-0 flex-1 truncate text-sm font-medium">{artifactBasename(a.path)}</span>
      <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
        {formatArtifactSize(a.size)}
        {redelivered.has(a.path) && (
          <span className="text-primary ml-1.5 font-semibold">{t("workspace.artifact.updated")}</span>
        )}
      </span>
    </button>
  );

  return (
    <div className="flex h-full w-full flex-col overflow-hidden">
      <PanelHead>
        <span className="flex items-center gap-2 text-sm font-semibold">
          <span className="size-1.5 rounded-full bg-emerald-500" />
          {t("workspace.deliverables.title")}
        </span>
        <span className="flex-1" />
        <IconBtn label={t("workspace.deliverables.openInStorage")}>
          <ExternalLink className="size-4" />
        </IconBtn>
        <IconBtn label={t("workspace.close")} onClick={closeDeliverables}>
          <X className="size-4" />
        </IconBtn>
      </PanelHead>

      {scoped.length > 0 && (
        <div className="text-muted-foreground border-border/60 shrink-0 border-b px-4 py-2.5 text-xs tabular-nums">
          {t("workspace.deliverables.stats", {
            files: scoped.length,
            deliveries: groups.length,
            size: formatArtifactSize(totalSize),
          })}
        </div>
      )}

      <MaskScrollArea className="min-h-0 flex-1">
        {isLoading && scoped.length === 0 ? (
          <div className="flex flex-col gap-2 p-4">
            <Skeleton className="h-4 w-2/5" />
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-full" />
          </div>
        ) : scoped.length === 0 ? (
          <Placeholder icon={FileText} title={t("workspace.artifact.empty")} />
        ) : (
          <div className="flex flex-col py-1">
            {groups.map(({ delivery, files }) => (
              <div key={delivery.id} className="border-border/60 px-3 py-3 [&:not(:first-child)]:border-t">
                <div className="text-muted-foreground mb-1 px-1 text-xs font-semibold tabular-nums">
                  {formatDeliveredAt(delivery.deliveredAt)}
                </div>
                {delivery.summary && <DeliverySummary text={delivery.summary} />}
                <div className="flex flex-col gap-1">{files.map(row)}</div>
              </div>
            ))}
            {ungrouped.length > 0 && (
              <div className="border-border/60 flex flex-col gap-1 px-3 py-3 [&:not(:first-child)]:border-t">
                {ungrouped.map(row)}
              </div>
            )}
          </div>
        )}
      </MaskScrollArea>
    </div>
  );
}

// ── Preview ─────────────────────────────────────────────────────────────────

function PreviewView({ state, scoped, deliveries }: ViewProps) {
  const { t } = useTranslation("task");
  const { setDeliverablesPreview, closeDeliverables } = useToolActions();

  const index = scoped.findIndex((a) => a.path === state.previewPath);
  const selected = index >= 0 ? scoped[index] : (scoped[0] ?? null);

  const goRelative = (delta: number) => {
    if (scoped.length < 2) return;
    const base = index < 0 ? 0 : index;
    setDeliverablesPreview(scoped[(base + delta + scoped.length) % scoped.length].path);
  };

  // Delivery summary for the currently-previewed file (its latest delivery).
  const src = useMemo(() => {
    if (!selected) return null;
    return deliveries.find((d) => d.id === selected.lastDeliveryId) ?? null;
  }, [selected, deliveries]);

  const kind = selected ? previewKind(artifactBasename(selected.path)) : null;

  // Header always renders (with back + close) so the panel is closeable even when the
  // target file is gone (e.g. clicking a historical delivery whose file no longer exists).
  return (
    <div className="flex h-full w-full flex-col overflow-hidden">
      <PanelHead>
        <button
          type="button"
          onClick={() => setDeliverablesPreview(null)}
          className="text-muted-foreground hover:text-foreground hover:bg-muted -ml-1 flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-sm font-medium transition-colors"
        >
          <ChevronLeft className="size-4" />
          {t("workspace.deliverables.title")}
          <span className="text-muted-foreground/70 ml-0.5 tabular-nums">{scoped.length}</span>
        </button>
        <span className="flex-1" />
        {scoped.length > 1 && (
          <span className="flex items-center gap-0.5">
            <IconBtn label={t("workspace.artifact.prevFile")} onClick={() => goRelative(-1)}>
              <ChevronLeft className="size-4" />
            </IconBtn>
            <span className="text-muted-foreground/70 text-xs tabular-nums">
              {(index < 0 ? 0 : index) + 1} / {scoped.length}
            </span>
            <IconBtn label={t("workspace.artifact.nextFile")} onClick={() => goRelative(1)}>
              <ChevronRight className="size-4" />
            </IconBtn>
          </span>
        )}
        <IconBtn label={t("workspace.close")} onClick={closeDeliverables}>
          <X className="size-4" />
        </IconBtn>
      </PanelHead>

      <div className="min-h-0 flex-1 overflow-hidden">
        {selected && kind ? (
          <ArtifactPreview key={selected.path} artifact={selected} kind={kind} sourceSummary={src?.summary ?? null} />
        ) : (
          <Placeholder icon={FileText} title={t("workspace.artifact.empty")} />
        )}
      </div>

      {selected && (
        <div className="border-border/60 text-muted-foreground flex h-10 shrink-0 items-center gap-3 border-t px-4 text-xs tabular-nums">
          <span>{formatArtifactSize(selected.size)}</span>
          <span>{formatDeliveredAt(selected.lastDeliveredAt)}</span>
          <DownloadLink artifact={selected} className="ml-auto" />
        </div>
      )}
    </div>
  );
}

// ── Shared bits ─────────────────────────────────────────────────────────────

function FileThumb({ name }: { name: string }) {
  const Icon = fileTypeIcon(artifactBasename(name));
  // 行本身已是文件条底色,图标不再独立底色 —— 裸图标坐在行面上,整行是一个整体。
  return <Icon className="text-muted-foreground size-4 shrink-0" />;
}

function formatDeliveredAt(ms: number): string {
  return new Date(ms).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

/**
 * 交付说明 —— 默认截 2 行保持清单可扫;仅当真正溢出(measure 后)才显示"展开/收起",
 * 全文就地展开,不必跳去对话流找。
 */
function DeliverySummary({ text }: { text: string }) {
  const { t } = useTranslation("task");
  const ref = useRef<HTMLParagraphElement>(null);
  const [overflows, setOverflows] = useState(false);
  const [expanded, setExpanded] = useState(false);

  // Measure while collapsed (clamped): scrollHeight > clientHeight ⇒ hidden text. Re-measure on
  // width changes too (the workspace panel is user-resizable), but never while expanded — expanded
  // removes the clamp so scrollHeight==clientHeight, which would wrongly hide the collapse control.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      if (!expanded) setOverflows(el.scrollHeight > el.clientHeight + 1);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [text, expanded]);

  const toggle = () => setExpanded((v) => !v);
  return (
    <div className="relative mb-2 px-1">
      <p
        ref={ref}
        onClick={overflows ? toggle : undefined}
        className={cn(
          "text-foreground/70 text-xs leading-relaxed",
          !expanded && "line-clamp-2",
          overflows && "cursor-pointer",
        )}
      >
        {text}
      </p>
      {overflows && (
        // 末行末尾的内联 chevron:绝对定位到文本框右下(≈末行),左侧一小段从背景色渐隐,
        // 遮住文字尾巴 → 读起来是「…文字 ⌄」,不再独占一行。
        <button
          type="button"
          onClick={toggle}
          aria-label={expanded ? t("workspace.deliverables.showLess") : t("workspace.deliverables.showMore")}
          // h-5 ≈ 一行行高(text-xs leading-relaxed),items-center 让 chevron 在末行行高内垂直
          // 居中,bottom-0 贴到末行 —— 看着与文字同排,而非贴底偏低。
          className="text-muted-foreground/50 hover:text-foreground absolute right-1 bottom-0 flex h-5 cursor-pointer items-center"
        >
          {!expanded && (
            <span className="from-background pointer-events-none absolute right-full h-full w-8 bg-gradient-to-l" />
          )}
          <span className="bg-background flex h-full items-center pl-1">
            <ChevronDown className={cn("size-3.5 transition-transform", expanded && "rotate-180")} />
          </span>
        </button>
      )}
    </div>
  );
}
