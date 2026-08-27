import { useEffect, useState } from "react";
import { CircleDashed, Loader2, PenLine, Plus, Sparkles, Trash2, UserPen } from "lucide-react";
import { useTranslation } from "react-i18next";

import type {
  Confidence,
  DataStatus,
  DossierSection,
  DossierSectionDraft,
  SaveCompanyResearchInput,
  SaveDossierSectionInput,
} from "@aibuddy/common";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { SaveButton } from "@/components/ui/save-button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  useDraftDossierSection,
  useEnrichCompany,
  useSaveCompanyResearch,
  useSaveDossierSection,
} from "@/hooks/queries/use-workbench";

/**
 * 谁能补齐一个缺口 —— 直接决定按钮可见性(见 docs/info-completion-gap-fill-design.md)。
 *   `public-ai`/`careers-ai`/`browser-ai` → 「AI 补齐」(fire-and-forget 聚焦富化,agent 直写库)
 *   `ai-draft`                            → 「AI 起草」(同步草稿预填表单,人确认后才写)
 *   `manual`                              → 「手动补齐」(空表单)
 */
export type FillAgent = "public-ai" | "careers-ai" | "browser-ai" | "ai-draft" | "resume-derive" | "manual";

/** 逐行表单的 shape(config-driven,见 SHAPES);对象型 shape(reviews/research)走 FillSlot 的专用分支。 */
type RowShape = "money-bands" | "dept-list" | "risk-list";
export type GapShape = RowShape | "reviews-object" | "research-object";

/** 公司 dossier 上的一个可补齐缺口。 */
export interface CompanyGap {
  companyId: string;
  section: DossierSection;
  /** 具体字段。省略 = 整段(如 insight/pitch 一次公开富化补齐),AI 补齐则跑全量 pass、无 focus。 */
  field?: string;
  /** 手动/AI 起草表单形态;AI-only 缺口可省略。 */
  shape?: GapShape;
  status?: DataStatus;
  fillableBy: FillAgent[];
}

// ── Shape config: columns + how rows map to/from the save payload & AI draft ──

type Row = Record<string, string | number>;
interface Column {
  key: string;
  labelKey: string;
  type: "text" | "number" | "select";
  placeholderKey?: string;
  w?: string;
  /** For `type: "select"` — the option values + their i18n labels. */
  options?: { value: string; labelKey: string }[];
}
interface ShapeSpec {
  titleKey: string;
  columns: Column[];
  empty: () => Row;
  /** AI draft → prefilled rows (only shapes the draft service supports). */
  toDraftRows?: (draft: DossierSectionDraft) => Row[] | undefined;
  /** Rows → save payload (null when nothing valid to save). Section-scoped. */
  build: (rows: Row[], evidence: string) => SaveDossierSectionInput | null;
}

