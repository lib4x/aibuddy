import { BadgeCheck, Link as LinkIcon, Mail, MessageCircleMore, Phone, SquarePen, type LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { Candidate } from "@aibuddy/common";

import { candidateAvatar } from "@/lib/candidate-avatar";
import { cn } from "@/lib/utils";

/** % of key resume fields filled — the "简历完整度". Shared by the header pill + diagnostics. */
export function resumeCompleteness(c: Candidate): number {
  const checks = [
    Boolean(c.name && c.headline),
    Boolean(c.summary),
    Boolean(c.expectedSalary),
    c.experience.length > 0,
    c.skills.length > 0,
    c.education.length > 0,
  ];
  return Math.round((checks.filter(Boolean).length / checks.length) * 100);
}

interface Contact {
  icon: LucideIcon;
  value?: string;
  /** Set ⇒ render as an external link (GitHub / site); unset ⇒ plain text with placeholder. */
  href?: string;
}

/** ISO → "YYYY-MM-DD" (stable, locale-independent). */
function toDate(iso: string): string {
  return iso.slice(0, 10);
}

/**
 * Resume sheet header (BOSS直聘-style): avatar + name + verified/valid/completeness
 * badges + source banner, a facts line, masked contacts, and (BD variant) a
 * provenance footer. Read-only presentational — the career page swaps it out for
 * its own form while editing; `onEdit` renders the top-right edit affordance.
 */
export function ResumeHeader({
  candidate: c,
  variant,
  onEdit,
}: {
  candidate: Candidate;
  variant: "bd" | "self";
  onEdit?: () => void;
}) {
  const { t } = useTranslation("career");
  const pct = resumeCompleteness(c);
  const isReady = c.status === "ready";
  const days = Math.max(0, Math.floor((Date.now() - new Date(c.updatedAt).getTime()) / 86_400_000));
  const updated = days === 0 ? t("resume.header.updatedToday") : t("resume.header.updatedAgo", { days });
  const sourceLabel = t(`resume.header.src.${c.source}`);
  const bannerNote = c.jobSearchStatus ?? c.intentNote ?? c.sourceNote;

  const facts = [
    c.gender ? t(`resume.header.gender.${c.gender}`) : null,
    typeof c.age === "number" ? t("resume.header.age", { age: c.age }) : null,
    t("resume.header.workYears", { years: c.years }),
    c.city ? t("resume.header.livesIn", { city: c.city }) : null,
    c.func || null,
    c.expectedSalary ? t("jobs.salary", { min: c.expectedSalary.min, max: c.expectedSalary.max }) : null,
  ].filter((x): x is string => Boolean(x));

  // Contacts + links share ONE list so they render in ONE aligned grid. The three fixed
  // channels always render (placeholder when empty); links (GitHub / site) append after
  // them and flow into the SAME columns — no separate, mismatched second row.
  const contacts: Contact[] = [
    { icon: Phone, value: c.phone },
    { icon: MessageCircleMore, value: c.wechat },
    { icon: Mail, value: c.email },
    ...c.links.map((l) => ({ icon: LinkIcon, value: l.label, href: l.url })),
  ];

  return (
    <header className="border-border relative border-b pb-5">
      {onEdit ? (
        <button
          type="button"
          onClick={onEdit}
          className="text-muted-foreground hover:text-primary hover:bg-muted absolute top-0 right-0 grid size-8 place-items-center rounded-md transition-colors"
          title={t("resume.act.edit")}
        >
          <SquarePen className="size-4" />
        </button>
      ) : null}

      <div className="flex items-start gap-4 pr-10">
        {/* avatar + updated-ago */}
        <div className="flex shrink-0 flex-col items-center gap-2">
          <img
            src={candidateAvatar(c.gender, c.id)}
            alt=""
            className="bg-muted size-14 shrink-0 rounded-full object-cover"
          />
          <span className="text-muted-foreground/70 text-xs whitespace-nowrap">{updated}</span>
        </div>

        <div className="min-w-0 flex-1">
          {/* name + status / completeness / source */}
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
            <h1 className="text-2xl leading-tight font-semibold tracking-tight">{c.name}</h1>
            {isReady ? <BadgeCheck className="text-success size-5 shrink-0" /> : null}
            <span
              className={cn(
                "rounded-full px-2.5 py-0.5 text-xs font-medium",
                isReady ? "text-success bg-success/10" : "text-muted-foreground bg-muted",
              )}
            >
              {isReady ? t("resume.header.valid") : t("resume.header.draft")}
            </span>
            <span className="text-muted-foreground bg-muted rounded-full px-2.5 py-0.5 text-xs font-medium tabular-nums">
              {t("resume.header.completeness", { pct })}
            </span>
            {bannerNote ? (
              <span className="text-success bg-success/10 rounded-md px-2.5 py-0.5 text-xs font-medium">
                {sourceLabel}：{bannerNote}
              </span>
            ) : null}
          </div>

          {/* facts, │-separated */}
          <div className="text-foreground mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            {facts.map((f, i) => (
              <span key={i} className="flex items-center gap-x-3">
                {i > 0 ? <span className="text-border select-none">│</span> : null}
                {f}
              </span>
            ))}
          </div>

          {/* contacts + links — ONE fixed 3-col grid so every channel aligns to the same
              columns; row 2 continues the same rhythm instead of a separate mismatched row */}
          <div className="text-muted-foreground mt-3.5 grid grid-cols-1 gap-x-8 gap-y-2 text-sm sm:grid-cols-3">
            {contacts.map(({ icon: Icon, value, href }, i) => (
              <span key={i} className="flex min-w-0 items-center gap-1.5">
                <Icon className="text-muted-foreground/60 size-4 shrink-0" />
                {href ? (
                  <a
                    href={href}
                    target="_blank"
                    rel="noreferrer"
                    className="text-foreground/80 hover:text-primary truncate"
                    title={value}
                  >
                    {value}
                  </a>
                ) : (
                  <span
                    className={cn("truncate tabular-nums", value ? "text-foreground/80" : "text-muted-foreground/50")}
                    title={value}
                  >
                    {value || t("resume.header.contactEmpty")}
                  </span>
                )}
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* provenance footer (BD view) */}
      {variant === "bd" ? (
        <div className="text-muted-foreground/70 mt-5 flex flex-wrap items-center gap-x-2 border-t border-dashed pt-3 text-xs">
          <span>
            {t("resume.header.created")}：{toDate(c.createdAt)}
          </span>
          <span className="text-border">｜</span>
          <span>
            {t("resume.header.source")}：{sourceLabel}
          </span>
          <span className="text-border">｜</span>
          <span>
            {t("resume.header.updated")}：{toDate(c.updatedAt)}
          </span>
        </div>
      ) : null}
    </header>
  );
}
