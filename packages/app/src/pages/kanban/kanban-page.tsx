import { KanbanBoard } from "./components/kanban-board";
import { KanbanHeader } from "./components/kanban-header";

export function KanbanPage() {
  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <KanbanHeader />
      <KanbanBoard />
    </div>
  );
}
