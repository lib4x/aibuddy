"use client";

import { useEffect, useState } from "react";
import { Calendar, CheckCircle2, RefreshCcw, XCircle } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";

import { extractToolName, presetToCron } from "@zapvol/common";
import type { ToolInlineComponentProps, ToolName } from "@zapvol/common";
import type {
  DraftScheduleInput,
  DraftScheduleOutput,
} from "@zapvol/common/tools/draft-schedule.tool";

import { cn } from "@/lib/utils";
import { Shimmer } from "@/components/ai-elements/shimmer";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAgentList } from "@/hooks/queries/use-agent";
import { useCreateSchedule } from "@/hooks/queries/use-schedule";

const STREAMING_PLACEHOLDER = "agent 正在草拟定时任务...";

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
// Card shell — matches confirm.tsx visual language
// ---------------------------------------------------------------------------

interface DraftScheduleCardProps {
  title?: string;
  message: React.ReactNode;
  headerTrailing?: React.ReactNode;
  actions?: React.ReactNode;
  messageClassName?: string;
}

function DraftScheduleCard({
  title = "定时任务草稿",
  message,
  headerTrailing,
  actions,
  messageClassName,
}: DraftScheduleCardProps) {
  return (
    <Card className="gap-0 overflow-hidden py-0">
      <CardHeader className="bg-muted/30 flex flex-row items-center justify-between gap-1.5 border-b px-3 py-2 !pb-2">
        <CardTitle className="flex items-center gap-1.5 text-sm font-semibold">
          <Calendar className="text-primary size-4 shrink-0" />
          {title}
        </CardTitle>
        {headerTrailing}
      </CardHeader>
      <CardContent className="px-3 py-2.5">
        <div className={cn("text-sm leading-snug", messageClassName)}>{message}</div>
        {actions && <div className="mt-3 flex items-center justify-end gap-2">{actions}</div>}
      </CardContent>
    </Card>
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
      <Badge variant="outline" className="border-primary/50 bg-primary/15 text-primary shrink-0">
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

function DraftSummary({
  input,
  agentId,
  onAgentIdChange,
  agents,
  agentsLoading,
}: {
  input: DraftScheduleInput;
  agentId: string;
  onAgentIdChange: (v: string) => void;
  agents: Array<{ id: string; name: string }>;
  agentsLoading: boolean;
}) {
  return (
    <div className="space-y-2.5">
      <Field label="名称">
        <span className="font-medium">{input.name}</span>
      </Field>
      <Field label="触发">
        <span>{formatCronPreview(input)}</span>
        <span className="text-muted-foreground ml-2 text-xs">{input.timezone}</span>
      </Field>
      <Field label="Agent">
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
      </Field>
      <Field label="提示">
        <pre className="bg-muted/60 text-foreground/85 max-h-32 overflow-auto rounded p-2 font-sans text-xs whitespace-pre-wrap">
          {input.prompt}
        </pre>
      </Field>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[64px_1fr] gap-2 text-sm">
      <div className="text-muted-foreground pt-1 text-xs font-medium">{label}</div>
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
    return (
      <DraftScheduleCard
        message={
          <span className="inline-flex items-center gap-1.5">
            <RefreshCcw className="text-muted-foreground size-3.5 shrink-0 animate-spin" />
            <Shimmer className="text-sm">{STREAMING_PLACEHOLDER}</Shimmer>
          </span>
        }
        messageClassName="text-muted-foreground"
      />
    );
  }

  if (state === "output-available" || state === "output-error" || state === "output-denied") {
    const output = part.output as DraftScheduleOutput | undefined;
    const kind = resultKind(output);
    const trailingAction =
      kind === "created" && output && "scheduleId" in output ? (
        <Button asChild size="sm" variant="ghost">
          <Link to={`/schedules/${output.scheduleId}`}>查看 →</Link>
        </Button>
      ) : kind === "deferred" ? (
        <Button asChild size="sm" variant="ghost">
          <Link to="/schedules">去编辑 →</Link>
        </Button>
      ) : null;
    return (
      <DraftScheduleCard
        title={input?.name ? `${input.name}` : "定时任务草稿"}
        message={
          input ? (
            <span className="text-muted-foreground text-xs">
              {formatCronPreview(input)} · {input.timezone}
            </span>
          ) : null
        }
        headerTrailing={<DraftResultBadge kind={kind} />}
        actions={trailingAction}
      />
    );
  }

  // input-available / approval-requested / approval-responded
  if (!input) {
    return <DraftScheduleCard message={<span className="text-muted-foreground">草稿数据缺失</span>} />;
  }

  const cronExpr = resolveCronExpr(input);
  const incomplete = !cronExpr;
  const canCreate = !!agentId && !!cronExpr && !create.isPending;

  return (
    <DraftScheduleCard
      message={
        <DraftSummary
          input={input}
          agentId={agentId}
          onAgentIdChange={setAgentId}
          agents={agents.data ?? []}
          agentsLoading={agents.isLoading}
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
