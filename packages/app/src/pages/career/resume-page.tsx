import { useState, type ReactNode } from "react";
import { Award, GraduationCap, Languages as LanguagesIcon, ListChecks, Pencil, Plus, X } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { Candidate, ExtractCandidateInput, Gender, IntentLevel } from "@aibuddy/common";

import { cn } from "@/lib/utils";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { ResumeExperienceItem } from "@/components/resume-experience";
import { ResumeHeader } from "@/components/resume-header";
import { ResumeSkills } from "@/components/resume-skills";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SaveButton } from "@/components/ui/save-button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useMyCandidate, useSaveMyCandidate } from "@/hooks/queries/use-career";

type Draft = ExtractCandidateInput;
type ExpEntry = NonNullable<Draft["experience"]>[number];
type EduEntry = NonNullable<Draft["education"]>[number];
/** Section key, or `exp-<index>` for a single experience entry in edit. */
type Editing = string | null;

const INTENTS: IntentLevel[] = ["high", "medium", "low"];
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

/** Full editable snapshot from the committed candidate (all sections, so a save never drops one). */
function toDraft(c: Candidate): Draft {
  return {
    name: c.name,
    headline: c.headline,
    currentCompany: c.currentCompany,
    gender: c.gender,
    age: c.age,
    city: c.city,
    years: c.years,
    func: c.func,
    industry: c.industry,
    phone: c.phone,
    email: c.email,
    wechat: c.wechat,
    summary: c.summary,
    experience: c.experience.map((e) => ({
      period: e.period,
      company: e.company,
      title: e.title,
      summary: e.summary,
      department: e.department,
      teamSize: e.teamSize,
      reportsTo: e.reportsTo,
      compensation: e.compensation,
      leaveReason: e.leaveReason,
      stack: e.stack ? [...e.stack] : [],
      projects: e.projects ? [...e.projects] : [],
      achievements: e.achievements ? [...e.achievements] : [],
    })),
    education: c.education.map((e) => ({ ...e })),
    skills: c.skills.map((s) => ({ ...s })),
    highlights: [...c.highlights],
    certifications: [...c.certifications],
    languages: [...c.languages],
    expectedSalary: c.expectedSalary,
    intent: c.intent,
    // Showcase blocks — carried through so a full-PUT save never drops them (no inline editor yet).
    links: c.links.map((l) => ({ ...l })),
    positioning: c.positioning.map((p) => ({ ...p })),
    practices: c.practices.map((pr) => ({ ...pr, points: pr.points.map((pt) => ({ ...pt })) })),
    projects: c.projects.map((p) => ({
      ...p,
      facts: p.facts.map((f) => ({ ...f })),
      highlights: p.highlights.map((h) => ({ ...h })),
      stack: [...p.stack],
    })),
    interests: [...c.interests],
  };
}

/** Trim empties before persisting. */
function toInput(d: Draft): ExtractCandidateInput {
  return {
    ...d,
    experience: (d.experience ?? []).map((e) => ({
      ...e,
      projects: (e.projects ?? []).map((p) => p.trim()).filter(Boolean),
      achievements: (e.achievements ?? []).map((a) => a.trim()).filter(Boolean),
      stack: (e.stack ?? []).map((s) => s.trim()).filter(Boolean),
    })),
    education: (d.education ?? []).filter((e) => e.school.trim() || e.degree.trim()),
    skills: (d.skills ?? []).filter((s) => s.name.trim()),
    highlights: (d.highlights ?? []).map((h) => h.trim()).filter(Boolean),
    certifications: (d.certifications ?? []).map((c) => c.trim()).filter(Boolean),
    languages: (d.languages ?? []).map((l) => l.trim()).filter(Boolean),
  };
}

function newExp(): ExpEntry {
  return { period: "", company: "", title: "", department: "", summary: "", stack: [], projects: [], achievements: [] };
}

