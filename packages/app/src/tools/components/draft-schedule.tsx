"use client";

import { useEffect, useState } from "react";
import { Calendar, CheckCircle2, XCircle } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";

import { extractToolName, presetToCron } from "@zapvol/common";
import type { ToolInlineComponentProps, ToolName } from "@zapvol/common";
import type { DraftScheduleInput, DraftScheduleOutput } from "@zapvol/common/tools/draft-schedule.tool";

import { cn } from "@/lib/utils";
import { Shimmer } from "@/components/ai-elements/shimmer";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAgentList } from "@/hooks/queries/use-agent";
import { useCreateSchedule } from "@/hooks/queries/use-schedule";

// ---------------------------------------------------------------------------
// Pure helpers — derive cronExpr and a friendly preview string from the draft
// ---------------------------------------------------------------------------

/** Returns finalCronExpr or null when the draft is incomplete (custom preset without cronExpr). */
function resolveCronExpr(input: DraftScheduleInput): string | null {
  if (input.cronPreset === "custom") return input.cronExpr?.trim() || null;
  try {
    return presetToCron(input.cronPreset, input.cronPresetData ?? {});
  } catch {
    return null;
  }
}

const WEEKDAY_LABELS = ["日", "一", "二", "三", "四", "五", "六"];

function formatCronPreview(input: DraftScheduleInput): string {
  const data = input.cronPresetData ?? {};
  switch (input.cronPreset) {
    case "hourly":
      return `每小时 ${String(data.minute ?? 0).padStart(2, "0")} 分`;
    case "daily":
      return `每天 ${data.time ?? "09:00"}`;
    case "weekly":
      return `每周${WEEKDAY_LABELS[data.dayOfWeek ?? 1]} ${data.time ?? "09:00"}`;
    case "monthly":
      return `每月 ${data.dayOfMonth ?? 1} 号 ${data.time ?? "09:00"}`;
    case "interval":
      return `每 ${data.intervalMinutes ?? 30} 分钟`;
    case "custom":
      return input.cronExpr?.trim() || "自定义 cron";
  }
}

// ---------------------------------------------------------------------------
// Card shell — 跟 T2 ToolActivityCard 的新设计语言对齐：
//   - `surface-elevated`：跟 settings/appearance 的 card-skin 联动（bordered=1px border / shadow=ring+drop）
//   - 透明 body（不再 `bg-sidebar/40`），让 chat bg 透出；body 形态由 surface-elevated 的边框/阴影勾出
//   - 无 hover 变色：跟 T1/T2 一致，不靠 header 染色给反馈
// Header tint 仍是状态驱动：`pending`（HITL 等待用户）走 primary，`neutral`（流式 / 解决态）走 muted。
// 自实现 shell 而非用 ToolActivityCard，是因为本卡片需要 HITL actions footer + AgentPicker，
// 超出 ToolActivityCard 的 primary/secondary/pills/bodyExtra 契约。
// ---------------------------------------------------------------------------

interface DraftScheduleCardProps {
  title?: string;
  /** "pending" = HITL waiting for user → primary tint. Anything else → neutral. */
  tone?: "pending" | "neutral";
  message: React.ReactNode;
  headerTrailing?: React.ReactNode;
  actions?: React.ReactNode;
  messageClassName?: string;
}

