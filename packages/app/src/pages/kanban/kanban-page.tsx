import { Island } from "@/components/layout/island";

import { KanbanBoard } from "./components/kanban-board";
import { KanbanHeader } from "./components/kanban-header";

export function KanbanPage() {
  return (
    <Island className="flex flex-1 flex-col overflow-hidden">
      <KanbanHeader />
      <KanbanBoard />
    </Island>
  );
}
