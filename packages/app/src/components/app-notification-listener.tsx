import { useCallback, useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import type { Task, WsServerMessage, WsTaskEvent } from "@aibuddy/common";

import { useRouter } from "@/context/router-context";
import { useBrowserNotification } from "@/hooks/use-browser-notification";
import { useWebSocket, useWsMessage } from "@/hooks/use-websocket";
import { useDesktopNotificationPrefs } from "@/stores/preferences-store";
import { useCurrentTaskId } from "@/stores/task-ui-store";

/**
 * 应用级 WS 通知监听器 —— 必须在认证后挂载一次,持有 WS 连接,把 server 推送的
 * 事件直接转化为客户端反应。
 *
 * 设计要点:
 *
 * - **事件驱动**:每条 `task:event` 携带显式 `kind`,客户端按 kind switch 即可,
 *   不再做 prev/current diff。意图明确,且加新事件类型零成本。
 * - **list 失效统一处理**:任何 task 事件都 invalidate `["task", "list"]`,sidebar
 *   自动 refetch,展示最新 isRunning / awaitingUserInputAt。
 * - **toast 仅在用户视野外触发**:`task.id === currentTaskId` 时跳过——用户已经在
 *   该 task 详情页,详情页内的对话区/HITL 面板已经表达了状态,不需要重复提醒。
 * - **重连补漏**:status disconnected → connected 时强制 invalidate list,捕捉
 *   断线期间错过的事件。
 * - **任务标题来自 React Query cache**:WS 事件不带 title(协议轻量),客户端
 *   从已有的 task list 缓存里查;查不到时降级为"Untitled"。
 */
export function AppNotificationListener() {
  // useWebSocket() 触发懒连接 + 暴露 status —— 让连接全程持有
  const { status } = useWebSocket();

  const queryClient = useQueryClient();
  const { navigate } = useRouter();
  const currentTaskId = useCurrentTaskId();
  const { t } = useTranslation("task");
  // 浏览器原生通知 —— hook 内置 visibility / permission guard;
  // 这一层再加用户偏好 gate,让用户能精细控制每种事件是否弹。
  const { notify } = useBrowserNotification();
  const desktopPrefs = useDesktopNotificationPrefs();

  // 偏好检查:权限 + 主开关 + 该 kind 的子开关都开才发原生通知
  const shouldDesktopNotify = useCallback(
    (kind: "completed" | "hitl" | "errored"): boolean => {
      if (!desktopPrefs.enabled) return false;
      return desktopPrefs[kind];
    },
    [desktopPrefs],
  );

  const lookupTaskTitle = useCallback(
    (taskId: string): string => {
      // task list 缓存 key 是 ["task", "list", projectId];我们用最常见的 undefined projectId
      // 取一份。即便 projectId 不匹配,标题查找返回 fallback,无害。
      const tasks = queryClient.getQueryData<Task[]>(["task", "list", undefined]);
      const task = tasks?.find((x) => x.id === taskId);
      return task?.title?.trim() || t("untitled");
    },
    [queryClient, t],
  );

  const handleTaskEvent = useCallback(
    (msg: WsTaskEvent) => {
      // 任何事件都先刷 list —— sidebar 跟着变
      void queryClient.invalidateQueries({ queryKey: ["task", "list"] });

      // 用户当前正打开该 task → 不弹 toast(详情页已表达状态)
      if (msg.taskId === currentTaskId) return;

      const taskTitle = lookupTaskTitle(msg.taskId);
      const navigateAction = {
        label: t("toast.taskCompletedAction"),
        onClick: () => navigate(`/tasks/${msg.taskId}`),
      };
      // 通知点击时:focus 已由 hook 内置;这里加导航
      const browserNotifyClick = () => navigate(`/tasks/${msg.taskId}`);
      const browserNotifyTag = `task-${msg.taskId}`;

      switch (msg.kind) {
        case "completed":
          toast.success(t("toast.taskCompleted"), {
            description: taskTitle,
            action: navigateAction,
          });
          if (shouldDesktopNotify("completed")) {
            notify({
              title: t("notification.taskCompleted"),
              body: taskTitle,
              tag: browserNotifyTag,
              onClick: browserNotifyClick,
            });
          }
          break;
        case "hitl":
          toast.info(t("toast.taskNeedsInput"), {
            description: taskTitle,
            action: navigateAction,
            duration: Infinity, // 需用户决策,不自动消失
            closeButton: true, // 右侧 X 手动关闭
          });
          if (shouldDesktopNotify("hitl")) {
            notify({
              title: t("notification.taskNeedsInput"),
              body: taskTitle,
              tag: browserNotifyTag,
              requireInteraction: true, // HITL 需用户响应,不自动消失
              onClick: browserNotifyClick,
            });
          }
          break;
        case "errored":
          toast.error(t("toast.taskErrored"), {
            description: msg.errorMessage || taskTitle,
            action: navigateAction,
            duration: Infinity, // 关键错误,留待用户读完/处理
            closeButton: true, // 右侧 X 手动关闭
          });
          if (shouldDesktopNotify("errored")) {
            notify({
              title: t("notification.taskErrored"),
              body: msg.errorMessage || taskTitle,
              tag: browserNotifyTag,
              onClick: browserNotifyClick,
            });
          }
          break;
        case "created":
        case "aborted":
          // created:用户(或 schedule)刚发起,不打扰;list 已刷
          // aborted:多为用户主动中断,他自己知道;非主动中断的也已通过 list 反映
          break;
      }
    },
    [queryClient, currentTaskId, navigate, t, lookupTaskTitle, notify, shouldDesktopNotify],
  );

  const handler = useCallback(
    (msg: WsServerMessage) => {
      if (msg.type === "task:event") handleTaskEvent(msg);
    },
    [handleTaskEvent],
  );

  useWsMessage(handler);

  // 重连补漏:disconnected → connected 时刷一次 list
  const prevStatusRef = useRef(status);
  useEffect(() => {
    const prev = prevStatusRef.current;
    if ((prev === "disconnected" || prev === "error") && status === "connected") {
      void queryClient.invalidateQueries({ queryKey: ["task", "list"] });
    }
    prevStatusRef.current = status;
  }, [status, queryClient]);

  return null;
}
