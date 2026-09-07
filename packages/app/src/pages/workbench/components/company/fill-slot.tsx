import { useEffect, useState } from "react";
import { CircleDashed, Loader2, Plus, Trash2, UserPen } from "lucide-react";
import { useTranslation } from "react-i18next";

import type {
  Confidence,
  DataStatus,
  DossierSection,
  SaveCompanyResearchInput,
  SaveDossierSectionInput,
} from "@aibuddy/common";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { SaveButton } from "@/components/ui/save-button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useSaveCompanyResearch, useSaveDossierSection } from "@/hooks/queries/use-workbench";

/**
 * 谁能补一个缺口。块级现只用 `manual` 决定「手动补齐」是否出现;AI 补齐已上移到 tab 级
 * 「补齐这块」(→ 情报官对话),块级不再各自触发 AI。其余标记(public-ai/careers-ai/ai-draft)
 * 暂保留为"这块有 AI 源"的语义标注,不驱动块级按钮。
 */
export type FillAgent = "public-ai" | "careers-ai" | "ai-draft" | "manual";

/** 逐行表单的 shape(config-driven,见 SHAPES);对象型 shape(reviews/research)走 FillSlot 的专用分支。 */
type RowShape = "money-bands" | "dept-list" | "risk-list";
export type GapShape = RowShape | "reviews-object" | "research-object";

/** 公司 dossier 上的一个可补齐缺口。 */
export interface CompanyGap {
  companyId: string;
  section: DossierSection;
  /** 具体字段。省略 = 整段(如 insight/pitch 一次公开富化补齐),AI 补齐则跑全量 pass、无 focus。 */
  field?: string;
  /** 手动补齐表单形态;AI-only 缺口可省略。 */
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
 * 可操作的空态 —— 取代死标签 NeedInput。块级只保留「手动补齐」(空表单直录,对话外);
 * AI 补齐已上移到 tab 级「补齐这块」(→ 情报官对话)。无「手动」源的块(如招聘节奏)只显示
 * 待补占位,由 tab 级补齐。
 */
export function FillSlot({ gap, label }: { gap: CompanyGap; label?: string }) {
  const { t } = useTranslation("workbench");
  const rowSpec =
    gap.shape === "money-bands" || gap.shape === "dept-list" || gap.shape === "risk-list"
      ? SHAPES[gap.shape]
      : undefined;
  const [open, setOpen] = useState(false);
  const canManual = gap.fillableBy.includes("manual");

  if (gap.status === "enriching") {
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
      {canManual && (
        <Button variant="outline" size="sm" className="h-7 gap-1.5 text-xs" onClick={() => setOpen(true)}>
          <UserPen className="h-3.5 w-3.5" />
          {t("fill.manual")}
        </Button>
      )}

      {gap.shape === "reviews-object" ? (
        canManual && <ReviewsDialog companyId={gap.companyId} open={open} onOpenChange={setOpen} />
      ) : gap.shape === "research-object" ? (
        canManual && <ResearchDialog companyId={gap.companyId} open={open} onOpenChange={setOpen} />
      ) : rowSpec && canManual ? (
        <GapFormDialog companyId={gap.companyId} spec={rowSpec} open={open} onOpenChange={setOpen} />
      ) : null}
    </div>
  );
}

/**
 * 手动补齐逐行表单 —— 按 ShapeSpec 渲染列,从头填。提交经 saveDossierSection → confirmed,
 * provenance 记为 human(见 SectionState 的谁补的徽标)。
 */
function GapFormDialog({
  companyId,
  spec,
  open,
  onOpenChange,
}: {
  companyId: string;
  spec: ShapeSpec;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation("workbench");
  const save = useSaveDossierSection(companyId);
  const [rows, setRows] = useState<Row[]>([spec.empty()]);
  const [evidence, setEvidence] = useState("");

  // Reset the form to blank each time it opens.
  useEffect(() => {
    if (!open) return;
    setRows([spec.empty()]);
    setEvidence("");
  }, [open, spec]);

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
