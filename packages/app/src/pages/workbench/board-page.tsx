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
import { useTranslation } from "react-i18next";

import type { FieldColor, FieldDef, KanbanCard, SelectOption } from "@aibuddy/common";

import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";
import { cn } from "@/lib/utils";

import { fieldDotStyle } from "@/pages/kanban/colors";
import { CardPrimitive } from "@/pages/kanban/components/kanban-card-primitive";
import { sortableIdFor, cardIdFromSortable } from "@/pages/kanban/sortable-id";
import { resolveStageIcon } from "@/pages/kanban/stage-icons";

import { WorkbenchOverlays } from "./components/overlays";
import { WorkbenchHeader } from "./components/workbench-header";
import { WorkbenchToast } from "./components/workbench-toast";
import { OPPS, SIG } from "./data";
import { scored } from "./lib/opportunity-vm";
import { useRouter } from "@/context/router-context";
import { useWorkbenchUIStore } from "./store/workbench-store";

// 五个交付阶段 → 系统 kanban 的 single_select option（色 cap + 图标，与真实看板同款）。
const STAGES: { value: string; color: FieldColor; icon: string }[] = [
  { value: "pending", color: "muted", icon: "file-search" },
  { value: "claimed", color: "info", icon: "user-check" },
  { value: "contacting", color: "warning", icon: "phone-call" },
  { value: "ordered", color: "primary", icon: "clipboard-check" },
  { value: "won", color: "success", icon: "party-popper" },
];
const OWNERS = ["徐顾问", "何顾问", "苏顾问", "林顾问"];

// 卡片字段（喂给系统 CardPrimitive）：score 走 number → 提升为头条数字；
// signal 走 text → 次要 chip；owner 走 contact → 底部头像。列分组字段是 stage。
const CARD_FIELDS: FieldDef[] = [
  { key: "score", label: "商机分", type: "number", format: "plain" },
  { key: "signal", label: "信号", type: "text" },
  { key: "owner", label: "负责人", type: "contact" },
];

interface OppCard extends KanbanCard {
  coId: string;
}

/** 商机 → 系统 KanbanCard 适配。列分组值放在 values.stage。 */
function toOppCard(o: ReturnType<typeof scored>, stage: string, ownerName: string, position: number, updatedAt: string): OppCard {
  return {
    id: o.id,
    coId: o.coId,
    boardId: "workbench",
    title: o.company,
    description: o.title,
    values: { stage, score: o.total, signal: SIG[o.sig].n, owner: ownerName },
    position,
    createdAt: updatedAt,
    updatedAt,
  };
}

/** 工作台 · 商机看板 —— 漏斗概览 + 复用系统 kanban 组件的五列拖拽管道 */
export function BoardPage() {
  const { t } = useTranslation("workbench");

  // 初始摆放：已认领优先，其余按固定分布铺开（沿用设计稿的稳定演示分布）。
  const initial = useMemo(() => {
    const claimed = useWorkbenchUIStore.getState().claimed;
    const now = Date.now();
    return OPPS.map((o) => scored(o)).map((o, i) => {
      const stageIdx = claimed[o.id] ? 1 : [0, 0, 2, 1, 0, 3, 2, 0, 4][i % 9];
      const seat = o.id.charCodeAt(1) % 4;
      const ownerName = stageIdx === 0 ? t("board.unassigned") : OWNERS[seat];
      // 合成一个真实 ISO 时间戳（越靠后越久）——CardPrimitive 底部用 dayjs 显示相对时间。
      const updatedAt = new Date(now - (i + 1) * 36e5).toISOString();
      return toOppCard(o, STAGES[stageIdx].value, ownerName, i, updatedAt);
    });
  }, [t]);

  const [cards, setCards] = useState<OppCard[]>(initial);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor),
  );

  const grouped = useMemo(() => {
    const map = new Map<string, OppCard[]>();
    for (const s of STAGES) map.set(s.value, []);
    for (const c of cards) map.get(String(c.values.stage))?.push(c);
    return map;
  }, [cards]);

  // 全列最大计数 —— 驱动每列表头里的相对体量条（对齐系统 KanbanColumn 的 agg roll-up 语汇）。
  const maxCount = useMemo(
    () => Math.max(1, ...STAGES.map((s) => grouped.get(s.value)?.length ?? 0)),
    [grouped],
  );

  const handleDragEnd = (e: DragEndEvent) => {
    const { active, over } = e;
    if (!over) return;
    const cardId = cardIdFromSortable(active.id as string);
    const overData = over.data.current;
    const target =
      overData?.type === "column"
        ? (overData.columnValue as string)
        : overData?.type === "card"
          ? (overData.columnValue as string)
          : null;
    if (!target) return;

    setCards((prev) => {
      const moving = prev.find((c) => c.id === cardId);
      if (!moving || String(moving.values.stage) === target) return prev;
      return prev.map((c) => (c.id === cardId ? { ...c, values: { ...c.values, stage: target } } : c));
    });
  };

  return (
    <div className="bg-background relative flex min-w-0 flex-1 flex-col">
      <WorkbenchHeader title={t("common.headerTitle")} />

      {/* 复用系统 kanban 的列 + 卡片渲染 + dnd-kit 拖拽（mock：仅更新本地状态）。
          概览已并入每列表头（计数 pill + 相对体量条），不再单列浮动概览行 —— 每个阶段是一个自洽单元。
          横向列条是 flex-1 自有区，不嵌纵向 ScrollArea（否则 X 轴被 radix 视口裁掉）；列等分填满随窗口自适应。 */}
      <div className="flex min-h-0 flex-1 flex-col px-7 pt-6">
        <DndContext sensors={sensors} collisionDetection={closestCorners} onDragEnd={handleDragEnd}>
          <div className="flex min-h-0 min-w-0 flex-1 items-start gap-4 overflow-x-auto pb-4">
            {STAGES.map((stage) => (
              <BoardColumn
                key={stage.value}
                option={{ value: stage.value, label: t(`board.stages.${stage.value}`), color: stage.color, icon: stage.icon }}
                cards={grouped.get(stage.value) ?? []}
                columnMax={maxCount}
              />
            ))}
          </div>
        </DndContext>
      </div>

      <WorkbenchToast />
      <WorkbenchOverlays />
    </div>
  );
}