export function ResumePage() {
  const { t } = useTranslation("career");
  const { data: candidate, isLoading } = useMyCandidate();
  const save = useSaveMyCandidate();

  const [editing, setEditing] = useState<Editing>(null);
  const [draft, setDraft] = useState<Draft | null>(null);

  function startEdit(section: string, seed?: (d: Draft) => void) {
    if (!candidate) return;
    const d = toDraft(candidate);
    seed?.(d);
    setDraft(d);
    setEditing(section);
  }
  function cancel() {
    setEditing(null);
    setDraft(null);
  }
  function commit() {
    if (!draft) return;
    save.mutate(toInput(draft), {
      onSuccess: () => {
        setEditing(null);
        setDraft(null);
      },
    });
  }
  const patch = (fn: (d: Draft) => void) =>
    setDraft((d) => {
      if (!d) return d;
      const next = clone(d);
      fn(next);
      return next;
    });

  const ctx: Omit<Ctx, "candidate"> & { candidate: Candidate | null | undefined } = {
    candidate,
    editing,
    draft,
    patch,
    startEdit,
    cancel,
    commit,
    save,
  };

  return (
    <div className="bg-background relative flex min-w-0 flex-1 flex-col">
      <NavPanelHeader
        left={<span className="truncate text-sm font-semibold">{t("resume.title")}</span>}
        right={
          candidate ? (
            <span
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium",
                candidate.status === "ready" ? "text-success bg-success/10" : "text-muted-foreground bg-muted",
              )}
            >
              <span
                className={cn(
                  "size-1.5 rounded-full",
                  candidate.status === "ready" ? "bg-success" : "bg-muted-foreground",
                )}
              />
              {candidate.status === "ready" ? t("resume.ready") : t("resume.shallow")}
            </span>
          ) : null
        }
      />
      <ScrollArea className="h-full w-full">
        <div className="w-full px-5 py-6 xl:px-8">
          {isLoading ? (
            <Skeleton className="h-[70vh] w-full rounded-2xl" />
          ) : !candidate ? (
            <p className="text-muted-foreground py-16 text-center text-sm">{t("resume.empty")}</p>
          ) : (
            <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_312px]">
              {/* ── The resume sheet ── */}
              <article className="card rounded-2xl px-7 pt-9 pb-11 sm:px-12 sm:pt-11">
                {/* Standard résumé order: 个人信息 → 个人优势 → 工作经历 → 项目经历 → 教育 → 证书 →
                    专业技能 → 兴趣. 能力定位 folds into 个人优势; 研发实践 dropped (see resume-standardization). */}
                <Hero {...(ctx as Ctx)} />
                <SummarySection {...(ctx as Ctx)} />
                <ExperienceSection {...(ctx as Ctx)} />
                <ProjectsSection c={candidate} />
                <EducationSection {...(ctx as Ctx)} />
                <div className="grid grid-cols-1 gap-x-10 sm:grid-cols-2">
                  <ChipSection section="certs" field="certifications" {...(ctx as Ctx)} />
                  <ChipSection section="languages" field="languages" {...(ctx as Ctx)} />
                </div>
                <SkillsSection {...(ctx as Ctx)} />
                <InterestsSection c={candidate} />
              </article>
              {/* ── Side rail ── */}
              <aside className="flex flex-col gap-4">
                <Diagnostics candidate={candidate} />
              </aside>
            </div>
          )}
        </div>
      </ScrollArea>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// Shared
// ─────────────────────────────────────────────────────────────

interface Ctx {
  candidate: Candidate;
  editing: Editing;
  draft: Draft | null;
  patch: (fn: (d: Draft) => void) => void;
  startEdit: (section: string, seed?: (d: Draft) => void) => void;
  cancel: () => void;
  commit: () => void;
  save: ReturnType<typeof useSaveMyCandidate>;
}

function EditLink({ onClick, className }: { onClick: () => void; className?: string }) {
  const { t } = useTranslation("career");
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "text-muted-foreground hover:text-primary inline-flex items-center gap-1 text-xs font-medium whitespace-nowrap",
        className,
      )}
    >
      <Pencil className="size-3" />
      {t("resume.act.edit")}
    </button>
  );
}

