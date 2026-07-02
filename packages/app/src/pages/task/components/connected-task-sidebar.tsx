import { useSidebarTasks } from "@/hooks/queries/use-task";
import { TaskSidebar } from "@/layouts/task-sidebar";

import { TaskList } from "./task-list";

/**
 * Sidebar 容器:消费 task list 查询并渲染。
 *
 * 任务通知 toast 由 `AppNotificationListener` 直接基于 WS 事件触发 ——
 * 此组件不做 diff,只负责显示当前列表状态。桌面通知的设置入口在 `/settings/notifications`。
 */
export function ConnectedTaskSidebar() {
  const { tasks, pinnedTasks, otherTasks, hasMore, isLoading } = useSidebarTasks();

  return (
    <TaskSidebar
      taskListRenderer={
        <TaskList
          pinnedTasks={pinnedTasks}
          otherTasks={otherTasks}
          allTasks={tasks}
          hasMore={hasMore}
          isLoading={isLoading}
        />
      }
    />
  );
}
