import { useRef, useState } from "react";
import { experimental_useObject as useObject } from "@ai-sdk/react";
import { AlertTriangle, ArrowRight, ChartNoAxesColumn, Loader2, PenLine, Sparkles, TriangleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { PromptAIResult, PromptDefect, PromptEvaluationScores } from "@zapvol/common";
import { promptEvaluationSchema } from "@zapvol/common";

import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { usePromptAI } from "@/hooks/queries/use-agent-prompt";

// ---------------------------------------------------------------------------
// Score bar
// ---------------------------------------------------------------------------

function ScoreBar({ label, value }: { label: string; value?: number }) {
  const resolved = value ?? 0;
  const hasValue = value != null;
  const color = resolved >= 80 ? "bg-green-500" : resolved >= 60 ? "bg-yellow-500" : "bg-red-500";
  return (
    <div className="flex items-center gap-2">
      <span className="text-muted-foreground w-20 shrink-0 text-[10px]">{label}</span>
      <div className="bg-muted h-1.5 flex-1 rounded-full">
        <div
          className={cn("h-full rounded-full transition-all", hasValue ? color : "bg-muted-foreground/20")}
          style={{ width: `${resolved}%` }}
        />
      </div>
      <span className="text-foreground w-6 shrink-0 text-right font-mono text-[10px]">{hasValue ? resolved : "—"}</span>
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
        <Badge variant={SEVERITY_BADGE[defect.severity]} className="h-4 px-1 text-[9px]">
          {t(`agents.aiSeverity${defect.severity[0].toUpperCase()}${defect.severity.slice(1)}`)}
        </Badge>
        <Badge variant="outline" className="h-4 px-1 text-[9px]">
          {t(`agents.aiDefect${defect.type[0].toUpperCase()}${defect.type.slice(1)}`)}
        </Badge>
      </div>
      <p className="text-foreground/80 text-[11px] leading-snug">{defect.description}</p>
      {defect.location && (
        <p className="text-muted-foreground mt-1 border-l-2 pl-2 font-mono text-[10px] italic">{defect.location}</p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Evaluation result display — supports partial (streaming) data
// ---------------------------------------------------------------------------

/** Loose shape that accepts both full results and useObject's deep-partial streaming output */
interface EvalDisplayData {
  scores?: {
    roleDefinition?: number;
    instructionClarity?: number;
    taskScope?: number;
    scenarioCoverage?: number;
    outputFormat?: number;
    expressionQuality?: number;
    safety?: number;
  };
  summary?: string;
  defects?: (
    | {
        type?: string;
        severity?: string;
        description?: string;
        location?: string;
      }
    | undefined
  )[];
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
      {data.summary && <p className="text-muted-foreground text-[11px] leading-relaxed">{data.summary}</p>}

      {/* Defects */}
      {hasDefects && (
        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5">
            <AlertTriangle className="size-3 text-amber-500" />
            <p className="text-muted-foreground text-[10px] font-medium tracking-wider uppercase">
              {t("agents.aiDefects")}
            </p>
            <Badge variant="secondary" className="h-4 px-1 text-[9px]">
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
          <p className="text-muted-foreground text-[10px] font-medium tracking-wider uppercase">
            {t("agents.aiSuggestions")}
          </p>
          <ul className="space-y-1">
            {data.suggestions.map((s, i) =>
              s ? (
                <li key={i} className="text-foreground/80 flex items-start gap-1.5 text-[11px] leading-snug">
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
// Main AI panel
// ---------------------------------------------------------------------------

export function PromptStudio({
  agentId,
  currentContent,
  onApply,
}: {
  agentId: string;
  currentContent: string;
  /** Called when AI generates/optimizes — content goes directly to editor */
  onApply: (content: string, note: string) => void;
}) {
  const { t } = useTranslation("admin");
  const promptAI = usePromptAI();

  const [userInput, setUserInput] = useState("");

  // Streaming evaluation via useObject
  const evalApi = useObject({
    api: `/api/agents/${agentId}/prompts/ai/evaluate-stream`,
    schema: promptEvaluationSchema,
    credentials: "include",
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

  // Store final evaluation result for optimize-with-eval flow
  const finalEvalRef = useRef<{
    scores: PromptEvaluationScores;
    defects: PromptDefect[];
    suggestions: string[];
  } | null>(null);

  const isEvaluating = evalApi.isLoading;
  const isPending = promptAI.isPending || isEvaluating;
  const hasContent = currentContent.trim().length > 0;
  const hasEval = finalEvalRef.current != null && !isEvaluating;

  // Build display data from streaming partial object
  const evalDisplay: EvalDisplayData | null = evalApi.object ?? (finalEvalRef.current ? finalEvalRef.current : null);

  // Contextual placeholder for the unified input
  const placeholder = hasEval
    ? t("agents.aiGuidancePlaceholder")
    : hasContent
      ? t("agents.aiSupplementPlaceholder")
      : t("agents.aiRequirementsPlaceholder");

  function handleGenerate() {
    finalEvalRef.current = null;
    promptAI.mutate(
      { agentId, data: { action: "generate", userGuidance: userInput.trim() || undefined } },
      {
        onSuccess: (result) => {
          onApply(result.content, "AI generated");
        },
      },
    );
  }

  function handleOptimize() {
    if (!hasContent) return;
    finalEvalRef.current = null;
    promptAI.mutate(
      { agentId, data: { action: "optimize", content: currentContent, userGuidance: userInput.trim() || undefined } },
      {
        onSuccess: (result) => {
          onApply(result.content, "AI optimized");
        },
      },
    );
  }

  function handleEvaluate() {
    if (!hasContent) return;
    finalEvalRef.current = null;
    evalApi.submit({ content: currentContent });
  }

  function handleOptimizeWithEval() {
    if (!hasContent || !finalEvalRef.current) return;
    const evaluationContext = {
      scores: { ...finalEvalRef.current.scores } as Record<string, number>,
      defects: finalEvalRef.current.defects,
      suggestions: finalEvalRef.current.suggestions,
    };
    promptAI.mutate(
      {
        agentId,
        data: {
          action: "optimize",
          content: currentContent,
          userGuidance: userInput.trim() || undefined,
          evaluationContext,
        },
      },
      {
        onSuccess: (result) => {
          onApply(result.content, "AI optimized (eval-guided)");
          finalEvalRef.current = null;
        },
      },
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* ── Top: input + actions ── */}
      <div className="shrink-0 space-y-2">
        {/* Unified input */}
        <Textarea
          value={userInput}
          onChange={(e) => setUserInput(e.target.value)}
          placeholder={placeholder}
          aria-label={t("agents.aiGuidanceLabel")}
          className="min-h-14 resize-none text-[11px] leading-relaxed"
          disabled={isPending}
        />

        {/* Action buttons */}
        <div className="flex gap-1.5">
          <Button
            size="xs"
            variant="outline"
            className="h-7 flex-1 text-[10px]"
            onClick={handleGenerate}
            disabled={isPending}
          >
            {promptAI.isPending && promptAI.variables?.data.action === "generate" ? (
              <Loader2 className="size-3 animate-spin" />
            ) : (
              <Sparkles className="size-3" />
            )}
            {t("agents.aiGenerate")}
          </Button>
          <Button
            size="xs"
            variant="outline"
            className="h-7 flex-1 text-[10px]"
            onClick={handleOptimize}
            disabled={!hasContent || isPending}
          >
            {promptAI.isPending && promptAI.variables?.data.action === "optimize" && !hasEval ? (
              <Loader2 className="size-3 animate-spin" />
            ) : (
              <PenLine className="size-3" />
            )}
            {t("agents.aiOptimize")}
          </Button>
          <Button
            size="xs"
            variant="outline"
            className="h-7 flex-1 text-[10px]"
            onClick={handleEvaluate}
            disabled={!hasContent || isPending}
          >
            {isEvaluating ? <Loader2 className="size-3 animate-spin" /> : <ChartNoAxesColumn className="size-3" />}
            {t("agents.aiEvaluate")}
          </Button>
        </div>
      </div>

      {/* ── Middle: scrollable results ── */}
      {(promptAI.isError || evalApi.error || evalDisplay) && (
        <div className="mt-2 min-h-0 flex-1 overflow-y-auto pb-3">
          {promptAI.isError && (
            <div className="rounded-md border border-red-200 bg-red-50 p-2 dark:border-red-900 dark:bg-red-950">
              <p className="text-destructive text-[11px]">{promptAI.error.message}</p>
            </div>
          )}
          {evalApi.error && (
            <div className="rounded-md border border-red-200 bg-red-50 p-2 dark:border-red-900 dark:bg-red-950">
              <p className="text-destructive text-[11px]">{evalApi.error.message}</p>
            </div>
          )}
          {evalDisplay && <EvaluationResult data={evalDisplay} t={t} />}
        </div>
      )}

      {/* ── Bottom: eval-guided optimize (fixed) ── */}
      {hasEval && (
        <div className="flex h-10 shrink-0 items-center">
          <Button size="sm" className="h-7 w-full text-[10px]" onClick={handleOptimizeWithEval} disabled={isPending}>
            {promptAI.isPending && promptAI.variables?.data.action === "optimize" && hasEval ? (
              <Loader2 className="size-3 animate-spin" />
            ) : (
              <PenLine className="size-3" />
            )}
            {t("agents.aiOptimizeWithEval")}
          </Button>
        </div>
      )}
    </div>
  );
}
