import { ExternalLink, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button } from "@aibuddy/app/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@aibuddy/app/components/ui/card";
import { SaveButton } from "@aibuddy/app/components/ui/save-button";
import { useRouter } from "@aibuddy/app/context/router-context";
import { usePermission } from "@aibuddy/app/hooks/use-auth";
import type { AdminTaskDetail, AdminTaskStep } from "@aibuddy/web-admin/contracts/admin.contract";
import { useRequestTaskJudge } from "@aibuddy/web-admin/hooks/use-admin";
import { useAdminAction } from "@aibuddy/web-admin/hooks/use-admin-action";

import { RunView } from "../../evaluations/run-view";
import { formatDateTime, formatTokens } from "../task-format";

export function EvalPanel({
  task,
  steps,
  enabled,
}: {
  task: AdminTaskDetail;
  steps: AdminTaskStep[] | undefined;
  enabled: boolean;
}) {
  const { t, i18n } = useTranslation("admin");
  const { navigate } = useRouter();
  const canEvaluate = useAdminAction("tasks.evaluate");
  const canReadOverview = usePermission("evaluations:read");
  const judge = useRequestTaskJudge();
  const rows = steps ?? [];
  const errors = rows.filter((s) => s.finishReason === "error" || s.finishReason === "content-filter");
  const truncated = rows.filter((s) => s.finishReason === "length");
  const stamp = (time: number) => formatDateTime(time, i18n.language);
  // This is a conservative freshness hint: no execution snapshot/version is stored yet.
  const staleInitial =
    !!task.evalResult && (task.isActive || (task.lastMessageAt ?? task.createdAt) > task.evalResult.judgedAt);
  const facts = [
    [t("tasks.detail.review.status"), t(`tasks.status.${task.status}`)],
    [t("tasks.detail.review.steps"), steps ? String(rows.length) : "—"],
    [t("tasks.detail.review.errors"), steps ? String(errors.length) : "—"],
    [t("tasks.detail.review.truncated"), steps ? String(truncated.length) : "—"],
    [t("tasks.detail.review.tokens"), formatTokens(task.usage.totalTokens)],
  ];
  return (
    <div className="space-y-5">
      <div className="flex justify-end">
        {canReadOverview && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => navigate(`/admin/evaluations?view=run&taskId=${encodeURIComponent(task.id)}`)}
          >
            <ExternalLink className="size-4" />
            {t("tasks.detail.review.openTask")}
          </Button>
        )}
      </div>
      {enabled && <RunView taskId={task.id} allowJudge={!task.isActive} />}
      <details>
        <summary className="text-muted-foreground cursor-pointer text-sm">
          {t("tasks.detail.review.supplementary")}
        </summary>
        <div className="mt-4 space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>{t("tasks.detail.review.factsTitle")}</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="grid gap-4 sm:grid-cols-3 lg:grid-cols-5">
                {facts.map(([label, value]) => (
                  <div key={label}>
                    <dt className="text-muted-foreground text-xs">{label}</dt>
                    <dd className="mt-1 text-sm font-medium tabular-nums">{value}</dd>
                  </div>
                ))}
              </dl>
              {steps === undefined && (
                <p className="text-muted-foreground mt-3 text-xs">{t("tasks.detail.review.missingSteps")}</p>
              )}
              {(errors.length > 0 || truncated.length > 0) && (
                <div className="mt-4 flex flex-wrap gap-2">
                  {[...errors, ...truncated].map((s) => (
                    <Button
                      key={`${s.messageId}:${s.stepIndex}`}
                      variant="outline"
                      size="sm"
                      onClick={() => navigate("?tab=steps")}
                    >
                      #{s.stepIndex + 1} · {s.finishReason}
                    </Button>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>{t("tasks.detail.review.initialTitle")}</CardTitle>
              <CardDescription>{t("tasks.detail.review.initialHint")}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {task.evalResult ? (
                <>
                  <p className="text-sm font-medium">{t(`tasks.detail.review.verdict.${task.evalResult.verdict}`)}</p>
                  <p className="text-sm leading-relaxed">{task.evalResult.reason}</p>
                  <p className="text-muted-foreground text-xs">
                    {task.evalResult.modelId} · {stamp(task.evalResult.judgedAt)} ·{" "}
                    {t("tasks.detail.review.confidence", { value: Math.round(task.evalResult.confidence * 100) })}
                  </p>
                  {staleInitial && <p className="text-warning text-sm">{t("tasks.detail.review.stale")}</p>}
                </>
              ) : (
                <>
                  <p className="text-muted-foreground text-sm">
                    {t(task.isActive ? "tasks.detail.review.active" : "tasks.detail.review.notEvaluated")}
                  </p>
                  <SaveButton
                    size="sm"
                    variant="outline"
                    icon={RefreshCw}
                    label={t("tasks.detail.review.requestInitial")}
                    pending={judge.isPending}
                    disabled={!canEvaluate || task.isActive}
                    onClick={() => judge.mutate(task.id)}
                  />
                </>
              )}
              {judge.isError && (
                <p role="alert" className="text-destructive text-sm">
                  {t("tasks.detail.review.requestError")}
                </p>
              )}
            </CardContent>
          </Card>
        </div>
      </details>
    </div>
  );
}