const SHAPES: Record<RowShape, ShapeSpec> = {
  "money-bands": {
    titleKey: "fill.salary.title",
    columns: [
      { key: "band", labelKey: "fill.salary.band", type: "text", placeholderKey: "fill.salary.bandPlaceholder" },
      { key: "low", labelKey: "fill.salary.low", type: "number", w: "72px" },
      { key: "high", labelKey: "fill.salary.high", type: "number", w: "72px" },
    ],
    empty: () => ({ band: "", low: 0, high: 0 }),
    toDraftRows: (d) => d.salaryBands?.map((b) => ({ band: b.band, low: b.low, high: b.high })),
    build: (rows, evidence) => {
      const salaryBands = rows
        .filter((r) => String(r.band).trim() && (Number(r.low) || Number(r.high)))
        .map((r) => ({ band: String(r.band).trim(), low: Number(r.low), high: Number(r.high) }));
      return salaryBands.length ? { section: "hiring", evidence, salaryBands } : null;
    },
  },
  "dept-list": {
    titleKey: "fill.dept.title",
    columns: [
      { key: "name", labelKey: "fill.dept.name", type: "text", placeholderKey: "fill.dept.namePlaceholder" },
      { key: "count", labelKey: "fill.dept.count", type: "number", w: "72px" },
      {
        key: "delta",
        labelKey: "fill.dept.delta",
        type: "text",
        w: "88px",
        placeholderKey: "fill.dept.deltaPlaceholder",
      },
    ],
    empty: () => ({ name: "", count: 0, delta: "" }),
    build: (rows, evidence) => {
      const departments = rows
        .filter((r) => String(r.name).trim())
        .map((r) => ({ name: String(r.name).trim(), count: Number(r.count) || 0, delta: String(r.delta) }));
      return departments.length ? { section: "org", evidence, departments } : null;
    },
  },
  "risk-list": {
    titleKey: "fill.risk.title",
    columns: [
      {
        key: "category",
        labelKey: "fill.risk.category",
        type: "text",
        w: "104px",
        placeholderKey: "fill.risk.categoryPlaceholder",
      },
      {
        key: "date",
        labelKey: "fill.risk.date",
        type: "text",
        w: "104px",
        placeholderKey: "fill.risk.datePlaceholder",
      },
      {
        key: "severity",
        labelKey: "fill.risk.severity",
        type: "select",
        w: "84px",
        options: [
          { value: "high", labelKey: "fill.risk.sev.high" },
          { value: "medium", labelKey: "fill.risk.sev.medium" },
          { value: "low", labelKey: "fill.risk.sev.low" },
        ],
      },
      {
        key: "description",
        labelKey: "fill.risk.description",
        type: "text",
        placeholderKey: "fill.risk.descriptionPlaceholder",
      },
    ],
    empty: () => ({ category: "", date: "", severity: "medium", description: "" }),
    build: (rows, evidence) => {
      const risks = rows
        .filter((r) => String(r.category).trim() || String(r.description).trim())
        .map((r) => ({
          category: String(r.category).trim(),
          date: String(r.date).trim(),
          description: String(r.description).trim(),
          severity: (["high", "medium", "low"].includes(String(r.severity)) ? String(r.severity) : "medium") as
            | "high"
            | "medium"
            | "low",
        }));
      return risks.length ? { section: "reputation", evidence, risks } : null;
    },
  },
};

/**
 * 可操作的空态 —— 取代死标签 NeedInput。把"补什么 / 人怎么补 / AI 怎么补"摆到每个空位:
 * 富化在跑时显示进度;否则按 `fillableBy` 出三条通路 —— AI 补齐(聚焦富化)/ AI 起草
 * (草稿预填表单)/ 手动补齐(空表单)。AI 起草与手动共用同一 shape 表单,起草只预填初值。
 */
export function FillSlot({ gap, label }: { gap: CompanyGap; label?: string }) {
  const { t } = useTranslation("workbench");
  const enrich = useEnrichCompany();
  const draft = useDraftDossierSection(gap.companyId);
  const rowSpec =
    gap.shape === "money-bands" || gap.shape === "dept-list" || gap.shape === "risk-list"
      ? SHAPES[gap.shape]
      : undefined;
  const [open, setOpen] = useState(false);
  const [initialRows, setInitialRows] = useState<Row[] | undefined>(undefined);

  const canAiFill = gap.fillableBy.some((a) => a === "public-ai" || a === "careers-ai" || a === "browser-ai");
  const canAiDraft = gap.fillableBy.includes("ai-draft");
  const canManual = gap.fillableBy.includes("manual");

  const openManual = () => {
    setInitialRows(undefined);
    setOpen(true);
  };
  const openDraft = () =>
    draft.mutate(
      { section: gap.section, field: gap.field },
      {
        onSuccess: (d) => {
          setInitialRows(rowSpec?.toDraftRows?.(d) ?? []);
          setOpen(true);
        },
      },
    );

  if (gap.status === "enriching" || enrich.isPending) {
    return (
      <div className="text-primary bg-primary/5 border-primary/20 flex items-center justify-center gap-1.5 rounded-md border py-6 text-xs">
        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
        <span>{t("fill.filling")}</span>
      </div>
    );
  }

  return (
    <div className="border-border flex flex-col items-center gap-2.5 rounded-md border border-dashed py-6">
      <div className="text-muted-foreground/70 flex items-center gap-1.5 text-xs">
        <CircleDashed className="h-3.5 w-3.5 shrink-0" />
        <span>{label ?? t("company.needInput")}</span>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-2">
        {canAiFill && (
          <Button
            variant="outline"
            size="sm"
            className="h-7 gap-1.5 text-xs"
            onClick={() =>
              enrich.mutate({
                id: gap.companyId,
                // No field = whole-section pass (insight/pitch fill together); with a field, focus it.
                focus: gap.field ? { section: gap.section, field: gap.field } : undefined,
              })
            }
          >
            <Sparkles className="h-3.5 w-3.5" />
            {t("fill.ai")}
          </Button>
        )}
        {canAiDraft && (
          <Button
            variant="outline"
            size="sm"
            className="h-7 gap-1.5 text-xs"
            disabled={draft.isPending}
            onClick={openDraft}
          >
            {draft.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <PenLine className="h-3.5 w-3.5" />}
            {draft.isPending ? t("fill.drafting") : t("fill.draft")}
          </Button>
        )}
        {canManual && (
          <Button variant="outline" size="sm" className="h-7 gap-1.5 text-xs" onClick={openManual}>
            <UserPen className="h-3.5 w-3.5" />
            {t("fill.manual")}
          </Button>
        )}
      </div>

      {gap.shape === "reviews-object" ? (
        canManual && <ReviewsDialog companyId={gap.companyId} open={open} onOpenChange={setOpen} />
      ) : gap.shape === "research-object" ? (
        canManual && <ResearchDialog companyId={gap.companyId} open={open} onOpenChange={setOpen} />
      ) : rowSpec && (canManual || canAiDraft) ? (
        <GapFormDialog
          companyId={gap.companyId}
          spec={rowSpec}
          open={open}
          onOpenChange={setOpen}
          initialRows={initialRows}
        />
      ) : null}
    </div>
  );
}

