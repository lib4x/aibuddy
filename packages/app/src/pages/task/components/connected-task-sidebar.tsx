import { useMemo } from "react";

import { useTaskList } from "@/hooks/queries/use-task";
import { TaskSidebar } from "@/layouts/task-sidebar";

import { TaskList } from "./task-list";

export function ConnectedTaskSidebar() {
  const { data: tasks = [], isLoading } = useTaskList();

  const pinnedTasks = useMemo(() => tasks.filter((t) => t.isPinned), [tasks]);
  const otherTasks = useMemo(() => tasks.filter((t) => !t.isPinned), [tasks]);

  return (
    <TaskSidebar
      taskListRenderer={
        <TaskList pinnedTasks={pinnedTasks} otherTasks={otherTasks} allTasks={tasks} isLoading={isLoading} />
      }
    />
  );
}
