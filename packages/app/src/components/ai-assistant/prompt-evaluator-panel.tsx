import { useEffect, useRef, useState } from "react";
import { experimental_useObject as useObject } from "@ai-sdk/react";
import {
  AlertTriangle,
  ArrowRight,
  ChartNoAxesColumn,
  ChevronDown,
  FileText,
  PenLine,
  Sparkles,
  Square,
  TriangleAlert,
  X,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useStickToBottom } from "use-stick-to-bottom";

import type { PromptDefect, PromptEvaluationScores } from "@aibuddy/common";
import { promptEvaluationSchema } from "@aibuddy/common";

import { cn } from "@/lib/utils";
import { Island } from "@/components/layout/island";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";
import { Textarea } from "@/components/ui/textarea";
import { getAuthToken } from "@/api/auth-token";
import { useAIAssistantStore } from "@/stores/ai-assistant-store";
import { usePromptEvaluatorStore } from "@/stores/prompt-evaluator-store";

// Prod (web): absolute API origin so evaluation hits the API domain, not the Pages
// origin. Empty in dev → relative + Vite proxy.
const EVALUATE_API = `${import.meta.env.AIBUDDY_API_URL ?? ""}/api/ai/text/evaluate`;

// ---------------------------------------------------------------------------
// Score bar
// ---------------------------------------------------------------------------

