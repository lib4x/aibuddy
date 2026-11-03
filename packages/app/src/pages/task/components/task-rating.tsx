import { useId, useState } from "react";
import { Star } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import type { TaskOverview } from "@aibuddy/common";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { SaveButton } from "@/components/ui/save-button";
import { Textarea } from "@/components/ui/textarea";
import { useTaskRating } from "@/hooks/queries/use-task";

export function TaskRatingForm({ taskId, overview }: { taskId: string; overview?: TaskOverview }) {
  const { t } = useTranslation("task");
  const groupId = useId();
  const mutation = useTaskRating(taskId);
  const [score, setScore] = useState(overview?.rating?.score ?? 0);
  const [comment, setComment] = useState(overview?.rating?.comment ?? "");
  const [allowTaskDataUsage, setAllowTaskDataUsage] = useState(overview?.rating?.allowTaskDataUsage ?? true);
  const [editing, setEditing] = useState(false);
  const save = async (skipComment = false) => {
    if (!score) return;
    try {
      await mutation.mutateAsync({
        executionId: overview?.latestCompletedExecutionId ?? null,
        messageId: overview?.latestCompletedMessageId ?? null,
        score,
        reasons: [],
        comment: skipComment ? "" : comment,
        allowTaskDataUsage,
      });
      setEditing(false);
      toast.success(t("rating.saved"));
    } catch {
      toast.error(t("rating.failed"));
    }
  };
  return (
    <div className="border-t px-5 py-4">
      <div className="flex items-center justify-between gap-2">
        <span id={groupId} className="text-muted-foreground shrink-0 text-sm font-medium whitespace-nowrap">
          {t("rating.label")}
        </span>
        <div role="radiogroup" aria-labelledby={groupId} className="flex shrink-0 items-center">
          {[1, 2, 3, 4, 5].map((value) => (
            <label key={value} className="relative flex size-5 cursor-pointer items-center justify-center rounded-sm">
              <input
                type="radio"
                name={groupId}
                value={value}
                checked={score === value}
                disabled={mutation.isPending}
                onChange={() => {
                  setScore(value);
                  setEditing(true);
                }}
                onClick={() => setEditing(true)}
                aria-label={t("rating.stars", { count: value })}
                className="peer sr-only"
              />
              <Star
                className={cn(
                  "fill-muted-foreground/25 text-muted-foreground/25 peer-focus-visible:outline-ring size-4 peer-focus-visible:outline-2",
                  score >= value && "fill-amber-500 text-amber-500",
                )}
              />
            </label>
          ))}
        </div>
      </div>
      {editing && (
        <div className="mt-3 space-y-3">
          <Textarea
            autoFocus
            aria-label={t("rating.comment")}
            placeholder={t("rating.comment")}
            maxLength={2000}
            value={comment}
            disabled={mutation.isPending}
            onChange={(event) => setComment(event.target.value)}
            className="bg-muted dark:bg-muted placeholder:text-muted-foreground/65 min-h-24 resize-none border-0 px-3 py-3 text-sm shadow-none focus-visible:ring-0"
          />
          <label className="text-muted-foreground flex cursor-pointer items-start gap-2 text-xs leading-relaxed">
            <Checkbox
              checked={allowTaskDataUsage}
              disabled={mutation.isPending}
              onCheckedChange={(checked) => setAllowTaskDataUsage(checked === true)}
              className="mt-0.5 data-[state=checked]:border-blue-500 data-[state=checked]:bg-blue-500"
            />
            <span>{t("rating.allowTaskDataUsage")}</span>
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              variant="outline"
              disabled={mutation.isPending}
              className="h-9 px-4 text-sm"
              onClick={() => void save(true)}
            >
              {t("rating.skipComment")}
            </Button>
            <SaveButton
              pending={mutation.isPending}
              label={t("rating.submit")}
              savingLabel={t("rating.saving")}
              className="h-9 px-5 text-sm"
              onClick={() => void save()}
            />
          </div>
        </div>
      )}
    </div>
  );
}
