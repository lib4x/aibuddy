import { useMemo, useState } from "react";
import {
  closestCorners,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Check } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { FieldColor } from "@aibuddy/common";

import { cn } from "@/lib/utils";
import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";
import { useRouter } from "@/context/router-context";
import { fieldDotStyle } from "@/pages/kanban/colors";
import { cardIdFromSortable, sortableIdFor } from "@/pages/kanban/sortable-id";
import { resolveStageIcon } from "@/pages/kanban/stage-icons";

import { WorkbenchOverlays } from "./components/overlays";
import { WorkbenchHeader } from "./components/workbench-header";
import { WorkbenchToast } from "./components/workbench-toast";
import { OPPS } from "./data";
import { scored, type ScoredOpp } from "./lib/opportunity-vm";
import { useWorkbenchUIStore } from "./store/workbench-store";
import { SIG_SOLID, SIG_TONE } from "./styles";

// 五个交付阶段 → 阶段色 + 图标（沿用系统 kanban 的色 token 与图标注册表）。
// 漏斗自左向右推进：待认领(灰) → 已认领(蓝) → 接触中(橙) → 已建单(主色) → 已成交(绿)。
const STAGES: { value: string; color: FieldColor; icon: string }[] = [
  { value: "pending", color: "muted", icon: "file-search" },
  { value: "claimed", color: "info", icon: "user-check" },
  { value: "contacting", color: "warning", icon: "phone-call" },
  { value: "ordered", color: "primary", icon: "clipboard-check" },
  { value: "won", color: "success", icon: "party-popper" },
];
const OWNERS = ["徐顾问", "何顾问", "苏顾问", "林顾问"];

// 商机分达此值记为「高分」——驱动页头「未认领高分」计数与卡片分数强调。
const HIGH_SCORE = 80;

type PlacedOpp = ScoredOpp & { stage: string; ownerName: string };

/** 从展示型费率串里取中位数（万元）；无数字（如「人才供给机会」）记 0。 */
function feeWan(fee: string): number {
  const nums = fee.match(/\d+(?:\.\d+)?/g);
  if (!nums || nums.length === 0) return 0;
  if (nums.length === 1) return Number(nums[0]);
  return (Number(nums[0]) + Number(nums[1])) / 2;
}

/** 卡片脚注只展示金额本身（去掉「预估年费」前缀）；无 ¥ 视为非金额机会（如人才供给）。 */
function feeParts(fee: string): { text: string; isAmount: boolean } {
  const i = fee.indexOf("¥");
  return i >= 0 ? { text: fee.slice(i), isAmount: true } : { text: fee, isAmount: false };
}

/** 工作台 · 商机看板 —— 漏斗管道：轻量列头（阶段色下划线 + 汇总）+ 专用商机卡的五列拖拽。 */
export function BoardPage() {
  const { t } = useTranslation("workbench");

  // 初始摆放：已认领优先，其余按固定分布铺开（沿用设计稿的稳定演示分布）。
  const initial = useMemo(() => {
    const claimed = useWorkbenchUIStore.getState().claimed;
    return OPPS.map((o) => scored(o)).map((o, i): PlacedOpp => {
      const stageIdx = claimed[o.id] ? 1 : [0, 0, 2, 1, 0, 3, 2, 0, 4][i % 9];
      const seat = o.id.charCodeAt(1) % 4;
      const ownerName = stageIdx === 0 ? t("board.unassigned") : OWNERS[seat];
      return { ...o, stage: STAGES[stageIdx].value, ownerName };
    });
  }, [t]);

  const [cards, setCards] = useState<PlacedOpp[]>(initial);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor),
  );

  const grouped = useMemo(() => {
    const map = new Map<string, PlacedOpp[]>();
    for (const s of STAGES) map.set(s.value, []);
    for (const c of cards) map.get(c.stage)?.push(c);
    return map;
  }, [cards]);

  // 页头汇总 —— 全部派生自当前卡片，不写死。
  const totalWan = useMemo(() => Math.round(cards.reduce((sum, c) => sum + feeWan(c.fee), 0)), [cards]);
  const unclaimedHigh = useMemo(
    () => cards.filter((c) => c.stage === "pending" && c.total >= HIGH_SCORE).length,
    [cards],
  );
  const wonCount = grouped.get("won")?.length ?? 0;

  const handleDragEnd = (e: DragEndEvent) => {
    const { active, over } = e;
    if (!over) return;
    const cardId = cardIdFromSortable(active.id as string);
    const overData = over.data.current;
    const target = overData?.type === "column" || overData?.type === "card" ? (overData.columnValue as string) : null;
    if (!target) return;

    setCards((prev) => {
      const moving = prev.find((c) => c.id === cardId);
      if (!moving || moving.stage === target) return prev;
      return prev.map((c) => (c.id === cardId ? { ...c, stage: target } : c));
    });
  };

  return (
    <div className="bg-background relative flex min-w-0 flex-1 flex-col">
      <WorkbenchHeader crumbs={[{ label: t("nav.board") }]} />

      <div className="flex min-h-0 flex-1 flex-col px-7 pt-6">
        {/* 页头：标题 + 团队汇总 + 在途预估年费（把原本重复的顶部管道条并进这里 + 各列头）。 */}
        <div className="mb-4 flex items-end gap-4">
          <div className="min-w-0 flex-1">
            <h1 className="mb-1.5 text-2xl font-semibold tracking-tight">{t("nav.board")}</h1>
            <div className="text-muted-foreground text-sm">
              {t("board.summary", { total: cards.length, unclaimed: unclaimedHigh, won: wonCount })}
            </div>
          </div>
          <div className="border-border shrink-0 border-l pl-4 text-right">
            <div className="text-muted-foreground/80 text-2xs tracking-wide uppercase">{t("board.pipelineLabel")}</div>
            <div className="text-2xl font-semibold tracking-tight tabular-nums">
              {t("board.feeWan", { v: totalWan })}
            </div>
          </div>
        </div>

        {/* 五列用 grid-cols-5（minmax(0,1fr) 轨道）等分整幅宽度：任意宽度都收缩为五等分，
            数学上不会横向溢出，故不出横向滚动条；grid-rows-1 让唯一行填满高度，列内各自纵向滚动。 */}
        <DndContext sensors={sensors} collisionDetection={closestCorners} onDragEnd={handleDragEnd}>
          <div className="grid min-h-0 min-w-0 flex-1 grid-cols-5 grid-rows-1 gap-3 pb-4">
            {STAGES.map((stage) => {
              const list = grouped.get(stage.value) ?? [];
              return (
                <BoardColumn
                  key={stage.value}
                  stage={stage}
                  label={t(`board.stages.${stage.value}`)}
                  cards={list}
                  feeSum={Math.round(list.reduce((sum, c) => sum + feeWan(c.fee), 0))}
                />
              );
            })}
          </div>
        </DndContext>
      </div>

      <WorkbenchToast />
      <WorkbenchOverlays />
    </div>
  );
}

