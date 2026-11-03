import { useMemo, useState, type ReactNode } from "react";
import {
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  Bot,
  ChevronDown,
  Clock3,
  Cpu,
  Info,
  Layers,
  Link2Off,
  Loader2,
  Search,
  User,
  Wrench,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button } from "@aibuddy/app/components/ui/button";
import { Input } from "@aibuddy/app/components/ui/input";
import { cn } from "@aibuddy/app/lib/utils";
import { getClientToolConfig } from "@aibuddy/app/tools/client-tool-configs";
import type { AdminTaskContext, AdminTaskStep } from "@aibuddy/web-admin/contracts/admin.contract";
import { useAdminTaskContext } from "@aibuddy/web-admin/hooks/use-admin";

import { formatDuration, formatTokens } from "../task-format";
import {
  buildExecutionTurns,
  buildHistoryChanges,
  buildRecordedStepEvent,
  buildStepHistory,
  messageText,
  type ExecutionEvent,
} from "./execution-model";

function Raw({ value }: { value: unknown }) {
  return (
    <pre className="text-foreground/90 overflow-x-auto text-xs leading-relaxed break-words whitespace-pre-wrap">
      {typeof value === "string" ? value : JSON.stringify(value, null, 2)}
    </pre>
  );
}
function iconForEvent(event: ExecutionEvent) {
  const tool = event.tool ?? event.step?.toolNames[0];
  if (tool) return getClientToolConfig(tool)?.icon ?? Wrench;
  if (event.kind === "compression") return Layers;
  if (event.kind === "request") return User;
  return event.kind === "step" ? Cpu : Bot;
}
function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-border space-y-3 border-b py-4 last:border-b-0">
      <h4 className="text-sm font-medium">{title}</h4>
      {children}
    </section>
  );
}
function HistoryPart({ value }: { value: unknown }) {
  const { t } = useTranslation("admin");
  if (!value || typeof value !== "object") return <Raw value={value} />;
  const part = value as Record<string, unknown>;
  if (part.type === "step-start") return null;
  if (part.type === "text" && typeof part.text === "string")
    return <p className="text-sm leading-relaxed break-words whitespace-pre-wrap">{part.text}</p>;
  if (part.type === "reasoning")
    return (
      <details>
        <summary className="text-muted-foreground cursor-pointer text-xs">{t("tasks.detail.trace.reasoning")}</summary>
        <Raw value={part.text} />
      </details>
    );
  if (typeof part.type === "string" && (part.type.startsWith("tool-") || part.type === "dynamic-tool"))
    return (
      <details>
        <summary className="text-muted-foreground cursor-pointer text-xs">
          {String(part.toolName ?? part.type)} · {String(part.state ?? "")}
        </summary>
        <Raw value={part} />
      </details>
    );
  return <Raw value={value} />;
}
function EventContent({ event, showRecord = false }: { event: ExecutionEvent; showRecord?: boolean }) {
  const { t } = useTranslation("admin");
  if (event.kind === "reasoning")
    return (
      <details>
        <summary className="text-muted-foreground cursor-pointer text-xs">{t("tasks.detail.trace.reasoning")}</summary>
        <div className="mt-3">
          <Raw value={event.text} />
        </div>
      </details>
    );
  if (event.kind === "request" && Array.isArray(event.raw?.parts))
    return (
      <div className="space-y-3">
        {event.raw.parts.map((part, index) => (
          <HistoryPart key={index} value={part} />
        ))}
      </div>
    );
  if (event.text && event.kind !== "tool")
    return <p className="text-sm leading-relaxed break-words whitespace-pre-wrap">{event.text}</p>;
  if (event.kind !== "tool") return <Raw value={event.text ?? event.raw ?? event.step} />;
  return (
    <div className="space-y-4">
      {event.raw?.input != null && (
        <Section title={t("tasks.detail.flow.toolArguments")}>
          <Raw value={event.raw.input} />
        </Section>
      )}
      {event.raw?.output != null && (
        <Section title={t("tasks.detail.flow.toolResult")}>
          <Raw value={event.raw.output} />
        </Section>
      )}
      {event.raw?.errorText != null && (
        <div className="text-destructive">
          <Raw value={event.raw.errorText} />
        </div>
      )}
      {!event.raw && event.text && <Raw value={event.text} />}
      {event.raw && showRecord && (
        <details>
          <summary className="text-muted-foreground cursor-pointer text-xs">
            {t("tasks.detail.flow.toolRecord")}
          </summary>
          <Raw value={event.raw} />
        </details>
      )}
    </div>
  );
}

