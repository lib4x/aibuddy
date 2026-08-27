import { Pencil } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ExperienceEntry } from "@aibuddy/common";

import { durationLabel } from "@/lib/period";
import { cn } from "@/lib/utils";

/**
 * One work-experience entry on the résumé timeline — the SINGLE shared renderer for
 * both the talent-pool detail (read-only) and the career résumé (editable, passes
 * `onEdit` for the hover edit affordance + `muted` to dim non-editing rows). Change
 * the experience design here once; both surfaces update. Uses CSS `last:` selectors
 * for the connector/padding so it needs no index/last prop — entries are siblings.
 */
export function ResumeExperienceItem({
  entry: e,
  onEdit,
  muted,
}: {
  entry: ExperienceEntry;
  onEdit?: () => void;
  muted?: boolean;
}) {
  const { t } = useTranslation("career");
  const { t: tw } = useTranslation("workbench");
  const dur = durationLabel(e.period, tw);
  // Department / team size ride inline after the title — never an orphan sub-line.
  const meta = [e.department, e.teamSize ? t("resume.team", { size: e.teamSize }) : null].filter(Boolean).join(" · ");

  return (
    <div
      className={cn(
        "group relative pb-7 pl-6 last:pb-0",
        "before:bg-border before:absolute before:top-2.5 before:bottom-0 before:left-[5px] before:w-px last:before:hidden",
        muted && "opacity-60",
      )}
    >
      <span className="border-primary bg-card ring-card absolute top-1.5 left-0 size-2.5 rounded-full border-2 ring-4" />
      <div className="flex items-center gap-2">
        <span className="text-muted-foreground font-mono text-xs">
          {e.period}
          {dur ? ` (${dur})` : ""}
        </span>
        {onEdit ? (
          <button
            type="button"
            onClick={onEdit}
            className="text-muted-foreground hover:text-primary ml-auto inline-flex items-center gap-1 text-xs font-medium whitespace-nowrap opacity-0 transition-opacity group-hover:opacity-100"
          >
            <Pencil className="size-3" />
            {t("resume.act.edit")}
          </button>
        ) : null}
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
        <span className="text-primary text-base font-semibold">{e.company}</span>
        {e.title ? (
          <>
            <span className="text-border">│</span>
            <span className="text-foreground text-sm font-medium">{e.title}</span>
          </>
        ) : null}
        {meta ? <span className="text-muted-foreground text-xs">· {meta}</span> : null}
      </div>
      {e.summary ? (
        <div className="mt-2.5 text-sm leading-[1.75] text-pretty">
          <span className="text-foreground font-medium">{t("resume.workContent")}</span>
          <span className="text-muted-foreground">{e.summary}</span>
        </div>
      ) : null}
      {e.projects && e.projects.length > 0 ? (
        <div className="mt-2 flex flex-col gap-1.5">
          {e.projects.map((p, j) => (
            <div key={j} className="flex items-start gap-2.5">
              <span className="bg-primary/60 mt-[7px] size-1 shrink-0 rounded-full" />
              <span className="text-muted-foreground flex-1 text-sm leading-[1.7] text-pretty">{p}</span>
            </div>
          ))}
        </div>
      ) : null}
      {e.stack && e.stack.length > 0 ? (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {e.stack.map((s, j) => (
            <span key={j} className="bg-muted text-muted-foreground rounded-sm px-2 py-0.5 text-xs">
              {s}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}