/** Resume-sheet section rule: label + extending hairline + optional edit link / action. */
function Section({
  id,
  title,
  onEdit,
  action,
  children,
}: {
  id: string;
  title: string;
  onEdit?: () => void;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section id={`sec-${id}`} className="mt-9 scroll-mt-4">
      <div className="mb-4 flex items-center gap-3">
        <span className="text-xs font-semibold tracking-widest uppercase">{title}</span>
        <span className="bg-border h-px flex-1" />
        {onEdit ? <EditLink onClick={onEdit} /> : null}
        {action}
      </div>
      {children}
    </section>
  );
}

/**
 * Tasteful empty-state for a CORE section (summary / experience / skills / education /
 * certs / languages) — a soft dashed placeholder that reads as "designed & pending",
 * so a sparse résumé still looks intentional rather than broken. Optional showcase
 * sections (positioning / projects / practices / interests) don't use this — they hide
 * entirely when empty, since not everyone has them.
 */
function EmptyHint({ text }: { text: string }) {
  return (
    <div className="border-border/60 text-muted-foreground/50 rounded-lg border border-dashed px-4 py-5 text-center text-sm">
      {text}
    </div>
  );
}

function EditFooter({ ctx }: { ctx: Ctx }) {
  const { t } = useTranslation("career");
  return (
    <div className="mt-4 flex justify-end gap-2.5">
      <Button type="button" variant="outline" size="sm" onClick={ctx.cancel} disabled={ctx.save.isPending}>
        {t("resume.act.cancel")}
      </Button>
      <SaveButton pending={ctx.save.isPending} label={t("resume.act.done")} onClick={ctx.commit} size="sm" />
    </div>
  );
}

function EditCard({ children }: { children: ReactNode }) {
  return <div className="bg-muted/40 border-border mt-1 rounded-xl border p-5">{children}</div>;
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="text-muted-foreground mb-1.5 block text-xs">
        {label}
        {hint ? <span className="text-muted-foreground/60"> · {hint}</span> : null}
      </span>
      {children}
    </label>
  );
}

function ChipInput({
  items,
  onChange,
  placeholder,
}: {
  items: string[];
  onChange: (next: string[]) => void;
  placeholder: string;
}) {
  const [v, setV] = useState("");
  const add = () => {
    const trimmed = v.trim();
    if (!trimmed) return;
    onChange([...items, trimmed]);
    setV("");
  };
  return (
    <div className="border-input focus-within:border-ring flex flex-wrap items-center gap-2 rounded-md border bg-transparent p-2">
      {items.map((it, i) => (
        <span key={i} className="bg-muted inline-flex items-center gap-1.5 rounded-md py-1 pr-1.5 pl-2.5 text-xs">
          {it}
          <button
            type="button"
            onClick={() => onChange(items.filter((_, j) => j !== i))}
            className="text-muted-foreground hover:text-destructive grid size-4 place-items-center rounded-full"
          >
            <X className="size-3" />
          </button>
        </span>
      ))}
      <input
        value={v}
        onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            add();
          }
        }}
        placeholder={placeholder}
        className="placeholder:text-muted-foreground/70 min-w-[110px] flex-1 bg-transparent px-1 text-sm outline-none"
      />
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// Hero (name header + basics) — doubles as the "个人信息" editor
// ─────────────────────────────────────────────────────────────