/** 列 —— 轻量表头（图标块 + 计数 pill + 预估年费 + 2px 阶段色下划线），列身透明，卡片自成主角。 */
function BoardColumn({
  stage,
  label,
  cards,
  feeSum,
}: {
  stage: { value: string; color: FieldColor; icon: string };
  label: string;
  cards: PlacedOpp[];
  feeSum: number;
}) {
  const { t } = useTranslation("workbench");
  const Icon = resolveStageIcon(stage.icon);
  const { setNodeRef } = useDroppable({
    id: `column-${stage.value}`,
    data: { type: "column", columnValue: stage.value },
  });
  const sortableIds = useMemo(() => cards.map((c) => sortableIdFor(c.id)), [cards]);

  return (
    <div ref={setNodeRef} className="flex h-full min-w-0 flex-col">
      <div className="shrink-0 px-0.5 pb-2.5">
        <div className="flex items-center gap-2">
          <span
            className="flex size-[22px] shrink-0 items-center justify-center rounded-sm text-white"
            style={fieldDotStyle(stage.color)}
          >
            <Icon className="size-3.5" />
          </span>
          <span className="text-foreground text-sm font-semibold">{label}</span>
          <span className="bg-muted text-muted-foreground text-2xs ml-auto inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 font-semibold tabular-nums">
            {cards.length}
          </span>
        </div>
        <div className="text-muted-foreground/80 mt-1.5 text-xs">
          {t("board.colFeeLabel")}{" "}
          <span className="text-muted-foreground font-semibold">{t("board.feeWan", { v: feeSum })}</span>
        </div>
        <div className="mt-2 h-0.5 w-full rounded-full" style={fieldDotStyle(stage.color)} />
      </div>

      <ScrollAreaShadow className="-mr-1 flex-1 pr-1" enableStartShadow={false} scrollBarSize={0}>
        <SortableContext items={sortableIds} strategy={verticalListSortingStrategy}>
          <div className="flex flex-col gap-2.5 pt-1 pb-1">
            {cards.map((opp) => (
              <OpportunityCard key={opp.id} opp={opp} columnValue={stage.value} />
            ))}
            {cards.length === 0 && (
              <div className="border-border text-muted-foreground/60 bg-muted/20 flex min-h-24 items-center justify-center rounded-xl border border-dashed px-3 text-center text-xs">
                {t("board.dropHere")}
              </div>
            )}
          </div>
        </SortableContext>
      </ScrollAreaShadow>
    </div>
  );
}

