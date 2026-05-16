import { useMemo } from "react";

import { useTaskList } from "@/hooks/queries/use-task";
import { TaskSidebar } from "@/layouts/task-sidebar";

import { TaskList } from "./task-list";

/**
 * Sidebar 容器:消费 task list 查询并渲染。
 *
 * 任务通知 toast 由 `AppNotificationListener` 直接基于 WS 事件触发 ——
 * 此组件不做 diff,只负责显示当前列表状态。桌面通知的设置入口在 `/settings/notifications`。
 */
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
