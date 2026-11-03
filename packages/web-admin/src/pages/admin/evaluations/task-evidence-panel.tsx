import { useTranslation } from "react-i18next";

import type { TaskEvaluationEvidence, TaskEvidenceCriterion, TaskEvidenceReview } from "@aibuddy/common";
import { Badge } from "@aibuddy/app/components/ui/badge";
import { Button } from "@aibuddy/app/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@aibuddy/app/components/ui/card";
import { useAdminTaskEvaluationEvidence } from "@aibuddy/web-admin/hooks/use-admin";

function Source({ item }: { item: TaskEvaluationEvidence }) {
  const { t } = useTranslation("evaluation");
  let excerpt = item.text;
  try {
    const data = JSON.parse(item.text);
    const value =
      data.summary ??
      data.path ??
      data.error ??
      (typeof data.output === "string"
        ? data.output
        : (data.output?.error ?? data.output?.message ?? data.output?.summary));
    excerpt = typeof value === "string" ? value : "";
  } catch {
    /* Plain-text evidence already provides a readable excerpt. */
  }
  return (
    <details className="border-border border-l-2 pl-3">
      <summary className="cursor-pointer text-xs">
        <span className="text-muted-foreground">
          {t(`evidence.kind.${item.kind}`)}
          {item.stepIndex != null ? ` · #${item.stepIndex + 1}` : ""}
        </span>
        {excerpt && (
          <span className="mt-1 block text-sm leading-relaxed">
            {excerpt.slice(0, 160)}
            {excerpt.length > 160 ? "…" : ""}
          </span>
        )}
      </summary>
      <pre className="mt-2 max-h-72 overflow-auto text-xs leading-relaxed break-words whitespace-pre-wrap">
        {item.text}
      </pre>
      <p className="text-muted-foreground mt-2 font-mono text-xs break-all">
        {item.id}
        {item.truncated ? ` · ${t("evidence.truncated")}` : ""}
      </p>
    </details>
  );
}

function Issue({ criterion, items }: { criterion: TaskEvidenceCriterion; items: Map<string, TaskEvaluationEvidence> }) {
  const { t } = useTranslation("evaluation");
  const related = [...new Set([...criterion.evidenceIds, ...criterion.failureIds])].flatMap((id) =>
    items.has(id) ? [items.get(id)!] : [],
  );
  return (
    <article className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <h3 className="text-sm leading-relaxed font-semibold">{criterion.condition}</h3>
        <Badge variant={criterion.status === "unmet" ? "destructive" : "outline"} className="shrink-0">
          {t(`evidence.status.${criterion.status}`)}
        </Badge>
      </div>
      {criterion.rationale.trim() && (
        <p className="text-muted-foreground text-sm leading-relaxed">{criterion.rationale}</p>
      )}
      {criterion.nextAction.trim() && (
        <div className="bg-muted/40 space-y-2 rounded-md p-3">
          <p className="text-sm leading-relaxed">
            <span className="mr-2 font-medium">{t("evidence.nextAction")}</span>
            {criterion.nextAction}
          </p>
          {criterion.verification.trim() && (
            <p className="text-muted-foreground text-sm leading-relaxed">
              <span className="mr-2 font-medium">{t("evidence.verification")}</span>
              {criterion.verification}
            </p>
          )}
        </div>
      )}
      {related.length > 0 && (
        <div className="space-y-3">
          {related.map((item) => (
            <Source key={item.id} item={item} />
          ))}
        </div>
      )}
      <details className="text-xs">
        <summary className="text-muted-foreground cursor-pointer">{t("evidence.sourceRequirement")}</summary>
        <blockquote className="mt-2 text-sm leading-relaxed">{criterion.requirementQuote}</blockquote>
      </details>
    </article>
  );
}

export function TaskEvidencePanel({
  taskId,
  review,
  loading,
}: {
  taskId: string;
  review: TaskEvidenceReview | null;
  loading: boolean;
}) {
  const { t } = useTranslation("evaluation");
  const sources = useAdminTaskEvaluationEvidence(taskId);
  const snapshot = review?.snapshot ?? sources.data;
  const stale = !!review && !!sources.data && review.snapshot.snapshotId !== sources.data.snapshotId;
  const pending =
    review?.criteria.filter((c) => c.status !== "met" && c.nextAction.trim() && c.verification.trim()) ?? [];
  const met = review?.criteria.filter((c) => c.status === "met") ?? [];
  const incomplete =
    review?.criteria.filter((c) => c.status !== "met" && (!c.nextAction.trim() || !c.verification.trim())) ?? [];
  const items = new Map(snapshot?.items.map((item) => [item.id, item]) ?? []);
  if (loading) return null;
  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between gap-3">
          <CardTitle>
            {t("evidence.title")}
            {pending.length > 0 ? ` · ${pending.length}` : ""}
          </CardTitle>
          {review && <span className="text-muted-foreground text-xs">{t("evidence.aiNote")}</span>}
        </div>
      </CardHeader>
      <CardContent className="space-y-5">
        {stale && (
          <p role="status" className="text-warning text-sm">
            {t("evidence.stale")}
          </p>
        )}
        {pending.length > 0 ? (
          <div className="divide-border space-y-5 divide-y">
            {pending.map((criterion) => (
              <div key={criterion.id} className="pb-5 last:pb-0">
                <Issue criterion={criterion} items={items} />
              </div>
            ))}
          </div>
        ) : (
          <p className="text-muted-foreground text-sm">
            {t(
              !review
                ? "evidence.noReview"
                : met.length > 0 && incomplete.length === 0
                  ? "evidence.noPending"
                  : "evidence.noActions",
            )}
          </p>
        )}
        {met.length > 0 && (
          <details>
            <summary className="text-muted-foreground cursor-pointer text-sm">
              {t("evidence.metCount", { count: met.length })}
            </summary>
            <div className="mt-4 space-y-6">
              {met.map((criterion) => (
                <Issue key={criterion.id} criterion={criterion} items={items} />
              ))}
            </div>
          </details>
        )}
        <details>
          <summary className="text-muted-foreground cursor-pointer text-xs">{t("evidence.diagnostics")}</summary>
          <div className="mt-4 space-y-4">
            {sources.isError && (
              <div role="alert">
                <p className="text-destructive text-sm">{t("page.loadError")}</p>
                <Button variant="ghost" size="sm" onClick={() => void sources.refetch()}>
                  {t("run.error.retry")}
                </Button>
              </div>
            )}
            {snapshot && (
              <>
                <p className="text-muted-foreground font-mono text-xs break-all">
                  {snapshot.snapshotId} · {new Date(snapshot.capturedAt).toLocaleString()}
                </p>
                {(snapshot.omitted || snapshot.items.some((item) => item.truncated)) && (
                  <p className="text-warning text-xs">{t("evidence.partial")}</p>
                )}
                {incomplete.map((criterion) => (
                  <Issue key={criterion.id} criterion={criterion} items={items} />
                ))}
                {snapshot.items.map((item) => (
                  <Source key={item.id} item={item} />
                ))}
              </>
            )}
          </div>
        </details>
      </CardContent>
    </Card>
  );
}