/**
 * 通用逐行表单 —— AI 起草与手动补齐共用,按 ShapeSpec 渲染列。`initialRows` 有值即 AI 草稿
 * (预填 + 默认来源标「AI 起草·人工确认」),否则手动从头填。提交经 saveDossierSection →
 * confirmed,provenance 记为 human(见 SectionState 的谁补的徽标)。
 */
function GapFormDialog({
  companyId,
  spec,
  open,
  onOpenChange,
  initialRows,
}: {
  companyId: string;
  spec: ShapeSpec;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialRows?: Row[];
}) {
  const { t } = useTranslation("workbench");
  const save = useSaveDossierSection(companyId);
  const [rows, setRows] = useState<Row[]>([spec.empty()]);
  const [evidence, setEvidence] = useState("");

  // Reset the form each time it opens — from the AI draft when present, else blank.
  useEffect(() => {
    if (!open) return;
    const drafted = Boolean(initialRows?.length);
    setRows(drafted ? initialRows!.map((r) => ({ ...r })) : [spec.empty()]);
    setEvidence(drafted ? t("fill.evidenceAiDraft") : "");
  }, [open, initialRows, spec, t]);

  const setCell = (i: number, key: string, value: string | number) =>
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, [key]: value } : r)));

  const submit = () => {
    const input = spec.build(rows, evidence.trim() || t("fill.evidenceDefault"));
    if (!input) return;
    save.mutate(input, { onSuccess: () => onOpenChange(false) });
  };

  const gridCols = `${spec.columns.map((c) => c.w ?? "1fr").join(" ")} 32px`;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t(spec.titleKey)}</DialogTitle>
        </DialogHeader>

        <div className="flex flex-col gap-2.5">
          <div className="text-muted-foreground grid gap-2 text-xs" style={{ gridTemplateColumns: gridCols }}>
            {spec.columns.map((c) => (
              <span key={c.key}>{t(c.labelKey)}</span>
            ))}
            <span />
          </div>
          {rows.map((row, i) => (
            <div key={i} className="grid items-center gap-2" style={{ gridTemplateColumns: gridCols }}>
              {spec.columns.map((c) =>
                c.type === "select" ? (
                  <Select key={c.key} value={String(row[c.key])} onValueChange={(v) => setCell(i, c.key, v)}>
                    <SelectTrigger className="h-8 text-sm">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(c.options ?? []).map((o) => (
                        <SelectItem key={o.value} value={o.value}>
                          {t(o.labelKey)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <Input
                    key={c.key}
                    type={c.type}
                    value={c.type === "number" ? Number(row[c.key]) || "" : String(row[c.key] ?? "")}
                    onChange={(e) => setCell(i, c.key, c.type === "number" ? Number(e.target.value) : e.target.value)}
                    placeholder={c.placeholderKey ? t(c.placeholderKey) : undefined}
                    className="h-8 text-sm"
                  />
                ),
              )}
              <button
                type="button"
                onClick={() => setRows((rs) => (rs.length > 1 ? rs.filter((_, j) => j !== i) : rs))}
                className="text-muted-foreground hover:text-destructive flex h-8 items-center justify-center"
                aria-label={t("fill.removeRow")}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={() => setRows((rs) => [...rs, spec.empty()])}
            className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 self-start text-xs"
          >
            <Plus className="h-3.5 w-3.5" />
            {t("fill.addRow")}
          </button>

          <label className="text-muted-foreground mt-1 text-xs">{t("fill.evidence")}</label>
          <Input
            value={evidence}
            onChange={(e) => setEvidence(e.target.value)}
            placeholder={t("fill.evidenceDefault")}
            className="h-8 text-sm"
          />
        </div>

        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            {t("fill.cancel")}
          </Button>
          <SaveButton pending={save.isPending} label={t("fill.save")} savingLabel={t("fill.saving")} onClick={submit} />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * 手动补齐 · 口碑(reviews)—— 对象型 shape,不走逐行表单:评分 + 趋势两个输入 + 好评/差评
 * 各一个 textarea(一行一条)。口碑无公开来源,只提供人工补齐。写入同 saveDossierSection。
 */
function ReviewsDialog({
  companyId,
  open,
  onOpenChange,
}: {
  companyId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation("workbench");
  const save = useSaveDossierSection(companyId);
  const [score, setScore] = useState("");
  const [trend, setTrend] = useState("");
  const [positives, setPositives] = useState("");
  const [negatives, setNegatives] = useState("");
  const [evidence, setEvidence] = useState("");

  useEffect(() => {
    if (!open) return;
    setScore("");
    setTrend("");
    setPositives("");
    setNegatives("");
    setEvidence("");
  }, [open]);

  const lines = (s: string) =>
    s
      .split("\n")
      .map((x) => x.trim())
      .filter(Boolean);

  const submit = () => {
    if (!score.trim() && !positives.trim() && !negatives.trim()) return;
    save.mutate(
      {
        section: "reputation",
        evidence: evidence.trim() || t("fill.evidenceDefault"),
        reviews: { score: score.trim(), trend: trend.trim(), positives: lines(positives), negatives: lines(negatives) },
      },
      { onSuccess: () => onOpenChange(false) },
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("fill.reviews.title")}</DialogTitle>
        </DialogHeader>

        <div className="flex flex-col gap-2.5">
          <div className="grid grid-cols-2 gap-2">
            <div className="flex flex-col gap-1">
              <label className="text-muted-foreground text-xs">{t("fill.reviews.score")}</label>
              <Input
                value={score}
                onChange={(e) => setScore(e.target.value)}
                placeholder={t("fill.reviews.scorePlaceholder")}
                className="h-8 text-sm"
              />
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-muted-foreground text-xs">{t("fill.reviews.trend")}</label>
              <Input
                value={trend}
                onChange={(e) => setTrend(e.target.value)}
                placeholder={t("fill.reviews.trendPlaceholder")}
                className="h-8 text-sm"
              />
            </div>
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-muted-foreground text-xs">{t("fill.reviews.positives")}</label>
            <Textarea
              value={positives}
              onChange={(e) => setPositives(e.target.value)}
              placeholder={t("fill.reviews.linesHint")}
              className="min-h-16 text-sm"
            />
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-muted-foreground text-xs">{t("fill.reviews.negatives")}</label>
            <Textarea
              value={negatives}
              onChange={(e) => setNegatives(e.target.value)}
              placeholder={t("fill.reviews.linesHint")}
              className="min-h-16 text-sm"
            />
          </div>
          <label className="text-muted-foreground mt-1 text-xs">{t("fill.evidence")}</label>
          <Input
            value={evidence}
            onChange={(e) => setEvidence(e.target.value)}
            placeholder={t("fill.evidenceDefault")}
            className="h-8 text-sm"
          />
        </div>

        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            {t("fill.cancel")}
          </Button>
          <SaveButton pending={save.isPending} label={t("fill.save")} savingLabel={t("fill.saving")} onClick={submit} />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * 手动补齐 · 商机结论 + 开场白(insight/pitch)—— 走 saveCompanyResearch(与深度段不同的写入
 * 通路)。结论(verdict)+ 置信度 + 理由 + 建议动作 + 开场白 + 吸引点 + 风险。列表字段一行一条。
 */
function ResearchDialog({
  companyId,
  open,
  onOpenChange,
}: {
  companyId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation("workbench");
  const save = useSaveCompanyResearch(companyId);
  const [verdict, setVerdict] = useState("");
  const [confidence, setConfidence] = useState<Confidence>("medium");
  const [reasons, setReasons] = useState("");
  const [action, setAction] = useState("");
  const [opener, setOpener] = useState("");
  const [attractions, setAttractions] = useState("");
  const [risks, setRisks] = useState("");

  useEffect(() => {
    if (!open) return;
    setVerdict("");
    setConfidence("medium");
    setReasons("");
    setAction("");
    setOpener("");
    setAttractions("");
    setRisks("");
  }, [open]);

  const lines = (s: string) =>
    s
      .split("\n")
      .map((x) => x.trim())
      .filter(Boolean);

  const submit = () => {
    const input: SaveCompanyResearchInput = { companyId };
    if (verdict.trim()) {
      input.insight = { verdict: verdict.trim(), confidence, reasons: lines(reasons), suggestedAction: action.trim() };
    }
    if (opener.trim() || attractions.trim() || risks.trim()) {
      input.pitch = { opener: opener.trim(), attractions: lines(attractions), risks: lines(risks) };
    }
    if (!input.insight && !input.pitch) return;
    save.mutate(input, { onSuccess: () => onOpenChange(false) });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("fill.research.title")}</DialogTitle>
        </DialogHeader>

        <div className="flex max-h-[65vh] flex-col gap-2.5 overflow-y-auto">
          <div className="grid grid-cols-[1fr_120px] items-end gap-2">
            <div className="flex flex-col gap-1">
              <label className="text-muted-foreground text-xs">{t("fill.research.verdict")}</label>
              <Textarea
                value={verdict}
                onChange={(e) => setVerdict(e.target.value)}
                placeholder={t("fill.research.verdictPlaceholder")}
                className="min-h-16 text-sm"
              />
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-muted-foreground text-xs">{t("fill.research.confidence")}</label>
              <Select value={confidence} onValueChange={(v) => setConfidence(v as Confidence)}>
                <SelectTrigger className="h-8 text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="high">{t("fill.risk.sev.high")}</SelectItem>
                  <SelectItem value="medium">{t("fill.risk.sev.medium")}</SelectItem>
                  <SelectItem value="low">{t("fill.risk.sev.low")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-muted-foreground text-xs">{t("fill.research.reasons")}</label>
            <Textarea
              value={reasons}
              onChange={(e) => setReasons(e.target.value)}
              placeholder={t("fill.reviews.linesHint")}
              className="min-h-16 text-sm"
            />
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-muted-foreground text-xs">{t("fill.research.action")}</label>
            <Input
              value={action}
              onChange={(e) => setAction(e.target.value)}
              placeholder={t("fill.research.actionPlaceholder")}
              className="h-8 text-sm"
            />
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-muted-foreground text-xs">{t("fill.research.opener")}</label>
            <Textarea
              value={opener}
              onChange={(e) => setOpener(e.target.value)}
              placeholder={t("fill.research.openerPlaceholder")}
              className="min-h-16 text-sm"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="flex flex-col gap-1">
              <label className="text-muted-foreground text-xs">{t("fill.research.attractions")}</label>
              <Textarea
                value={attractions}
                onChange={(e) => setAttractions(e.target.value)}
                placeholder={t("fill.reviews.linesHint")}
                className="min-h-16 text-sm"
              />
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-muted-foreground text-xs">{t("fill.research.risks")}</label>
              <Textarea
                value={risks}
                onChange={(e) => setRisks(e.target.value)}
                placeholder={t("fill.reviews.linesHint")}
                className="min-h-16 text-sm"
              />
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            {t("fill.cancel")}
          </Button>
          <SaveButton pending={save.isPending} label={t("fill.save")} savingLabel={t("fill.saving")} onClick={submit} />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
