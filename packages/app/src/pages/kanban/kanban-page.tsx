import { Island } from "@/components/layout/island";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";

import { KanbanBoard } from "./components/kanban-board";
import { KanbanHeader } from "./components/kanban-header";

export function KanbanPage() {
  return (
    <Island className="flex flex-1 flex-col overflow-hidden">
      <NavPanelHeader left={<span className="text-sm font-semibold">Kanban</span>} />
      <KanbanHeader />
      <KanbanBoard />
    </Island>
  );
}