function CompressionView({
  id,
  event,
  context,
  enabled,
  onSelect,
  events,
}: {
  id: string;
  event: ExecutionEvent;
  context: AdminTaskContext;
  enabled: boolean;
  onSelect: (id: string) => void;
  events: ExecutionEvent[];
}) {
  const { t } = useTranslation("admin");
  const [original, setOriginal] = useState(false);
  const pass = event.pass!;
  const previous = context.passes.filter((item) => item.step < pass.step).at(-1);
  const afterQuery = useAdminTaskContext(id, { enabled, step: pass.step });
  const beforeQuery = useAdminTaskContext(id, { enabled: enabled && !original && !!previous, step: previous?.step });
  const after =
    !afterQuery.isPlaceholderData && afterQuery.data?.atStep === pass.step ? afterQuery.data.inspection : null;
  const before =
    original || !previous
      ? context.transcript
      : !beforeQuery.isPlaceholderData && beforeQuery.data?.atStep === previous.step
        ? beforeQuery.data.inspection
        : null;
  const changed =
    after?.parts.filter(
      (part) =>
        pass.changedKeys?.includes(part.key) ||
        (pass.foldedGen != null &&
          part.state === "folded" &&
          before?.parts.find((old) => old.key === part.key)?.state !== "folded"),
    ) ?? [];
  const call = events.find(
    (item) => item.kind === "step" && item.messageId === pass.messageId && item.step?.stepIndex === pass.stepIndex,
  );
  const uniqueCall =
    call &&
    events.filter(
      (item) => item.kind === "step" && item.messageId === pass.messageId && item.step?.stepIndex === pass.stepIndex,
    ).length === 1
      ? call
      : undefined;
  const error = afterQuery.isError || (!original && !!previous && beforeQuery.isError);
  return (
    <div>
      <div className="bg-muted/30 flex flex-wrap items-center gap-2 border-b px-5 py-3">
        <Button
          size="sm"
          variant={!original ? "secondary" : "ghost"}
          aria-pressed={!original}
          onClick={() => setOriginal(false)}
        >
          {t("tasks.detail.flow.passComparison")}
        </Button>
        <Button
          size="sm"
          variant={original ? "secondary" : "ghost"}
          aria-pressed={original}
          onClick={() => setOriginal(true)}
        >
          {t("tasks.detail.flow.originalComparison")}
        </Button>
        {pass.beforeTokens != null && pass.afterTokens != null && (
          <span className="text-muted-foreground text-xs tabular-nums">
            {formatTokens(pass.beforeTokens)} → {formatTokens(pass.afterTokens)}
          </span>
        )}
      </div>
      <p className="text-muted-foreground px-5 pt-4 text-xs">{t("tasks.detail.flow.compressionNotice")}</p>
      {error ? (
        <div role="alert" className="space-y-2 p-5">
          <p>{t("tasks.detail.execution.loadError")}</p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              void afterQuery.refetch();
              if (previous) void beforeQuery.refetch();
            }}
          >
            {t("tasks.detail.execution.retry")}
          </Button>
        </div>
      ) : !after || !before ? (
        <Loader2 className="m-5 size-4 animate-spin" />
      ) : (
        <>
          <div className="bg-muted/20 mt-4 grid grid-cols-2 border-y text-xs font-medium">
            <div className="px-5 py-3">{t(original ? "tasks.detail.flow.original" : "tasks.detail.flow.before")}</div>
            <div className="border-l px-5 py-3">{t("tasks.detail.flow.after")}</div>
          </div>
          {pass.foldedGen != null && (
            <div className="grid grid-cols-2 border-b">
              <div className="min-w-0 space-y-3 p-5">
                <h4 className="text-sm font-medium">{t("tasks.detail.flow.previousSummary")}</h4>
                <Raw value={before.taskContext?.content ?? t("tasks.detail.flow.noSummary")} />
              </div>
              <div className="min-w-0 space-y-3 border-l p-5">
                <h4 className="text-sm font-medium">{t("tasks.detail.trace.summary")}</h4>
                <Raw value={after.taskContext?.content} />
              </div>
            </div>
          )}
          {changed.map((part) => {
            const old = before.parts.find((item) => item.key === part.key);
            return (
              <div key={part.key} className="grid grid-cols-2 border-b last:border-b-0">
                <div className="min-w-0 space-y-3 p-5">
                  <div className="text-muted-foreground text-xs">
                    {part.toolName ??
                      t(part.role === "user" ? "tasks.detail.trace.user" : "tasks.detail.flow.assistant")}
                  </div>
                  <details>
                    <summary className="text-muted-foreground cursor-pointer text-xs">
                      {t("tasks.detail.flow.messageSource")}
                    </summary>
                    <p className="text-muted-foreground text-xs break-all">{part.key}</p>
                  </details>
                  <Raw
                    value={
                      original
                        ? part.rawText
                        : old?.state === "folded"
                          ? t("tasks.detail.flow.inSummary")
                          : (old?.compactedText ?? part.rawText)
                    }
                  />
                </div>
                <div className="min-w-0 space-y-3 border-l p-5">
                  <div className="text-muted-foreground text-xs">{t("tasks.detail.trace.reduction." + part.state)}</div>
                  <Raw value={part.state === "folded" ? t("tasks.detail.flow.inSummary") : part.compactedText} />
                  {part.offloadRef && <p className="text-muted-foreground text-xs break-all">{part.offloadRef}</p>}
                </div>
              </div>
            );
          })}
          {!changed.length && pass.foldedGen == null && (
            <p className="text-muted-foreground p-5 text-sm">{t("tasks.detail.flow.noChanges")}</p>
          )}
        </>
      )}
      {uniqueCall && (
        <div className="border-t p-5">
          <Button variant="outline" size="sm" onClick={() => onSelect(uniqueCall.id)}>
            {t("tasks.detail.flow.affectedCall")}
            <ArrowRight className="size-4" />
          </Button>
        </div>
      )}
    </div>
  );
}

