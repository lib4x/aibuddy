import { useMemo, useRef } from "react";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Icon } from "@iconify/react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";

import { colorClasses, type Column, type Task } from "../types";
import { AddTaskPopover } from "./add-task-popover";
import { ColumnActionMenu } from "./column-action-menu";
import { KanbanCard } from "./kanban-card";

interface KanbanColumnProps {
  data: Column;
  tasks: Task[];
}

export function KanbanColumn({ data, tasks }: KanbanColumnProps) {
  const { t } = useTranslation("kanban");
  const { id, color, icon, name } = data;
  const scrollRef = useRef<HTMLDivElement>(null);

  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: `column-${id}`,
    data: { type: "column" },
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  const scrollToBottom = () => {
    const viewport = scrollRef.current?.querySelector("[data-slot='scroll-area-viewport']");
    viewport?.scrollTo({ top: viewport.scrollHeight, behavior: "smooth" });
  };

  const taskIds = data.tasks ?? [];
  const taskMap = useMemo(() => {
    const map = new Map<string, Task>();
    for (const t of tasks) map.set(t.id, t);
    return map;
  }, [tasks]);
  const taskItems = taskIds.map((id) => taskMap.get(id)).filter(Boolean) as Task[];

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={cn("relative flex h-full w-72 shrink-0 flex-col rounded-lg", isDragging && "opacity-50")}
    >
      {/* Column header - drag handle */}
      <div
        {...attributes}
        {...listeners}
        className="flex min-w-0 cursor-grab items-center justify-between pb-1 active:cursor-grabbing"
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <Avatar className={cn("size-8 rounded-lg", colorClasses[color].softBg)}>
            <AvatarFallback className={cn("rounded-lg", colorClasses[color].softBg, colorClasses[color].text)}>
              <Icon icon={icon || "mdi:format-list-checks"} className="size-4" />
            </AvatarFallback>
          </Avatar>
          <span className="text-foreground truncate text-base">{name}</span>
        </div>
        <ColumnActionMenu columnId={id} />
      </div>

      {/* Tasks list */}
      <ScrollAreaShadow ref={scrollRef} className="flex-1" enableStartShadow={false} scrollBarSize={0}>
        <SortableContext items={taskIds} strategy={verticalListSortingStrategy}>
          <div className="space-y-2.5 pt-1.5">
            {taskItems.length > 0 ? (
              taskItems.map((task) => <KanbanCard key={task.id} data={task} columnData={data} />)
            ) : (
              <div className="flex flex-col items-center justify-center gap-2 py-10">
                <div className="text-muted-foreground flex items-center gap-2">
                  <span className="text-xl">👀</span>
                  <span className="text-lg">{t("board.noTasks")}</span>
                </div>
                <span className="text-muted-foreground text-center text-sm">{t("board.addTasksHint")}</span>
              </div>
            )}
          </div>
        </SortableContext>
      </ScrollAreaShadow>

      <AddTaskPopover columnId={id} scrollToBottom={scrollToBottom} />
    </div>
  );
}