/** 列容器 —— 镜像系统 KanbanColumn 的视觉（色 cap + dot + 计数 pill + 相对体量条）。 */
function BoardColumn({ option, cards, columnMax }: { option: SelectOption; cards: OppCard[]; columnMax: number }) {
  const Icon = resolveStageIcon(option.icon);
  const color = option.color ?? "muted";
  const { setNodeRef } = useDroppable({ id: `column-${option.value}`, data: { type: "column", columnValue: option.value } });
  const sortableIds = useMemo(() => cards.map((c) => sortableIdFor(c.id)), [cards]);

  return (
    <div ref={setNodeRef} className="bg-muted/40 flex h-full min-w-0 flex-1 flex-col overflow-hidden rounded-2xl">
      <div className="h-[3px] w-full shrink-0" style={fieldDotStyle(color)} />
      <div className="flex min-h-0 flex-1 flex-col p-3 pt-2.5">
        <div className="flex items-center gap-2 px-1 pb-2">
          <span className="ring-foreground/10 size-2 rounded-full ring-1" style={fieldDotStyle(color)} />
          <Icon className="text-muted-foreground size-3.5 shrink-0" />
          <span className="text-foreground flex-1 truncate text-sm font-medium">{option.label}</span>
          <span className="bg-background/80 text-muted-foreground text-2xs inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 font-semibold tabular-nums">
            {cards.length}
          </span>
        </div>

        {/* 相对体量条 —— 并入原概览的信息（该阶段在全板中的占比），对齐系统 KanbanColumn 的 roll-up。 */}
        <div className="px-1 pb-2.5">
          <span className="bg-background/60 block h-[3px] overflow-hidden rounded-full">
            <span
              className="block h-full rounded-full"
              style={{ ...fieldDotStyle(color), width: `${Math.round((cards.length / columnMax) * 100)}%` }}
            />
          </span>
        </div>

        <ScrollAreaShadow className="-mr-1 flex-1 pr-1" enableStartShadow={false} scrollBarSize={0}>
          <SortableContext items={sortableIds} strategy={verticalListSortingStrategy}>
            <div className="space-y-2.5 px-1 pt-1 pb-1">
              {cards.map((card) => (
                <BoardCard key={card.id} card={card} columnValue={option.value} />
              ))}
              {cards.length === 0 && (
                <div className="border-muted-foreground/25 bg-background/30 text-muted-foreground/60 flex min-h-24 items-center justify-center rounded-xl border border-dashed text-xs">
                  —
                </div>
              )}
            </div>
          </SortableContext>
        </ScrollAreaShadow>
      </div>
    </div>
  );
}

/** 卡片 —— dnd-kit sortable 包裹系统 CardPrimitive；点击进企业 360。 */
function BoardCard({ card, columnValue }: { card: OppCard; columnValue: string }) {
  const { navigate } = useRouter();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: sortableIdFor(card.id),
    data: { type: "card", cardId: card.id, columnValue },
  });
  const style = { transform: CSS.Transform.toString(transform), transition };

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
      onClick={() => !isDragging && navigate(`/workbench/companies/${card.coId}`)}
      role="button"
      className={cn(
        "bg-card border-border/60 cursor-pointer rounded-xl border shadow-sm transition-shadow hover:shadow-md",
        isDragging && "ring-primary/40 opacity-70 ring-2 ring-offset-1",
      )}
    >
      <CardPrimitive card={card} fields={CARD_FIELDS} />
    </div>
  );
}