/** 专用商机卡 —— logo + 公司 / 商机分 / 信号「为什么是现在」/ 信号·时效·匹配三段微条 / 认领 or 负责人·费率脚注。 */
function OpportunityCard({ opp, columnValue }: { opp: PlacedOpp; columnValue: string }) {
  const { t } = useTranslation("workbench");
  const { navigate } = useRouter();
  const openModal = useWorkbenchUIStore((s) => s.openModal);
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: sortableIdFor(opp.id),
    data: { type: "card", cardId: opp.id, columnValue },
  });
  const style = { transform: CSS.Transform.toString(transform), transition };

  const isRisk = opp.sig === "risk";
  const isWon = opp.stage === "won";
  const isUnassigned = opp.ownerName === t("board.unassigned");
  // 反向信号（裁员/舆情）不认领 —— 它是人才供给标记，不进 BD 管道。
  const showClaim = opp.stage === "pending" && !isRisk;
  const fee = feeParts(opp.fee);

  const bars: { key: "signal" | "freshness" | "fit"; value: number }[] = [
    { key: "signal", value: opp.s },
    { key: "freshness", value: opp.f },
    { key: "fit", value: opp.fit },
  ];

  const onClaim = (e: React.MouseEvent) => {
    e.stopPropagation();
    openModal({ type: "claim", oppId: opp.id, company: opp.company, title: opp.title, score: opp.total });
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
      onClick={() => !isDragging && navigate(`/workbench/companies/${opp.coId}`)}
      role="button"
      tabIndex={0}
      className={cn(
        "bg-card focus-visible:ring-ring relative cursor-pointer rounded-xl border px-3.5 py-3 shadow-sm transition-shadow transition-transform outline-none hover:-translate-y-px hover:shadow-md focus-visible:ring-2",
        isRisk ? "border-destructive/30 pl-4" : isWon ? "border-success/35" : "border-border",
        isDragging && "ring-primary/40 opacity-70 ring-2 ring-offset-1",
      )}
    >
      {isRisk && <span className="bg-destructive absolute top-3.5 bottom-3.5 left-0 w-[3px] rounded-full" />}

      <div className="flex items-start gap-2.5">
        <span className="bg-muted text-foreground flex size-8 shrink-0 items-center justify-center rounded-md text-sm font-semibold">
          {opp.coData.initial}
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-foreground truncate text-sm font-semibold">{opp.company}</div>
          <div className="text-muted-foreground/80 truncate text-xs">
            {[opp.coData.industry, opp.coData.stage, opp.coData.city].filter(Boolean).join(" · ")}
          </div>
        </div>
        <div className="shrink-0 pl-1 text-right">
          <div
            className={cn(
              "text-xl leading-none font-semibold tracking-tight tabular-nums",
              isWon ? "text-success" : "text-foreground",
            )}
          >
            {opp.total}
          </div>
          <div className="text-muted-foreground/70 text-2xs mt-1 tracking-wide uppercase">{t("score.label")}</div>
        </div>
      </div>

      <div className="mt-3 flex items-start gap-2">
        <span
          className={cn(
            "inline-flex h-5 shrink-0 items-center gap-1.5 rounded-full px-2 text-xs font-semibold",
            SIG_TONE[opp.sig],
          )}
        >
          <span className={cn("size-1.5 rounded-full", SIG_SOLID[opp.sig])} />
          {t(`sig.${opp.sig}`)}
        </span>
        <span className="text-muted-foreground line-clamp-2 text-xs leading-snug">{opp.title}</span>
      </div>

      <div className="mt-3 flex gap-1.5">
        {bars.map((b) => (
          <div key={b.key} className="flex-1">
            <div className="text-muted-foreground/60 text-2xs mb-1 tabular-nums">
              {t(`bars.${b.key}`)} {b.value}
            </div>
            <div className="bg-muted h-[3px] overflow-hidden rounded-full">
              <div
                className={cn(
                  "h-full rounded-full",
                  b.key === "fit" && b.value < 50 ? "bg-destructive" : isWon ? "bg-success" : "bg-foreground",
                )}
                style={{ width: `${b.value}%` }}
              />
            </div>
          </div>
        ))}
      </div>

      {showClaim ? (
        <button
          type="button"
          onClick={onClaim}
          onPointerDown={(e) => e.stopPropagation()}
          className="bg-primary text-primary-foreground hover:bg-primary/90 mt-3 flex h-[30px] w-full cursor-pointer items-center justify-center rounded-md text-xs font-semibold"
        >
          {t("board.claimCta")}
        </button>
      ) : (
        <div className="border-border mt-3 flex items-center gap-2 border-t pt-2.5">
          <span className="flex min-w-0 items-center gap-1.5">
            <span
              className={cn(
                "text-2xs flex size-5 shrink-0 items-center justify-center rounded-full font-semibold",
                isUnassigned
                  ? "bg-muted text-muted-foreground border-border border border-dashed"
                  : "bg-primary/10 text-primary",
              )}
            >
              {isUnassigned ? "?" : opp.ownerName.charAt(0)}
            </span>
            <span
              className={cn(
                "truncate text-xs",
                isUnassigned ? "text-muted-foreground/70" : "text-foreground/80 font-medium",
              )}
            >
              {opp.ownerName}
            </span>
          </span>
          <span className="text-muted-foreground/50 text-2xs">·</span>
          <span className="text-muted-foreground/70 shrink-0 text-xs">{opp.time}</span>
          {isWon ? (
            <span className="text-success ml-auto inline-flex shrink-0 items-center gap-1 text-xs font-semibold">
              <Check className="size-3" strokeWidth={2.6} />
              {fee.text}
            </span>
          ) : (
            <span
              className={cn(
                "ml-auto shrink-0 text-xs",
                fee.isAmount ? "text-foreground/85 font-semibold tabular-nums" : "text-destructive font-medium",
              )}
            >
              {fee.text}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
