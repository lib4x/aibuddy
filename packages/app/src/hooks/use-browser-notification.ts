import { useCallback, useEffect, useState } from "react";

export type BrowserNotificationPermission = "default" | "granted" | "denied" | "unsupported";

export interface BrowserNotifyOptions {
  title: string;
  body?: string;
  /** 同 tag 的通知后到的会替换前一条,不堆叠。建议用稳定的资源 id 做 tag。 */
  tag?: string;
  /** Icon URL —— 不传时浏览器用网站 favicon。 */
  icon?: string;
  /** true 时通知不自动消失,要求用户显式 dismiss。仅用于真正需要响应的场景(HITL 等)。 */
  requireInteraction?: boolean;
  /** 用户点击通知时触发。默认行为已包含 focus 当前窗口,这个 callback 用来加导航等。 */
  onClick?: () => void;
}

/**
 * 浏览器原生通知 hook —— 包装 `Notification` API。
 *
 * 设计要点:
 * - **不在 mount 时主动申请权限** —— 用户必拒。需要外层 UI 显式调 `request()`。
 * - **API 不支持 / 权限未授予时全部 no-op** —— 调用方不需要分支判断,直接 `notify(...)`。
 * - **点击通知自动 focus 当前 tab** —— 几乎是所有场景的合理默认。
 * - **`document.visibilityState !== "hidden"` 时也不弹** —— 用户正在看当前 tab,
 *   已经有 toast,再叠 OS 通知是噪音。这是 hook 内置的 guard,调用方不需要管。
 *
 * 返回:
 * - `permission`: 当前权限状态。会订阅外部变化(其他 tab 改了浏览器设置)。
 * - `request()`: 弹原生权限请求。返回最终态。
 * - `notify(opts)`: 触发通知。被 guard 拦下时静默 no-op。
 */
export function useBrowserNotification() {
  const [permission, setPermission] = useState<BrowserNotificationPermission>(() => {
    if (typeof window === "undefined" || typeof Notification === "undefined") return "unsupported";
    return Notification.permission as BrowserNotificationPermission;
  });

  // 用 navigator.permissions 订阅权限变化(用户在另一 tab 或浏览器设置里改了)。
  // 不是所有浏览器都支持 navigator.permissions.query({name: "notifications"}),
  // 失败就降级为静态读取一次 Notification.permission。
  useEffect(() => {
    if (permission === "unsupported") return;
    if (typeof navigator === "undefined" || !navigator.permissions?.query) return;

    let cancelled = false;
    let status: PermissionStatus | null = null;
    const onChange = () => {
      if (cancelled || !status) return;
      setPermission(status.state as BrowserNotificationPermission);
    };

    navigator.permissions
      .query({ name: "notifications" as PermissionName })
      .then((s) => {
        if (cancelled) return;
        status = s;
        s.addEventListener("change", onChange);
      })
      .catch(() => {
        // 浏览器不支持,不订阅;不影响核心功能
      });

    return () => {
      cancelled = true;
      status?.removeEventListener("change", onChange);
    };
  }, [permission]);

  const request = useCallback(async (): Promise<BrowserNotificationPermission> => {
    if (typeof Notification === "undefined") return "unsupported";
    try {
      const result = await Notification.requestPermission();
      const next = result as BrowserNotificationPermission;
      setPermission(next);
      return next;
    } catch {
      return permission;
    }
  }, [permission]);

  const notify = useCallback((opts: BrowserNotifyOptions): Notification | null => {
    if (typeof Notification === "undefined") return null;
    if (Notification.permission !== "granted") return null;
    // 用户正在看当前 tab → toast 已经覆盖,不弹原生通知
    if (typeof document !== "undefined" && document.visibilityState !== "hidden") return null;

    try {
      const n = new Notification(opts.title, {
        body: opts.body,
        tag: opts.tag,
        icon: opts.icon,
        requireInteraction: opts.requireInteraction,
      });
      n.onclick = () => {
        // 通用行为:把 tab 拉到前台(浏览器允许时),再交给调用方
        try {
          window.focus();
        } catch {
          // 某些浏览器会在策略下拒绝 focus,无视
        }
        opts.onClick?.();
        n.close();
      };
      return n;
    } catch {
      // Notification 构造可能因策略原因失败(无 user gesture / 无 service worker 等)
      return null;
    }
  }, []);

  return { permission, request, notify };
}
