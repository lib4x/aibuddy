import { X } from "lucide-react";
import { Toaster } from "sonner";

import { useTheme } from "@/theme/theme-provider";

/**
 * 应用级 toast 渲染器 —— 必须挂载一次,所有 `toast.xxx()` 调用才会真正渲染。
 *
 * 样式:不用 sonner 自带的 `richColors`(整块饱和填充,与项目低色度 mono 语言相斥),
 * 改为在 `theme/components.css` 里用 `[data-sonner-toast]` 把表面映射到项目令牌
 * (`--popover` / `--border` / `--radius` / `--font-sans`),类别色只落在图标上,
 * 取值来自 `--token-success/warning/error/info`。
 *
 * 配置:
 * - `theme`:跟随项目自有 ThemeProvider 的 dark/light(不依赖 OS preference)。
 * - `position`:`top-right`。不用底部——底部会盖住聊天页 AgentInput 的发送/中止按钮;
 *   `top` 方向的 `offset` = header 高度 + 16px 间隙,让 toast 落在 header 下方而不遮住它。
 *   高度取自 `--layout-header-height`(header 的单一来源,见 theme/components.css),
 *   header 设计高度变化时这里自动跟随,不写死像素。
 * - `closeButton`:全局开启,每条 toast 右上角都带一个可点的 X(自动消失 + 悬停暂停 + 滑动关闭仍保留,
 *   X 只是多给一条显式关闭路径)。关闭钮样式(右侧靠上、透明底、hover 染色的中性 X)在
 *   `theme/components.css` 覆写,图标由 `icons.close` 指定为 lucide `X`(sonner 默认关闭图标非 lucide),
 *   统一项目图标规范。个别要"停留等决策"的关键 toast,再在调用处叠加 `{ duration: Infinity }`。
 */
export function AppToaster() {
  const { isDark } = useTheme();
  const offset = { top: "calc(var(--layout-header-height) + 1rem)", right: "1rem" };
  return (
    <Toaster
      theme={isDark ? "dark" : "light"}
      position="top-right"
      offset={offset}
      mobileOffset={offset}
      closeButton
      icons={{ close: <X className="size-3.5" strokeWidth={2} /> }}
    />
  );
}
