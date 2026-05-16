import { Toaster } from "sonner";

import { useTheme } from "@/theme/theme-provider";

/**
 * 应用级 toast 渲染器 —— 必须挂载一次,所有 `toast.xxx()` 调用才会真正渲染。
 *
 * 配置:
 * - `richColors`:`success` 绿 / `info` 蓝 / `warning` 黄 / `error` 红 + 各自图标。
 *   不开启的话所有变体都是中性灰底,失去类别区分。
 * - `theme`:跟随项目自有 ThemeProvider 的 dark/light(不依赖 OS preference)。
 * - `position`:`bottom-right`(sonner 默认),与桌面端窗口右下角通知习惯一致。
 * - `closeButton`:用户可手动关单条;批量保留 swipe / esc 默认行为。
 */
export function AppToaster() {
  const { isDark } = useTheme();
  return <Toaster richColors closeButton theme={isDark ? "dark" : "light"} position="bottom-right" />;
}