function Hero(ctx: Ctx) {
  const { t } = useTranslation("career");
  const { candidate: c, editing, draft, patch } = ctx;

  if (editing === "profile" && draft) {
    return (
      <EditCard>
        <div className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
          <Field label={t("resume.field.name")}>
            <Input value={draft.name} onChange={(e) => patch((d) => (d.name = e.target.value))} />
          </Field>
          <Field label={t("resume.field.intent")}>
            <Select
              value={draft.intent ?? undefined}
              onValueChange={(v) => patch((d) => (d.intent = v as IntentLevel))}
            >
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {INTENTS.map((v) => (
                  <SelectItem key={v} value={v}>
                    {t(`resume.intent.${v}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label={t("resume.field.headline")}>
            <Input value={draft.headline} onChange={(e) => patch((d) => (d.headline = e.target.value))} />
          </Field>
          <Field label={t("resume.field.currentCompany")}>
            <Input
              value={draft.currentCompany ?? ""}
              onChange={(e) => patch((d) => (d.currentCompany = e.target.value))}
            />
          </Field>
          <Field label={t("resume.field.gender")}>
            <Select value={draft.gender ?? undefined} onValueChange={(v) => patch((d) => (d.gender = v as Gender))}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(["male", "female"] as const).map((g) => (
                  <SelectItem key={g} value={g}>
                    {t(`resume.header.gender.${g}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label={t("resume.field.age")}>
            <Input
              type="number"
              value={draft.age ?? ""}
              onChange={(e) => patch((d) => (d.age = Number(e.target.value) || undefined))}
            />
          </Field>
          <Field label={t("resume.field.city")}>
            <Input value={draft.city ?? ""} onChange={(e) => patch((d) => (d.city = e.target.value))} />
          </Field>
          <Field label={t("resume.field.years")}>
            <Input
              type="number"
              value={draft.years}
              onChange={(e) => patch((d) => (d.years = Number(e.target.value) || 0))}
            />
          </Field>
          <Field label={t("resume.field.func")}>
            <Input value={draft.func} onChange={(e) => patch((d) => (d.func = e.target.value))} />
          </Field>
          <Field label={t("resume.field.industry")}>
            <Input value={draft.industry ?? ""} onChange={(e) => patch((d) => (d.industry = e.target.value))} />
          </Field>
          <Field label={t("resume.field.phone")}>
            <Input value={draft.phone ?? ""} onChange={(e) => patch((d) => (d.phone = e.target.value))} />
          </Field>
          <Field label={t("resume.field.email")}>
            <Input value={draft.email ?? ""} onChange={(e) => patch((d) => (d.email = e.target.value))} />
          </Field>
          <Field label={t("resume.field.wechat")}>
            <Input value={draft.wechat ?? ""} onChange={(e) => patch((d) => (d.wechat = e.target.value))} />
          </Field>
          <Field label={t("resume.field.expectedSalary")}>
            <div className="flex items-center gap-2">
              <Input
                type="number"
                value={draft.expectedSalary?.min ?? ""}
                onChange={(e) =>
                  patch((d) => {
                    const min = Number(e.target.value) || 0;
                    d.expectedSalary = { min, max: d.expectedSalary?.max ?? min };
                  })
                }
              />
              <span className="text-muted-foreground">–</span>
              <Input
                type="number"
                value={draft.expectedSalary?.max ?? ""}
                onChange={(e) =>
                  patch((d) => {
                    const max = Number(e.target.value) || 0;
                    d.expectedSalary = { min: d.expectedSalary?.min ?? max, max };
                  })
                }
              />
            </div>
          </Field>
        </div>
        <EditFooter ctx={ctx} />
      </EditCard>
    );
  }

  return <ResumeHeader candidate={c} variant="self" onEdit={() => ctx.startEdit("profile")} />;
}

// ─────────────────────────────────────────────────────────────
// Summary + highlights
// ─────────────────────────────────────────────────────────────

function SummarySection(ctx: Ctx) {
  const { t } = useTranslation("career");
  const { candidate: c, editing, draft, patch } = ctx;
  if (editing === "summary" && draft) {
    return (
      <Section id="summary" title={t("resume.sections.summary")}>
        <EditCard>
          <Field label={t("resume.sections.summary")}>
            <Textarea rows={5} value={draft.summary} onChange={(e) => patch((d) => (d.summary = e.target.value))} />
          </Field>
          <div className="mt-4">
            <Field label={t("resume.highlights")} hint={t("resume.hint.content")}>
              <Textarea
                rows={4}
                value={(draft.highlights ?? []).join("\n")}
                onChange={(e) => patch((d) => (d.highlights = e.target.value.split("\n")))}
              />
            </Field>
          </div>
          <EditFooter ctx={ctx} />
        </EditCard>
      </Section>
    );
  }
  const isEmpty = !c.summary && c.highlights.length === 0 && c.positioning.length === 0;
  return (
    <Section id="summary" title={t("resume.sections.summary")} onEdit={() => ctx.startEdit("summary")}>
      {isEmpty ? <EmptyHint text={t("resume.hint.emptySummary")} /> : null}
      {c.summary ? <p className="text-foreground/90 text-sm leading-loose text-pretty">{c.summary}</p> : null}
      {/* 能力定位 folded in — label + value rows (was a standalone showcase section). */}
      {c.positioning.length > 0 ? (
        <div className="mt-3.5 flex flex-col gap-2.5">
          {c.positioning.map((p, i) => (
            <div key={i} className="flex flex-col gap-0.5 sm:flex-row sm:gap-3">
              <span className="text-foreground min-w-24 shrink-0 text-sm font-medium">{p.label}</span>
              <span className="text-muted-foreground flex-1 text-sm leading-relaxed text-pretty">{p.value}</span>
            </div>
          ))}
        </div>
      ) : null}
      {c.highlights.length > 0 ? (
        <div className="mt-3.5 flex flex-col gap-2">
          {c.highlights.map((h, i) => (
            <div key={i} className="flex items-start gap-2.5">
              <span className="bg-primary/70 mt-[7px] size-1.5 shrink-0 rounded-full" />
              <span className="text-muted-foreground flex-1 text-sm leading-relaxed text-pretty">{h}</span>
            </div>
          ))}
        </div>
      ) : null}
    </Section>
  );
}

// ─────────────────────────────────────────────────────────────
// 项目经历 — standardized (name/role/period · intro · 项目业绩 · 技术栈). The showcase-only
// facts/highlights are NOT rendered here (kept on the entity for the marketing /resume page);
// 能力定位 folds into 个人优势 above, 研发实践 is dropped from the résumé. See resume-standardization.
// ─────────────────────────────────────────────────────────────

function ProjectsSection({ c }: { c: Candidate }) {
  const { t } = useTranslation("career");
  if (c.projects.length === 0) return null;
  return (
    <Section id="projects" title={`${t("resume.sections.projects")}(${c.projects.length})`}>
      {/* Divided list: every sub-part is optional, so a bare {name, period} project reads as
          cleanly as a rich one — nothing here assumes a project has facts/highlights/stack. */}
      <div className="flex flex-col gap-6">
        {c.projects.map((p, i) => (
          <div key={i} className="border-border/60 border-t pt-6 first:border-t-0 first:pt-0">
            <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
              <span className="text-base font-semibold">{p.name}</span>
              {p.role ? <span className="text-muted-foreground text-sm">{p.role}</span> : null}
              {p.period ? <span className="text-muted-foreground/70 ml-auto font-mono text-xs">{p.period}</span> : null}
            </div>
            {p.url ? (
              <a href={p.url} target="_blank" rel="noreferrer" className="text-primary text-xs hover:underline">
                {p.url}
              </a>
            ) : null}
            {p.intro ? (
              <p className="text-muted-foreground mt-2 text-sm leading-relaxed text-pretty">{p.intro}</p>
            ) : null}
            {p.achievements && p.achievements.length > 0 ? (
              <div className="mt-2.5 flex flex-col gap-1.5">
                <div className="text-muted-foreground text-xs font-semibold">{t("resume.projAchievement")}</div>
                {p.achievements.map((a, j) => (
                  <div key={j} className="flex items-start gap-2.5">
                    <span className="bg-primary/60 mt-[7px] size-1 shrink-0 rounded-full" />
                    <span className="text-muted-foreground flex-1 text-sm leading-[1.7] text-pretty">{a}</span>
                  </div>
                ))}
              </div>
            ) : null}
            {p.stack.length > 0 ? (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {p.stack.map((s, j) => (
                  <span key={j} className="bg-muted text-muted-foreground rounded-full px-2.5 py-0.5 text-xs">
                    {s}
                  </span>
                ))}
              </div>
            ) : null}
          </div>
        ))}
      </div>
    </Section>
  );
}

function InterestsSection({ c }: { c: Candidate }) {
  const { t } = useTranslation("career");
  if (c.interests.length === 0) return null;
  return (
    <Section id="interests" title={t("resume.sections.interests")}>
      <div className="flex flex-wrap gap-2">
        {c.interests.map((it, i) => (
          <span key={i} className="border-border/60 bg-muted/40 text-foreground/90 rounded-md border px-3 py-1 text-sm">
            {it}
          </span>
        ))}
      </div>
    </Section>
  );
}

// ─────────────────────────────────────────────────────────────
// Experience
// ─────────────────────────────────────────────────────────────

function ExperienceSection(ctx: Ctx) {
  const { t } = useTranslation("career");
  const { candidate: c, editing, draft } = ctx;
  const isEditingExp = editing?.startsWith("exp-") ?? false;
  const editIdx = isEditingExp && editing ? Number(editing.slice(4)) : -1;
  const list = isEditingExp && draft ? draft.experience : c.experience;

  const addExp = () =>
    ctx.startEdit("exp-0", (d) => {
      d.experience.unshift(newExp());
    });

  return (
    <Section
      id="experience"
      title={`${t("resume.sections.experience")}(${c.experience.length})`}
      action={
        isEditingExp ? undefined : (
          <button
            type="button"
            onClick={addExp}
            className="text-muted-foreground hover:text-primary inline-flex items-center gap-1 text-xs font-medium whitespace-nowrap"
          >
            <Plus className="size-3.5" />
            {t("resume.addExp")}
          </button>
        )
      }
    >
      {list.length === 0 ? <EmptyHint text={t("resume.hint.emptyExp")} /> : null}
      {list.map((e, i) =>
        i === editIdx ? (
          <ExperienceEditor key={`edit-${i}`} ctx={ctx} index={i} entry={e} />
        ) : (
          <ResumeExperienceItem
            key={i}
            entry={e}
            muted={isEditingExp}
            onEdit={isEditingExp ? undefined : () => ctx.startEdit(`exp-${i}`)}
          />
        ),
      )}
    </Section>
  );
}

function ExperienceEditor({ ctx, index, entry: e }: { ctx: Ctx; index: number; entry: ExpEntry }) {
  const { t } = useTranslation("career");
  const upd = (fn: (x: ExpEntry) => void) => ctx.patch((d) => fn((d.experience ??= [])[index]));
  return (
    <EditCard>
      <div className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
        <Field label={t("resume.field.currentCompany")}>
          <Input value={e.company} onChange={(ev) => upd((x) => (x.company = ev.target.value))} />
        </Field>
        <Field label={t("resume.field.headline")}>
          <Input value={e.title} onChange={(ev) => upd((x) => (x.title = ev.target.value))} />
        </Field>
        <Field label={t("resume.field.department")}>
          <Input value={e.department ?? ""} onChange={(ev) => upd((x) => (x.department = ev.target.value))} />
        </Field>
        <Field label={t("resume.field.period")}>
          <Input
            value={e.period}
            onChange={(ev) => upd((x) => (x.period = ev.target.value))}
            placeholder="2022.06 – 至今"
          />
        </Field>
      </div>
      <div className="mt-4">
        <Field label={t("resume.field.roleSummary")}>
          <Textarea rows={2} value={e.summary ?? ""} onChange={(ev) => upd((x) => (x.summary = ev.target.value))} />
        </Field>
      </div>
      <div className="mt-4">
        <Field label={t("resume.field.content")} hint={t("resume.hint.content")}>
          <Textarea
            rows={5}
            value={(e.projects ?? []).join("\n")}
            onChange={(ev) => upd((x) => (x.projects = ev.target.value.split("\n")))}
          />
        </Field>
      </div>
      <div className="mt-4">
        <Field label={t("resume.field.achievement")} hint={t("resume.hint.achievement")}>
          <Textarea
            rows={4}
            value={(e.achievements ?? []).join("\n")}
            onChange={(ev) => upd((x) => (x.achievements = ev.target.value.split("\n")))}
          />
        </Field>
      </div>
      <div className="mt-4">
        <Field label={t("resume.field.stack")}>
          <ChipInput
            items={e.stack ?? []}
            onChange={(next) => upd((x) => (x.stack = next))}
            placeholder={t("resume.hint.addChip")}
          />
        </Field>
      </div>
      <EditFooter ctx={ctx} />
    </EditCard>
  );
}

// ─────────────────────────────────────────────────────────────
// Education
// ─────────────────────────────────────────────────────────────

function EducationSection(ctx: Ctx) {
  const { t } = useTranslation("career");
  const { candidate: c, editing, draft, patch } = ctx;
  if (editing === "education" && draft) {
    const edu = draft.education ?? [];
    const upd = (i: number, fn: (e: EduEntry) => void) => patch((d) => fn((d.education ??= [])[i]));
    return (
      <Section id="education" title={t("resume.sections.education")}>
        <EditCard>
          <div className="flex flex-col gap-4">
            {edu.map((e, i) => (
              <div key={i} className="grid grid-cols-1 items-end gap-x-4 gap-y-3 sm:grid-cols-[1fr_1fr_auto]">
                <Field label={t("resume.field.school")}>
                  <Input value={e.school} onChange={(ev) => upd(i, (x) => (x.school = ev.target.value))} />
                </Field>
                <Field label={t("resume.field.degree")}>
                  <Input value={e.degree} onChange={(ev) => upd(i, (x) => (x.degree = ev.target.value))} />
                </Field>
                <div className="flex items-end gap-2">
                  <Field label={t("resume.field.gradYear")}>
                    <Input value={e.year} onChange={(ev) => upd(i, (x) => (x.year = ev.target.value))} />
                  </Field>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon-sm"
                    onClick={() => patch((d) => d.education?.splice(i, 1))}
                  >
                    <X className="size-4" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
          <button
            type="button"
            onClick={() => patch((d) => (d.education ??= []).push({ school: "", degree: "", year: "" }))}
            className="border-border text-muted-foreground hover:border-primary hover:text-primary mt-3 flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed py-2.5 text-sm font-medium whitespace-nowrap"
          >
            <Plus className="size-4" />
            {t("resume.addEdu")}
          </button>
          <EditFooter ctx={ctx} />
        </EditCard>
      </Section>
    );
  }
  return (
    <Section id="education" title={t("resume.sections.education")} onEdit={() => ctx.startEdit("education")}>
      {c.education.length === 0 ? (
        <EmptyHint text={t("resume.hint.emptyEdu")} />
      ) : (
        <div className="flex flex-col gap-2">
          {c.education.map((e, i) => (
            <div key={i} className="flex items-baseline gap-3">
              <GraduationCap className="text-muted-foreground/60 size-3.5 shrink-0 translate-y-0.5" />
              <span className="text-sm font-medium">{e.school}</span>
              <span className="text-muted-foreground flex-1 text-sm">{e.degree}</span>
              {e.year ? <span className="text-muted-foreground/70 font-mono text-xs">{e.year}</span> : null}
            </div>
          ))}
        </div>
      )}
    </Section>
  );
}

// ─────────────────────────────────────────────────────────────
// Certifications / Languages (string lists)
// ─────────────────────────────────────────────────────────────

function ChipSection(ctx: Ctx & { section: "certs" | "languages"; field: "certifications" | "languages" }) {
  const { t } = useTranslation("career");
  const { candidate: c, editing, draft, patch, section, field } = ctx;
  const items = c[field];
  const emptyKey = section === "certs" ? "resume.hint.emptyCerts" : "resume.hint.emptyLangs";
  // Certs read as credentials (award icon, faint accent tint); languages stay neutral —
  // a small identity so the two lists don't look like the same generic chip strip.
  const isCerts = section === "certs";
  const ChipIcon = isCerts ? Award : LanguagesIcon;
  if (editing === section && draft) {
    return (
      <Section id={section} title={t(`resume.sections.${section}`)}>
        <EditCard>
          <ChipInput
            items={draft[field] ?? []}
            onChange={(next) => patch((d) => (d[field] = next))}
            placeholder={t("resume.hint.addChip")}
          />
          <EditFooter ctx={ctx} />
        </EditCard>
      </Section>
    );
  }
  return (
    <Section id={section} title={t(`resume.sections.${section}`)} onEdit={() => ctx.startEdit(section)}>
      {items.length === 0 ? (
        <EmptyHint text={t(emptyKey)} />
      ) : (
        <div className="flex flex-wrap gap-2">
          {items.map((it, i) => (
            <span
              key={i}
              className={cn(
                "text-foreground/90 inline-flex items-center gap-1.5 rounded-md border py-1 pr-3 pl-2.5 text-sm",
                isCerts ? "border-primary/20 bg-primary/5" : "border-border/60 bg-muted/40",
              )}
            >
              <ChipIcon className={cn("size-3.5 shrink-0", isCerts ? "text-primary/70" : "text-muted-foreground/70")} />
              {it}
            </span>
          ))}
        </div>
      )}
    </Section>
  );
}

// ─────────────────────────────────────────────────────────────
// Side rail — skills + resume check
// ─────────────────────────────────────────────────────────────

// Left-column skills section — edited as plain name tags (levels are inferred, not
// surfaced): preserve any existing level for a kept name, default new ones to 0.
function SkillsSection(ctx: Ctx) {
  const { t } = useTranslation("career");
  const { candidate: c, editing, draft, patch } = ctx;
  const setSkillNames = (next: string[]) =>
    patch((d) => {
      const levelByName = new Map((d.skills ?? []).map((s) => [s.name, s.level]));
      d.skills = next.map((name) => ({ name, level: levelByName.get(name) ?? 0 }));
    });

  if (editing === "skills" && draft) {
    return (
      <Section id="skills" title={t("resume.sections.skills")}>
        <EditCard>
          <ChipInput
            items={(draft.skills ?? []).map((s) => s.name)}
            onChange={setSkillNames}
            placeholder={t("resume.hint.addChip")}
          />
          <EditFooter ctx={ctx} />
        </EditCard>
      </Section>
    );
  }
  return (
    <Section id="skills" title={t("resume.sections.skills")} onEdit={() => ctx.startEdit("skills")}>
      {c.skills.length === 0 ? <EmptyHint text={t("resume.hint.emptySkills")} /> : <ResumeSkills skills={c.skills} />}
    </Section>
  );
}

function Diagnostics({ candidate: c }: { candidate: Candidate }) {
  const { t } = useTranslation("career");
  const checks = [
    Boolean(c.name && c.headline),
    Boolean(c.summary),
    Boolean(c.expectedSalary),
    c.experience.length > 0,
    c.skills.length > 0,
    c.education.length > 0,
  ];
  const done = checks.filter(Boolean).length;
  const pct = Math.round((done / checks.length) * 100);
  const toImprove = checks.length - done;
  const R = 26;
  const C = 2 * Math.PI * R;
  const off = C * (1 - pct / 100);

  return (
    <>
      <div className="card rounded-xl p-4">
        <div className="mb-3 text-sm font-semibold">{t("resume.diag.title")}</div>
        <div className="flex items-center gap-4">
          <div className="relative size-16 shrink-0">
            <svg width="64" height="64" viewBox="0 0 64 64" className="-rotate-90">
              <circle cx="32" cy="32" r={R} fill="none" className="stroke-muted" strokeWidth="6" />
              <circle
                cx="32"
                cy="32"
                r={R}
                fill="none"
                className="stroke-primary"
                strokeWidth="6"
                strokeLinecap="round"
                strokeDasharray={C}
                strokeDashoffset={off}
              />
            </svg>
            <span className="absolute inset-0 grid place-items-center text-sm font-bold tabular-nums">{pct}%</span>
          </div>
          <div>
            <div className="text-sm font-semibold">{t("resume.diag.good")}</div>
            <div className="text-muted-foreground text-xs">{t("resume.diag.toImprove", { count: toImprove })}</div>
          </div>
        </div>
      </div>

      <div className="card rounded-xl p-4">
        <div className="mb-1 flex items-center gap-2">
          <ListChecks className="text-primary size-4" />
          <span className="text-sm font-semibold">{t("resume.diag.improveTitle")}</span>
        </div>
        <div className="mt-2 flex flex-col">
          {[
            { title: t("resume.diag.tip1t"), desc: t("resume.diag.tip1d") },
            { title: t("resume.diag.tip2t"), desc: t("resume.diag.tip2d") },
          ].map((tip, i) => (
            <div key={i} className="border-border/60 border-t py-2.5 first:border-t-0">
              <div className="text-sm font-medium">{tip.title}</div>
              <div className="text-muted-foreground mt-0.5 text-xs leading-relaxed">{tip.desc}</div>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