function DraftScheduleCard({
  title,
  tone = "neutral",
  message,
  headerTrailing,
  actions,
  messageClassName,
}: DraftScheduleCardProps) {
  const pending = tone === "pending";
  return (
    <div className="surface-elevated w-full overflow-hidden rounded-lg">
      <div className={cn("flex items-center gap-2 px-3 py-2", pending ? "bg-primary/8" : "bg-sidebar")}>
        <Calendar className={cn("size-3.5 shrink-0", pending ? "text-primary" : "text-muted-foreground")} />
        <span className={cn("flex-1 truncate text-xs font-medium", pending ? "text-primary" : "text-muted-foreground")}>
          {title ?? "定时任务"}
        </span>
        {headerTrailing}
      </div>
      <div className="px-3.5 py-2.5">
        <div className={cn("text-sm leading-snug", messageClassName)}>{message}</div>
        {actions && <div className="mt-3 flex items-center justify-end gap-2">{actions}</div>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Result badge
// ---------------------------------------------------------------------------

type ResultKind = "created" | "deferred" | "cancelled";

function resultKind(output: DraftScheduleOutput | undefined): ResultKind {
  if (output?.created === true) return "created";
  if (output && output.created === false && output.reason === "deferred_to_manual_edit") return "deferred";
  return "cancelled";
}

function DraftResultBadge({ kind }: { kind: ResultKind }) {
  if (kind === "created") {
    return (
      <Badge variant="outline" className="border-border bg-muted/80 text-muted-foreground shrink-0">
        <CheckCircle2 className="mr-1 size-3.5" />
        已创建
      </Badge>
    );
  }
  if (kind === "deferred") {
    return (
      <Badge variant="outline" className="border-border bg-muted/80 text-muted-foreground shrink-0">
        <Calendar className="mr-1 size-3.5" />
        已转去编辑
      </Badge>
    );
  }
  return (
    <Badge variant="outline" className="border-border bg-muted/80 text-muted-foreground shrink-0">
      <XCircle className="mr-1 size-3.5" />
      已取消
    </Badge>
  );
}

// ---------------------------------------------------------------------------
// Draft summary — read-only fields with embedded agent picker
// ---------------------------------------------------------------------------

function DraftSummary({ input, agentSlot }: { input: DraftScheduleInput; agentSlot: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Field label="触发">
        <span className="text-foreground">{formatCronPreview(input)}</span>
        <span className="text-muted-foreground/70 ml-2 text-[11px]">{input.timezone}</span>
      </Field>
      <Field label="Agent">{agentSlot}</Field>
      <Field label="提示">
        <div className="bg-muted/40 text-foreground/80 max-h-20 overflow-auto rounded-md px-2 py-1 text-xs leading-relaxed whitespace-pre-wrap">
          {input.prompt}
        </div>
      </Field>
    </div>
  );
}

function DraftCompactLine({
  input,
  agentName,
}: {
  input: DraftScheduleInput | undefined;
  agentName: string | undefined;
}) {
  if (!input) return <span className="text-muted-foreground text-xs">草稿数据缺失</span>;
  return (
    <div className="space-y-0.5">
      <div className="text-muted-foreground flex min-w-0 items-center gap-2 truncate text-xs">
        <span className="text-foreground/90 truncate">{formatCronPreview(input)}</span>
        {agentName && (
          <>
            <span className="text-muted-foreground/40">·</span>
            <span className="truncate">{agentName}</span>
          </>
        )}
      </div>
      {input.prompt && <div className="text-muted-foreground/70 truncate text-xs leading-snug">{input.prompt}</div>}
    </div>
  );
}

/**
 * Streaming progressive disclosure — each field appears as it arrives in the
 * partial input stream. Shimmer tail signals "still writing".
 */
function DraftStreamingLine({
  input,
  agentName,
}: {
  input: Partial<DraftScheduleInput> | undefined;
  agentName: string | undefined;
}) {
  const segments: React.ReactNode[] = [];
  if (input?.cronPreset) {
    segments.push(<span>{formatCronPreview(input as DraftScheduleInput)}</span>);
  }
  if (agentName) segments.push(<span>{agentName}</span>);

  return (
    <div className="space-y-0.5">
      <div className="text-muted-foreground flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
        {segments.map((s, i) => (
          <span key={i} className="flex items-center gap-2">
            {i > 0 && <span className="text-muted-foreground/40">·</span>}
            {s}
          </span>
        ))}
        {segments.length > 0 && <span className="text-muted-foreground/40">·</span>}
        <Shimmer as="span" className="text-xs">
          {segments.length === 0 ? "agent 正在草拟定时任务..." : "草拟中..."}
        </Shimmer>
      </div>
      {input?.prompt && <div className="text-muted-foreground/70 truncate text-xs leading-snug">{input.prompt}</div>}
    </div>
  );
}

function AgentPicker({
  agentId,
  onAgentIdChange,
  agents,
  agentsLoading,
}: {
  agentId: string;
  onAgentIdChange: (v: string) => void;
  agents: Array<{ id: string; name: string }>;
  agentsLoading: boolean;
}) {
  return (
    <Select value={agentId} onValueChange={onAgentIdChange} disabled={agentsLoading || agents.length === 0}>
      <SelectTrigger className="h-8 w-full max-w-xs">
        <SelectValue placeholder={agentsLoading ? "加载中..." : "选择 agent"} />
      </SelectTrigger>
      <SelectContent>
        {agents.map((a) => (
          <SelectItem key={a.id} value={a.id}>
            {a.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[56px_1fr] items-baseline gap-2 text-sm">
      <div className="text-muted-foreground/70 text-[11px] font-medium">{label}</div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main inline component
// ---------------------------------------------------------------------------

export function DraftScheduleInlineComponent({ part, addToolOutput }: ToolInlineComponentProps) {
  const state = part.state;
  const input = part.input as DraftScheduleInput | undefined;

  const navigate = useNavigate();
  const agents = useAgentList();
  const create = useCreateSchedule();

  // Agent picker state — pre-fill with agent's hint if any, otherwise force user choice.
  // useEffect syncs once when the agent's hint arrives mid-stream.
  const [agentId, setAgentId] = useState<string>(input?.agentId ?? "");
  useEffect(() => {
    if (input?.agentId && !agentId) setAgentId(input.agentId);
  }, [input?.agentId, agentId]);

  function emitOutput(output: DraftScheduleOutput) {
    if (!addToolOutput) return;
    const tool = extractToolName(part.type) as ToolName;
    addToolOutput({ tool, toolCallId: part.toolCallId, output });
  }

  function handleCancel() {
    emitOutput({ created: false, reason: "cancelled" });
  }

  function handleEditInForm() {
    if (!input) return;
    // Hand off to the full schedule form. Tell the agent we're done with the
    // HITL card so the conversation can move on; the user creates manually.
    emitOutput({ created: false, reason: "deferred_to_manual_edit" });
    navigate("/schedules/new", { state: { draft: { ...input, agentId: agentId || undefined } } });
  }

  function handleCreate() {
    if (!input || !agentId) return;
    const cronExpr = resolveCronExpr(input);
    if (!cronExpr) return;
    create.mutate(
      {
        name: input.name,
        agentId,
        prompt: input.prompt,
        cronExpr,
        cronPreset: input.cronPreset,
        cronPresetData: input.cronPresetData,
        timezone: input.timezone,
        enabled: true,
        kind: "new_task",
        failureThreshold: input.failureThreshold ?? null,
      },
      {
        onSuccess: (s) => emitOutput({ created: true, scheduleId: s.id }),
      },
    );
  }

  // ─ States ───────────────────────────────────────────────────────────────

  if (state === "input-streaming") {
    const streamingAgentName = agents.data?.find((a) => a.id === input?.agentId)?.name;
    return (
      <DraftScheduleCard
        title={input?.name || "草拟定时任务"}
        tone="neutral"
        message={<DraftStreamingLine input={input} agentName={streamingAgentName} />}
      />
    );
  }

  if (state === "output-available" || state === "output-error" || state === "output-denied") {
    const output = part.output as DraftScheduleOutput | undefined;
    const kind = resultKind(output);
    const resolvedAgentId = agentId || input?.agentId || "";
    const agentName = agents.data?.find((a) => a.id === resolvedAgentId)?.name;
    const trailingAction =
      kind === "created" && output && "scheduleId" in output ? (
        <Link
          to={`/schedules/${output.scheduleId}`}
          className="text-muted-foreground hover:text-foreground text-xs transition-colors hover:underline"
        >
          查看 →
        </Link>
      ) : kind === "deferred" ? (
        <Link
          to="/schedules"
          className="text-muted-foreground hover:text-foreground text-xs transition-colors hover:underline"
        >
          去编辑 →
        </Link>
      ) : null;
    return (
      <DraftScheduleCard
        title={input?.name}
        tone="neutral"
        message={<DraftCompactLine input={input} agentName={agentName} />}
        headerTrailing={<DraftResultBadge kind={kind} />}
        actions={trailingAction}
      />
    );
  }

  // input-available / approval-requested / approval-responded
  if (!input) {
    return <DraftScheduleCard tone="pending" message={<span className="text-muted-foreground">草稿数据缺失</span>} />;
  }

  const cronExpr = resolveCronExpr(input);
  const incomplete = !cronExpr;
  const canCreate = !!agentId && !!cronExpr && !create.isPending;

  return (
    <DraftScheduleCard
      title={input.name}
      tone="pending"
      message={
        <DraftSummary
          input={input}
          agentSlot={
            <AgentPicker
              agentId={agentId}
              onAgentIdChange={setAgentId}
              agents={agents.data ?? []}
              agentsLoading={agents.isLoading}
            />
          }
        />
      }
      messageClassName="text-foreground"
      actions={
        <>
          <Button size="sm" variant="ghost" onClick={handleCancel} disabled={create.isPending}>
            取消
          </Button>
          <Button size="sm" variant="outline" onClick={handleEditInForm} disabled={create.isPending}>
            完整编辑
          </Button>
          <Button size="sm" onClick={handleCreate} disabled={!canCreate}>
            {create.isPending ? "创建中..." : incomplete ? "草稿不完整" : "创建"}
          </Button>
        </>
      }
    />
  );
}