function ScoreBar({ label, value }: { label: string; value?: number }) {
  const resolved = value ?? 0;
  const hasValue = value != null;
  const color = resolved >= 80 ? "bg-green-500" : resolved >= 60 ? "bg-yellow-500" : "bg-red-500";
  return (
    <div className="flex items-center gap-2">
      <span className="text-muted-foreground text-2xs w-20 shrink-0">{label}</span>
      <div className="bg-muted h-1.5 flex-1 rounded-full">
        <div
          className={cn("h-full rounded-full transition-all", hasValue ? color : "bg-muted-foreground/20")}
          style={{ width: `${resolved}%` }}
        />
      </div>
      <span className="text-foreground text-2xs w-6 shrink-0 text-right font-mono">{hasValue ? resolved : "—"}</span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Defect item
// ---------------------------------------------------------------------------

const SEVERITY_STYLES: Record<string, string> = {
  high: "border-red-200 bg-red-50 dark:border-red-900 dark:bg-red-950",
  medium: "border-yellow-200 bg-yellow-50 dark:border-yellow-900 dark:bg-yellow-950",
  low: "border-muted bg-muted/30",
};

const SEVERITY_BADGE: Record<string, "destructive" | "secondary" | "outline"> = {
  high: "destructive",
  medium: "secondary",
  low: "outline",
};

function DefectItem({ defect, t }: { defect: PromptDefect; t: (key: string) => string }) {
  return (
    <div className={cn("rounded-md border p-2", SEVERITY_STYLES[defect.severity])}>
      <div className="mb-1 flex items-center gap-1.5">
        <TriangleAlert className="size-3 shrink-0 text-amber-500" />
        <Badge variant={SEVERITY_BADGE[defect.severity]} className="text-2xs h-4 px-1">
          {t(`agents.aiSeverity${defect.severity[0].toUpperCase()}${defect.severity.slice(1)}`)}
        </Badge>
        <Badge variant="outline" className="text-2xs h-4 px-1">
          {t(`agents.aiDefect${defect.type[0].toUpperCase()}${defect.type.slice(1)}`)}
        </Badge>
      </div>
      <p className="text-foreground/80 text-xs leading-snug">{defect.description}</p>
      {defect.location && (
        <p className="text-muted-foreground text-2xs mt-1 border-l-2 pl-2 font-mono italic">{defect.location}</p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Evaluation result display — supports partial (streaming) data
// ---------------------------------------------------------------------------

interface EvalDisplayData {
  scores?: Partial<PromptEvaluationScores>;
  summary?: string;
  defects?: ({ type?: string; severity?: string; description?: string; location?: string } | undefined)[];
  suggestions?: (string | undefined)[];
}

function EvaluationResult({ data, t }: { data: EvalDisplayData; t: (key: string) => string }) {
  const hasDefects = data.defects && data.defects.length > 0;

  return (
    <div className="flex flex-col gap-3">
      {/* Dimension scores */}
      <div className="space-y-1">
        <ScoreBar label={t("agents.aiRoleDefinition")} value={data.scores?.roleDefinition} />
        <ScoreBar label={t("agents.aiInstructionClarity")} value={data.scores?.instructionClarity} />
        <ScoreBar label={t("agents.aiTaskScope")} value={data.scores?.taskScope} />
        <ScoreBar label={t("agents.aiScenarioCoverage")} value={data.scores?.scenarioCoverage} />
        <ScoreBar label={t("agents.aiOutputFormat")} value={data.scores?.outputFormat} />
        <ScoreBar label={t("agents.aiExpressionQuality")} value={data.scores?.expressionQuality} />
        <ScoreBar label={t("agents.aiSafety")} value={data.scores?.safety} />
      </div>

      {/* Summary */}
      {data.summary && <p className="text-muted-foreground text-xs leading-relaxed">{data.summary}</p>}

      {/* Defects */}
      {hasDefects && (
        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5">
            <AlertTriangle className="size-3 text-amber-500" />
            <p className="text-muted-foreground text-2xs font-medium tracking-wider uppercase">
              {t("agents.aiDefects")}
            </p>
            <Badge variant="secondary" className="text-2xs h-4 px-1">
              {data.defects!.length}
            </Badge>
          </div>
          <div className="space-y-1.5">
            {data.defects!.map((d, i) =>
              d?.type && d?.severity && d?.description ? <DefectItem key={i} defect={d as PromptDefect} t={t} /> : null,
            )}
          </div>
        </div>
      )}

      {/* Suggestions */}
      {data.suggestions && data.suggestions.length > 0 && (
        <div className="space-y-1">
          <p className="text-muted-foreground text-2xs font-medium tracking-wider uppercase">
            {t("agents.aiSuggestions")}
          </p>
          <ul className="space-y-1">
            {data.suggestions.map((s, i) =>
              s ? (
                <li key={i} className="text-foreground/80 text-2xs flex items-start gap-1.5 leading-snug">
                  <ArrowRight className="text-primary mt-0.5 size-3 shrink-0" />
                  <span>{s}</span>
                </li>
              ) : null,
            )}
          </ul>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Inner panel
// ---------------------------------------------------------------------------

function PromptEvaluatorPanelInner() {
  const { t } = useTranslation("admin");
  const { target, close } = usePromptEvaluatorStore();
  const openAIAssistant = useAIAssistantStore((s) => s.open);

  const [guidance, setGuidance] = useState("");
  const [contextExpanded, setContextExpanded] = useState(false);

  // Store final evaluation result for optimize-with-eval flow
  const finalEvalRef = useRef<{
    scores: PromptEvaluationScores;
    defects: PromptDefect[];
    suggestions: string[];
  } | null>(null);

  const evalApi = useObject({
    api: EVALUATE_API,
    schema: promptEvaluationSchema,
    credentials: "include",
    headers: (): Record<string, string> => {
      const token = getAuthToken();
      return token ? { Authorization: `Bearer ${token}` } : {};
    },
    onFinish: ({ object }) => {
      if (object) {
        finalEvalRef.current = {
          scores: object.scores,
          defects: object.defects,
          suggestions: object.suggestions,
        };
      }
    },
  });

  // Auto-scroll
  const scrollAreaRef = useRef<HTMLDivElement>(null);
  const { scrollRef, contentRef, scrollToBottom } = useStickToBottom({
    initial: "smooth",
    resize: "smooth",
  });

  useEffect(() => {
    const viewport = scrollAreaRef.current?.querySelector('[data-slot="scroll-area-viewport"]') as HTMLElement | null;
    scrollRef(viewport);
    return () => {
      scrollRef(null);
    };
  }, [scrollRef]);

  useEffect(() => {
    if (evalApi.isLoading) scrollToBottom();
  }, [evalApi.isLoading, evalApi.object, scrollToBottom]);

  if (!target) return null;

  const isEvaluating = evalApi.isLoading;
  const hasEval = finalEvalRef.current != null && !isEvaluating;
  const evalDisplay: EvalDisplayData | null = evalApi.object ?? finalEvalRef.current;

  function handleEvaluate() {
    finalEvalRef.current = null;
    evalApi.submit({
      content: target!.content,
      userGuidance: guidance.trim() || undefined,
      context: target!.agentContext,
    });
  }

  function handleOptimizeWithEval() {
    if (!target || !finalEvalRef.current) return;
    // Open AIAssistantPanel with evaluation context — preserve the agent context so the rewriter knows the toolkit.
    openAIAssistant({
      id: target.id,
      content: target.content,
      title: t("agents.aiOptimizeWithEval"),
      actions: ["optimize"],
      extraBody: {
        context: target.agentContext,
        evaluationContext: {
          scores: { ...finalEvalRef.current.scores } as Record<string, number>,
          defects: finalEvalRef.current.defects,
          suggestions: finalEvalRef.current.suggestions,
        },
      },
    });
    handleClose();
  }

  function handleClose() {
    if (isEvaluating) evalApi.stop();
    finalEvalRef.current = null;
    setGuidance("");
    close();
  }

  return (
    <Island className="flex w-96 shrink-0 flex-col">
      {/* ── Header + context ── */}
      <div className="shrink-0 px-3">
        {/* Title row */}
        <div className="flex h-10 items-center gap-1.5">
          <ChartNoAxesColumn className="text-muted-foreground size-3.5" />
          <span className="text-foreground text-xs font-medium">{t("agents.aiEvaluate")}</span>
          {target.contextSummary && (
            <span className="text-muted-foreground text-2xs truncate">· {target.contextSummary}</span>
          )}
          <div className="flex-1" />
          <Button variant="ghost" size="icon-sm" onClick={handleClose}>
            <X className="size-3.5" />
          </Button>
        </div>
        {/* Content preview (collapsible) */}
        {target.content && (
          <div className="pb-2">
            <button
              type="button"
              onClick={() => setContextExpanded((v) => !v)}
              className={cn(
                "bg-muted/40 text-2xs w-full rounded-md px-2 py-1.5 text-left transition-colors",
                "text-muted-foreground hover:text-foreground",
                !contextExpanded && "flex items-center gap-1.5",
              )}
            >
              {contextExpanded ? (
                <pre className="max-h-32 overflow-y-auto leading-relaxed whitespace-pre-wrap">{target.content}</pre>
              ) : (
                <>
                  <FileText className="size-3 shrink-0" />
                  <span className="min-w-0 flex-1 truncate">{target.content}</span>
                  <ChevronDown className="size-3 shrink-0" />
                </>
              )}
            </button>
          </div>
        )}
      </div>

      {/* ── Result area (streaming, scrollable) ── */}
      <ScrollAreaShadow ref={scrollAreaRef} className="min-h-0 flex-1 px-3" scrollBarSize={0}>
        <div ref={contentRef}>
          {evalApi.error && (
            <div className="rounded-md border border-red-200 bg-red-50 p-2 dark:border-red-900 dark:bg-red-950">
              <p className="text-destructive text-xs">{evalApi.error.message}</p>
            </div>
          )}
          {evalDisplay && <EvaluationResult data={evalDisplay} t={t} />}
        </div>
      </ScrollAreaShadow>

      {/* ── Bottom ── */}
      <div className="shrink-0 space-y-2 px-3 py-2">
        {/* Optimize with eval */}
        {hasEval && (
          <Button size="sm" className="h-7 w-full text-xs" onClick={handleOptimizeWithEval}>
            <PenLine className="size-3" />
            {t("agents.aiOptimizeWithEval")}
          </Button>
        )}

        {/* Input + action — single bordered container */}
        <div className="border-input overflow-hidden rounded-lg border">
          <Textarea
            value={guidance}
            onChange={(e) => setGuidance(e.target.value)}
            placeholder={t("agents.aiGuidancePlaceholder")}
            className="min-h-12 resize-none rounded-none border-0 text-xs leading-relaxed shadow-none focus-visible:ring-0"
            rows={2}
            disabled={isEvaluating}
          />
          <div className="flex items-center justify-end gap-1.5 px-2 pb-2">
            {isEvaluating ? (
              <Button size="xs" variant="outline" className="text-2xs h-7" onClick={() => evalApi.stop()}>
                <Square className="size-2.5" />
                {t("common:aiAssistant.stop")}
              </Button>
            ) : (
              <Button
                size="xs"
                variant="outline"
                className="text-2xs h-7"
                onClick={handleEvaluate}
                disabled={!target.content.trim()}
              >
                <Sparkles className="size-3" />
                {t("agents.aiEvaluate")}
              </Button>
            )}
          </div>
        </div>
      </div>
    </Island>
  );
}

// ---------------------------------------------------------------------------
// Outer wrapper
// ---------------------------------------------------------------------------

export function PromptEvaluatorPanel() {
  const { isOpen, target } = usePromptEvaluatorStore();

  if (!isOpen || !target) return null;

  return <PromptEvaluatorPanelInner />;
}
