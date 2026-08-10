import type { SigKey } from "./data";

/**
 * 主题语义 tone 映射 —— 取代设计稿写死的十六进制，让徽章/进度条在 light/dark 都随主题走。
 * 布局/尺寸已全部迁到组件的 Tailwind className；这里只留“语义 → token class”的查表。
 */

/**
 * 信号类型 → text + /10 底色（徽章）。
 * 信号是**分类标识**（非好/坏极性），走专用 `sig-*` 分类色（见 tailwind-theme.css），
 * 不借用 primary/success/warning —— 避免 融资/高管 撞色、以及"招聘=success"这类语义误用。
 * 中性信息类（新业务/雇主品牌）保持 muted。
 */
export const SIG_TONE: Record<SigKey, string> = {
  fin: "text-sig-fin bg-sig-fin/10",
  hire: "text-sig-hire bg-sig-hire/10",
  exec: "text-sig-exec bg-sig-exec/10",
  biz: "text-muted-foreground bg-muted",
  bid: "text-sig-bid bg-sig-bid/10",
  risk: "text-sig-risk bg-sig-risk/10",
  brand: "text-muted-foreground bg-muted",
};

/** 信号类型 → 实心底色（时间轴圆点、信号构成进度条填充）。 */
export const SIG_SOLID: Record<SigKey, string> = {
  fin: "bg-sig-fin",
  hire: "bg-sig-hire",
  exec: "bg-sig-exec",
  biz: "bg-muted-foreground",
  bid: "bg-sig-bid",
  risk: "bg-sig-risk",
  brand: "bg-muted-foreground",
};

/** 流动意向 tone / 进度条填充 / 百分比 / i18n 键（人才库与人才 360 共用）。 */
export const INTENT_TONE: Record<string, string> = {
  高: "text-primary bg-primary/10",
  中: "text-muted-foreground bg-muted",
  低: "text-muted-foreground bg-muted",
};
export const INTENT_FILL: Record<string, string> = {
  高: "bg-primary",
  中: "bg-muted-foreground",
  低: "bg-muted-foreground/60",
};
export const intentPct = (v: string): number => (v === "高" ? 88 : v === "中" ? 56 : 24);
export const intentLabelKey = (v: string): "high" | "mid" | "low" => (v === "高" ? "high" : v === "中" ? "mid" : "low");

/**
 * 顾问批注类型 → tone。批注类型是**类目**：
 * - 无极性的类目走专用分类色 —— 情报/策略(note-intel 靛蓝)、客户反馈(note-feedback 青)；
 * - 有极性的走语义 —— 风险提示(destructive)、业绩存疑(warning)；
 * - 中性类走 muted —— 事实核实/离职动机/沟通节奏。
 * 这样 8 类还原设计的 5 色区分，且不再把"情报/反馈"误压成 ink/success。
 */
export const NOTE_TONE: Record<string, string> = {
  事实核实: "text-muted-foreground bg-muted",
  离职动机: "text-muted-foreground bg-muted",
  面试情报: "text-note-intel bg-note-intel/10",
  业绩存疑: "text-warning bg-warning/10",
  风险提示: "text-destructive bg-destructive/10",
  客户反馈: "text-note-feedback bg-note-feedback/10",
  推荐策略: "text-note-intel bg-note-intel/10",
  沟通节奏: "text-muted-foreground bg-muted",
};
export const NOTE_TONE_FALLBACK = "text-muted-foreground bg-muted";
