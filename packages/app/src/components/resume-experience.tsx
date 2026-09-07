import { Pencil } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ExperienceEntry } from "@aibuddy/common";

import { durationLabel } from "@/lib/period";
import { cn } from "@/lib/utils";

/** A labelled bullet group — the 工作内容 / 工作业绩 blocks. Label omitted ⇒ bare bullets (sparse rows stay clean). */
function BulletGroup({ label, items }: { label?: string; items: string[] }) {
  return (
    <div className="mt-2.5 flex flex-col gap-1.5">
      {label ? <div className="text-muted-foreground text-xs font-semibold">{label}</div> : null}
      {items.map((it, j) => (
        <div key={j} className="flex items-start gap-2.5">
          <span className="bg-primary/60 mt-[7px] size-1 shrink-0 rounded-full" />
          <span className="text-muted-foreground flex-1 text-sm leading-[1.7] text-pretty">{it}</span>
        </div>
      ))}
    </div>
  );
}

/**
 * One work-experience entry on the resume timeline — the SINGLE shared renderer for
 * both the talent-pool detail (read-only) and the career resume (editable, passes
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
  const hasAchievements = (e.achievements?.length ?? 0) > 0;

  return (
    <div
      className={cn(
        "group relative pb-7 pl-6 last:pb-0",
        // Timeline rail: dot + connector both centered on ONE axis (left-[5px]) via
        // -translate-x-1/2, so neither the dot's size nor the line's width can drift
        // their centers apart (the earlier 0.5px offset came from independent left offsets).
        "before:bg-border before:absolute before:top-2.5 before:bottom-0 before:left-[5px] before:w-px before:-translate-x-1/2 last:before:hidden",
        muted && "opacity-60",
      )}
    >
      <span className="border-primary bg-card ring-card absolute top-1.5 left-[5px] size-2.5 -translate-x-1/2 rounded-full border-2 ring-4" />
      {/* Header row: company/title/dept on the LEFT, period aligned to its RIGHT (résumé
          convention) — not stacked above. `ml-auto` pins the period right; the edit
          affordance sits at the far corner and reserves its width (opacity toggle) so the
          period never jumps on hover. */}
      <div className="flex items-baseline gap-x-3">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
          <span className="text-primary text-base font-semibold">{e.company}</span>
          {e.title ? (
            <>
              <span className="text-border">│</span>
              <span className="text-foreground text-sm font-medium">{e.title}</span>
            </>
          ) : null}
          {meta ? <span className="text-muted-foreground text-xs">· {meta}</span> : null}
        </div>
        <span className="text-muted-foreground/80 ml-auto shrink-0 font-mono text-xs whitespace-nowrap">
          {e.period}
          {dur ? ` (${dur})` : ""}
        </span>
        {onEdit ? (
          <button
            type="button"
            onClick={onEdit}
            className="text-muted-foreground hover:text-primary inline-flex shrink-0 items-center gap-1 text-xs font-medium whitespace-nowrap opacity-0 transition-opacity group-hover:opacity-100"
          >
            <Pencil className="size-3" />
            {t("resume.act.edit")}
          </button>
        ) : null}
      </div>
      {e.summary ? (
        <p className="text-muted-foreground mt-2.5 text-sm leading-[1.75] text-pretty">{e.summary}</p>
      ) : null}
      {/* 工作内容 / 工作业绩 — labelled only when achievements exist (the split is meaningful); a
          content-only row keeps bare bullets so sparse talent-pool entries don't grow a lone heading. */}
      {e.projects && e.projects.length > 0 ? (
        <BulletGroup label={hasAchievements ? t("resume.expContent") : undefined} items={e.projects} />
      ) : null}
      {hasAchievements ? <BulletGroup label={t("resume.expAchievement")} items={e.achievements ?? []} /> : null}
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
