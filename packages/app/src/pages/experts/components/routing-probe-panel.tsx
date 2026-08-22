import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

import {
  COLLISION_THRESHOLD,
  pickRoutingTarget,
  type DescriptionQuality,
  type RoutingCandidate,
} from "../routing-quality";
import { CardHeading, CheckList, InsetPanel, type CheckItem } from "./editor-primitives";

/**
 * Routing probe — the only honest test of a description: type a real request and
 * see which expert the lead agent would hand it to.
 *
 * The verdict separates four outcomes (nothing matches / two candidates tie / a
 * sibling wins / this one wins) because "it matched" alone hides the two failure
 * modes that actually bite: a tie makes the router waver, and a sibling win means
 * the description is missing the words users actually type.
 */
export function RoutingProbePanel({
  self,
  siblings,
  quality,
}: {
  self: RoutingCandidate;
  siblings: readonly RoutingCandidate[];
  quality: DescriptionQuality;
}) {
  const { t } = useTranslation("chat");
  const inputId = useId();
  const [query, setQuery] = useState("");

  const probe = pickRoutingTarget(query, self, siblings);
  const winnerIsSelf = probe.top?.id === self.id;

  const verdictLabel =
    probe.verdict === "empty"
      ? t("experts.editor.routing.idle")
      : probe.verdict === "no-match"
        ? t("experts.editor.routing.noMatch")
        : (probe.top?.slug ?? "");

  const verdictNote =
    probe.verdict === "empty"
      ? t("experts.editor.routing.idleNote")
      : probe.verdict === "no-match"
        ? t("experts.editor.routing.noMatchNote")
        : probe.verdict === "ambiguous"
          ? t("experts.editor.routing.ambiguousNote", { slug: probe.runnerUp?.slug ?? "" })
          : winnerIsSelf
            ? t("experts.editor.routing.selfNote")
            : t("experts.editor.routing.otherNote");

  const needsAttention =
    probe.verdict === "no-match" || probe.verdict === "ambiguous" || (probe.verdict === "matched" && !winnerIsSelf);

  const checks: CheckItem[] = quality.checks.map((check) => {
    if (check.id === "length") {
      return {
        id: check.id,
        ok: check.ok,
        label: t(`experts.editor.descCheck.length.${check.ok ? "ok" : "fail"}`, { count: quality.charCount }),
        hint: t("experts.editor.descCheck.length.hint"),
      };
    }
    if (check.id === "distinct") {
      return {
        id: check.id,
        ok: check.ok,
        label: check.ok
          ? t("experts.editor.descCheck.distinct.ok")
          : t("experts.editor.descCheck.distinct.fail", { slug: quality.nearestSlug ?? "" }),
        hint: t("experts.editor.descCheck.distinct.hint", { threshold: Math.round(COLLISION_THRESHOLD * 100) }),
      };
    }
    return {
      id: check.id,
      ok: check.ok,
      label: t(`experts.editor.descCheck.${check.id}.${check.ok ? "ok" : "fail"}`),
      hint: t(`experts.editor.descCheck.${check.id}.hint`),
    };
  });

  return (
    <InsetPanel className="flex flex-col gap-4">
      <CardHeading title={t("experts.editor.routing.title")} hint={t("experts.editor.routing.hint")} />

      <div className="flex flex-col gap-2">
        <label htmlFor={inputId} className="text-xs font-medium">
          {t("experts.editor.routing.queryLabel")}
        </label>
        <div className="flex gap-2">
          <Input
            id={inputId}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("experts.editor.routing.queryPlaceholder")}
            aria-describedby={`${inputId}-result`}
          />
          {query.length > 0 && (
            <Button type="button" variant="outline" onClick={() => setQuery("")}>
              {t("experts.editor.routing.clear")}
            </Button>
          )}
        </div>
      </div>

      {/* Live region: the verdict changes as the user types, so it must be announced. */}
      <div
        id={`${inputId}-result`}
        role="status"
        aria-live="polite"
        className={cn(
          "bg-card flex flex-col gap-1 rounded-md border border-l-2 px-3.5 py-3",
          needsAttention ? "border-l-amber-500" : "border-l-border",
        )}
      >
        <span className="text-muted-foreground text-xs">{t("experts.editor.routing.wouldGoTo")}</span>
        <span className="font-mono text-sm">{verdictLabel}</span>
        <span className="text-muted-foreground text-[11px] leading-relaxed text-pretty">{verdictNote}</span>
      </div>

      <div className="border-border/60 border-t pt-4">
        <CheckList items={checks} label={t("experts.editor.descCheck.listLabel")} />
      </div>
    </InsetPanel>
  );
}