export function ExecutionPanel({
  id,
  enabled,
  poll,
  steps,
}: {
  id: string;
  enabled: boolean;
  poll?: boolean;
  steps: AdminTaskStep[] | undefined;
}) {
  const { t } = useTranslation("admin");
  const query = useAdminTaskContext(id, { enabled, poll });
  const [selection, setSelection] = useState<string>();
  const [search, setSearch] = useState("");
  const [errorsOnly, setErrorsOnly] = useState(false);
  const [changesOnly, setChangesOnly] = useState(false);
  const turns = useMemo(
    () => buildExecutionTurns(query.data?.messages ?? [], steps ?? [], query.data?.passes ?? []),
    [query.data?.messages, query.data?.passes, steps],
  );
  const groups = turns.map((turn) => ({
    turn,
    events: [
      ...(turn.request
        ? [
            {
              id: `request:${turn.request.id}`,
              kind: "request" as const,
              messageId: turn.request.id,
              text: messageText(turn.request),
              raw: { parts: turn.request.parts },
              time: turn.request.createdAt,
              abnormal: false,
            },
          ]
        : []),
      ...turn.events,
      ...turn.recordedSteps.map((step) => buildRecordedStepEvent(step, steps?.indexOf(step) ?? 0)),
      ...turn.recordedPasses.map(
        (pass): ExecutionEvent => ({
          id: `compression:${pass.step}`,
          kind: "compression",
          messageId: pass.messageId ?? null,
          pass,
          abnormal: false,
        }),
      ),
    ],
  }));
  const fallback: ExecutionEvent[] =
    query.data?.messages === undefined
      ? (query.data?.transcript?.parts ?? []).map((part) => ({
          id: `transcript:${part.key}`,
          kind: part.toolName ? "tool" : part.role === "user" ? "request" : "text",
          messageId: null,
          text: part.rawText,
          tool: part.toolName ?? undefined,
          abnormal: false,
        }))
      : [];
  const events = [
    ...groups.flatMap((group) => group.events.flatMap((event) => [event, ...(event.children ?? [])])),
    ...fallback,
  ];
  const unpositioned = new Set([
    ...turns.flatMap((turn) =>
      turn.recordedSteps.map((step) => buildRecordedStepEvent(step, steps?.indexOf(step) ?? 0).id),
    ),
    ...turns.flatMap((turn) => turn.recordedPasses.map((pass) => `compression:${pass.step}`)),
  ]);
  const selected =
    events.find((event) => event.id === selection) ??
    events.find((event) => event.kind === "step" && event.children?.length) ??
    events.find((event) => event.kind === "step") ??
    events[0];
  const parent = selected && events.find((event) => event.children?.some((child) => child.id === selected.id));
  const history = selected ? buildStepHistory(query.data?.messages ?? [], selected) : null;
  const previousCall =
    selected &&
    events
      .slice(0, events.indexOf(selected))
      .reverse()
      .find((event) => event.kind === "step" && event.children);
  const previousHistory = previousCall ? buildStepHistory(query.data?.messages ?? [], previousCall) : null;
  const changes = history && previousHistory ? buildHistoryChanges(history, previousHistory) : null;
  const visibleHistory = changesOnly && changes ? changes : history;
  const SelectedIcon = selected ? iconForEvent(selected) : Bot;
  const nextCall =
    parent &&
    events
      .slice(events.indexOf(parent) + 1)
      .find((event) => event.kind === "step" && event.children && event.messageId === parent.messageId);
  const samePass =
    selected?.step &&
    events.filter(
      (event) =>
        event.kind === "step" &&
        event.messageId === selected.messageId &&
        event.step?.stepIndex === selected.step?.stepIndex,
    ).length === 1 &&
    events.find(
      (event) => event.pass?.messageId === selected.messageId && event.pass?.stepIndex === selected.step?.stepIndex,
    );
  function label(event: ExecutionEvent): string {
    if (event.tool) return event.tool;
    if (event.step) return t("tasks.detail.flow.call", { index: (steps?.indexOf(event.step) ?? -1) + 1 });
    return t("tasks.detail.trace." + event.kind);
  }
  function matches(event: ExecutionEvent): boolean {
    return (
      (!errorsOnly || event.abnormal) &&
      (!search.trim() ||
        [
          label(event),
          event.text,
          JSON.stringify(event.raw),
          ...(event.children ?? []).map(
            (child) => `${child.tool ?? ""} ${child.text ?? ""} ${JSON.stringify(child.raw)}`,
          ),
        ]
          .join(" ")
          .toLowerCase()
          .includes(search.trim().toLowerCase()))
    );
  }
  function row(event: ExecutionEvent): ReactNode {
    const toolStatus =
      event.kind === "tool" && event.state
        ? t(
            event.abnormal
              ? "tasks.detail.flow.toolFailed"
              : event.state === "output-available"
                ? "tasks.detail.flow.toolCompleted"
                : event.state === "output-denied"
                  ? "tasks.detail.flow.toolDenied"
                  : "tasks.detail.flow.toolPending",
          )
        : null;
    const Icon = iconForEvent(event);
    const active = selected?.id === event.id || !!event.children?.some((child) => child.id === selected?.id);
    return (
      <div key={event.id} className="relative">
        <button
          type="button"
          aria-current={active ? "true" : undefined}
          onClick={() => setSelection(event.id)}
          className={cn(
            "hover:bg-muted/50 relative my-0.5 flex w-full items-start gap-2.5 rounded-md px-3 py-2 text-left transition-colors before:absolute before:inset-y-2 before:left-0 before:w-0.5 before:rounded-full",
            active && "bg-accent text-accent-foreground before:bg-foreground/60",
          )}
        >
          <Icon className={cn("text-muted-foreground mt-0.5 size-3.5 shrink-0", event.abnormal && "text-warning")} />
          <span className="min-w-0 flex-1">
            <span className="flex items-center justify-between gap-2 text-xs font-medium">
              <span className={cn("min-w-0", toolStatus ? "truncate" : "break-words")} title={event.tool}>
                {label(event)}
              </span>
              {toolStatus && (
                <span
                  className={cn("text-muted-foreground shrink-0 font-normal", event.abnormal && "text-destructive")}
                >
                  {toolStatus}
                </span>
              )}
            </span>
            {!toolStatus && (
              <>
                <span
                  className={cn(
                    "text-muted-foreground mt-0.5 block truncate text-xs",
                    event.kind === "tool" && event.abnormal && "text-destructive",
                  )}
                >
                  {event.step
                    ? `${event.step.toolNames.join(" · ") || t("tasks.detail.flow.response")} · ${formatTokens(event.step.inputTokens)}`
                    : event.pass
                      ? `${event.pass.beforeTokens == null ? "—" : formatTokens(event.pass.beforeTokens)} → ${event.pass.afterTokens == null ? "—" : formatTokens(event.pass.afterTokens)}`
                      : event.text?.slice(0, 65)}
                </span>
              </>
            )}
            {event.abnormal && event.kind !== "tool" && (
              <span className="text-warning text-xs">{t("tasks.detail.trace.abnormal")}</span>
            )}
          </span>
        </button>
      </div>
    );
  }
  return (
    <div className="flex h-full min-h-0 flex-col border-t lg:flex-row">
      <aside
        className="bg-muted/10 flex max-h-64 min-h-0 shrink-0 flex-col border-b lg:max-h-none lg:w-60 lg:border-r lg:border-b-0"
        aria-label={t("tasks.detail.flow.title")}
      >
        <div className="space-y-3 border-b px-4 py-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-medium">{t("tasks.detail.flow.title")}</h3>
            <span className="text-muted-foreground text-xs">
              {steps ? t("tasks.detail.trace.countSteps", { count: steps.length }) : ""}
            </span>
          </div>
          <div className="relative">
            <Search className="text-muted-foreground pointer-events-none absolute top-2.5 left-2.5 size-3.5" />
            <Input
              className="bg-background h-8 pl-8 text-xs shadow-none"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("tasks.detail.trace.search")}
              aria-label={t("tasks.detail.trace.search")}
            />
          </div>
          <div className="bg-muted/50 flex rounded-md p-0.5">
            {[false, true].map((value) => (
              <button
                key={String(value)}
                type="button"
                aria-pressed={errorsOnly === value}
                onClick={() => setErrorsOnly(value)}
                className={cn(
                  "flex-1 rounded-sm px-2 py-1 text-xs transition-colors",
                  errorsOnly === value
                    ? "bg-background text-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {t(value ? "tasks.detail.trace.errors" : "tasks.detail.trace.all")}
              </button>
            ))}
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 py-3">
          {groups.map(({ turn, events: items }) => {
            const visible = items.filter((event) => matches(event) || event.children?.some(matches));
            return visible.length ? (
              <div key={turn.id} className="mb-4">
                <p className="text-muted-foreground mb-2 px-3 text-xs">
                  {turn.request
                    ? t("tasks.detail.execution.turn", { index: turn.index })
                    : t("tasks.detail.trace.unpositioned")}
                </p>
                <div className="border-border/60 ml-2 border-l pl-1">{visible.map((event) => row(event))}</div>
              </div>
            ) : null;
          })}
          {fallback.filter(matches).map((event) => row(event))}
          {!query.isLoading && !events.some(matches) && (
            <p className="text-muted-foreground text-xs">{t("tasks.detail.trace.empty")}</p>
          )}
        </div>
      </aside>
      <main className="@container min-h-0 min-w-0 flex-1 overflow-y-auto" aria-label={t("tasks.detail.trace.details")}>
        {query.isLoading && <Loader2 className="m-5 size-5 animate-spin" />}
        {query.isError && (
          <div role="alert" className="space-y-3 p-5">
            <p>{t("tasks.detail.execution.loadError")}</p>
            <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
              {t("tasks.detail.execution.retry")}
            </Button>
          </div>
        )}
        {selected && (
          <>
            <header className="space-y-3 border-b px-6 py-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 text-base font-medium">
                  <span className="bg-muted flex size-7 items-center justify-center rounded-md">
                    <SelectedIcon className="text-muted-foreground size-4" />
                  </span>
                  {label(selected)}
                </h3>
                <span className="text-muted-foreground text-xs">
                  {t(
                    selected.step && unpositioned.has(selected.id)
                      ? "tasks.detail.flow.limitedBadge"
                      : selected.step
                        ? "tasks.detail.flow.stepRecord"
                        : "tasks.detail.flow.savedRecord",
                  )}
                </span>
              </div>
              {selected.step && (
                <p className="text-muted-foreground flex flex-wrap items-center gap-x-5 gap-y-2 text-xs tabular-nums">
                  <span className="bg-muted/60 rounded-sm px-1.5 py-0.5">{selected.step.model}</span>
                  <span className="inline-flex items-center gap-1">
                    <ArrowDownLeft className="size-3" />
                    {t("tasks.detail.trace.input")} {formatTokens(selected.step.inputTokens)}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <ArrowUpRight className="size-3" />
                    {t("tasks.detail.trace.output")} {formatTokens(selected.step.outputTokens)}
                  </span>
                  {selected.step.durationMs != null && (
                    <span className="inline-flex items-center gap-1">
                      <Clock3 className="size-3" />
                      {formatDuration(0, selected.step.durationMs)}
                    </span>
                  )}
                  {selected.step.finishReason && (
                    <span>
                      {t("tasks.detail.trace.finishLabels." + selected.step.finishReason, {
                        defaultValue: selected.step.finishReason,
                      })}
                    </span>
                  )}
                </p>
              )}
            </header>
            {selected.pass && query.data ? (
              <CompressionView
                key={selected.id}
                id={id}
                event={selected}
                context={query.data}
                enabled={enabled}
                onSelect={setSelection}
                events={events}
              />
            ) : selected.step && !history && !selected.children?.length ? (
              <div className="mx-auto w-full max-w-3xl px-6 py-8">
                <div className="bg-muted/30 flex items-start gap-3 rounded-lg px-5 py-5">
                  <Link2Off className="text-muted-foreground mt-0.5 size-5 shrink-0" />
                  <div className="space-y-2">
                    <h4 className="text-sm font-medium">{t("tasks.detail.flow.limitedTitle")}</h4>
                    <p className="text-muted-foreground max-w-prose text-xs leading-relaxed">
                      {t("tasks.detail.flow.limitedDescription")}
                    </p>
                  </div>
                </div>
                <h4 className="mt-7 mb-3 text-xs font-medium">{t("tasks.detail.flow.availableFacts")}</h4>
                <dl className="grid grid-cols-2 gap-x-8 gap-y-0 text-xs sm:grid-cols-3">
                  {[
                    [t("tasks.detail.trace.model"), selected.step.model ?? "—"],
                    [t("tasks.detail.trace.input"), formatTokens(selected.step.inputTokens)],
                    [t("tasks.detail.trace.output"), formatTokens(selected.step.outputTokens)],
                    [t("tasks.detail.flow.toolsUsed"), selected.step.toolNames.join(" · ") || "—"],
                    [t("tasks.detail.flow.activeTools"), selected.step.activeToolCount ?? "—"],
                    [t("tasks.detail.flow.cacheRead"), formatTokens(selected.step.cacheReadTokens)],
                  ].map(([title, value]) => (
                    <div key={String(title)} className="border-border/60 border-b py-3">
                      <dt className="text-muted-foreground">{title}</dt>
                      <dd className="mt-1 font-medium break-words tabular-nums">{value}</dd>
                    </div>
                  ))}
                </dl>
                <details className="mt-5">
                  <summary className="text-muted-foreground cursor-pointer text-xs">
                    {t("tasks.detail.flow.callRecord")}
                  </summary>
                  <div className="bg-muted/30 mt-3 rounded-md p-4">
                    <Raw value={selected.step} />
                  </div>
                </details>
              </div>
            ) : selected.step ? (
              <>
                <div className="text-muted-foreground flex flex-wrap items-center justify-between gap-3 border-b px-6 py-2.5 text-xs">
                  <details className="min-w-0 flex-1">
                    <summary className="flex cursor-pointer items-center gap-1.5">
                      <Info className="size-3.5" />
                      {t("tasks.detail.flow.historyBrief")}
                      <ChevronDown className="ml-1 size-3" />
                    </summary>
                    <p className="max-w-prose pt-2 leading-relaxed">{t("tasks.detail.flow.historyNotice")}</p>
                  </details>
                  {samePass && (
                    <Button size="sm" variant="ghost" onClick={() => setSelection(samePass.id)}>
                      <Layers className="size-3.5" />
                      {t("tasks.detail.flow.inspectCompression")}
                    </Button>
                  )}
                </div>
                {changes && previousCall && (
                  <div className="bg-muted/20 flex flex-wrap items-center justify-between gap-2 border-b px-6 py-2 text-xs">
                    <span className="text-muted-foreground">
                      {t("tasks.detail.flow.delta", {
                        call: label(previousCall),
                        count: changes.reduce((count, message) => count + message.parts.length, 0),
                      })}
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-pressed={changesOnly}
                      onClick={() => setChangesOnly(!changesOnly)}
                    >
                      {t(changesOnly ? "tasks.detail.flow.showFull" : "tasks.detail.flow.showChanges")}
                    </Button>
                  </div>
                )}
                <div className="grid @min-[42rem]:grid-cols-2">
                  <section className="min-w-0 px-6 py-4">
                    <h3 className="text-muted-foreground mb-1 flex items-center justify-between text-xs font-medium">
                      <span className="flex items-center gap-1.5">
                        <ArrowDownLeft className="size-3.5" />
                        {t("tasks.detail.flow.history")}
                      </span>
                      {visibleHistory && (
                        <span className="tabular-nums">
                          {t("tasks.detail.flow.messageCount", { count: visibleHistory.length })}
                        </span>
                      )}
                    </h3>
                    {visibleHistory ? (
                      visibleHistory.map((message, index) => (
                        <details
                          key={`${selected.id}:${changesOnly}:${message.id}`}
                          open={index >= visibleHistory.length - 2}
                          className="group/history border-border/60 border-b py-4 last:border-b-0"
                        >
                          <summary className="flex cursor-pointer list-none items-start justify-between gap-3">
                            <span className="flex min-w-0 items-center gap-2">
                              <span className="bg-muted flex size-6 shrink-0 items-center justify-center rounded-md">
                                {message.role === "user" ? (
                                  <User className="text-muted-foreground size-3.5" />
                                ) : (
                                  <Bot className="text-muted-foreground size-3.5" />
                                )}
                              </span>
                              <span className="text-sm font-medium">
                                {t(message.role === "user" ? "tasks.detail.trace.user" : "tasks.detail.flow.assistant")}
                              </span>
                            </span>
                            <ChevronDown className="text-muted-foreground mt-1 size-3.5 shrink-0 transition-transform group-open/history:rotate-180" />
                          </summary>
                          <div className="space-y-3 pt-3">
                            <details>
                              <summary className="text-muted-foreground cursor-pointer text-xs">
                                {t("tasks.detail.flow.messageSource")}
                              </summary>
                              <div className="text-muted-foreground mt-1 text-xs break-all">{message.id}</div>
                            </details>
                            {message.parts.map((part, index) => (
                              <HistoryPart key={index} value={part} />
                            ))}
                          </div>
                        </details>
                      ))
                    ) : (
                      <p className="text-muted-foreground text-sm">{t("tasks.detail.flow.boundaryMissing")}</p>
                    )}
                  </section>
                  <section className="min-w-0 border-t px-6 py-4 @min-[42rem]:border-t-0 @min-[42rem]:border-l">
                    <h3 className="text-muted-foreground mb-1 flex items-center justify-between text-xs font-medium">
                      <span className="flex items-center gap-1.5">
                        <ArrowUpRight className="size-3.5" />
                        {t("tasks.detail.flow.output")}
                      </span>
                      {selected.children && (
                        <span className="tabular-nums">
                          {t("tasks.detail.flow.eventCount", { count: selected.children.length })}
                        </span>
                      )}
                    </h3>
                    {selected.children?.length ? (
                      selected.children.map((child) => (
                        <Section key={child.id} title={label(child)}>
                          <EventContent event={child} />
                          {child.kind === "tool" && (
                            <Button size="sm" variant="ghost" onClick={() => setSelection(child.id)}>
                              {t("tasks.detail.flow.inspectTool")}
                              <ArrowRight className="size-3.5" />
                            </Button>
                          )}
                        </Section>
                      ))
                    ) : (
                      <p className="text-muted-foreground text-sm">{t("tasks.detail.flow.outputMissing")}</p>
                    )}
                    <details className="mt-5">
                      <summary className="text-muted-foreground cursor-pointer text-xs">
                        {t("tasks.detail.flow.callRecord")}
                      </summary>
                      <Raw value={selected.step} />
                    </details>
                  </section>
                </div>
              </>
            ) : (
              <div className="space-y-5 p-5">
                <EventContent event={selected} showRecord />
                {parent && (
                  <Button variant="outline" size="sm" onClick={() => setSelection(parent.id)}>
                    {t("tasks.detail.flow.parentCall")}
                  </Button>
                )}
                {nextCall && (
                  <Button variant="outline" size="sm" onClick={() => setSelection(nextCall.id)}>
                    {t("tasks.detail.flow.nextHistory")}
                    <ArrowRight className="size-4" />
                  </Button>
                )}
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}
