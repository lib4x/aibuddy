import { useEffect } from "react";
import { Outlet } from "react-router-dom";

import { AIAssistantPanel } from "@/components/ai-assistant/ai-assistant-panel";
import { PromptEvaluatorPanel } from "@/components/ai-assistant/prompt-evaluator-panel";
import { AppNotificationListener } from "@/components/app-notification-listener";
import { AuthGuard } from "@/components/auth-guard";
import { DesktopTitleBar } from "@/components/layout/desktop-title-bar";
import { usePlatform } from "@/context/platform-context";
import { useRouter } from "@/context/router-context";
import { useAIAssistantStore } from "@/stores/ai-assistant-store";
import { usePromptEvaluatorStore } from "@/stores/prompt-evaluator-store";

import { NavSidebar } from "./nav-sidebar";

/**
 * 主布局：
 * - Desktop: DesktopTitleBar（自定义标题栏） + NavSidebar（单栏钻入式导航） + 内容区
 * - Web: NavSidebar + 内容区
 */
export function MainLayout() {
  const platform = usePlatform();
  const { pathname } = useRouter();
  const isAIOpen = useAIAssistantStore((s) => s.isOpen);
  const closeAI = useAIAssistantStore((s) => s.close);
  const isEvalOpen = usePromptEvaluatorStore((s) => s.isOpen);
  const closeEval = usePromptEvaluatorStore((s) => s.close);

  // 路由变化时自动关闭 AI 助手和评估面板
  useEffect(() => {
    closeAI();
    closeEval();
  }, [pathname, closeAI, closeEval]);

  return (
    <AuthGuard>
      <div className="flex h-svh w-full flex-col overflow-hidden">
        {platform === "desktop" && <DesktopTitleBar />}
        <div className="bg-sidebar flex flex-1 overflow-hidden">
          {/* Nav is part of the frame: same bg-sidebar color, full height, flush
              left, no rounding. The content floats as a rounded card — its
              rounded-left corner reveals the frame color, which matches the nav,
              so the seam is seamless (the old L1 + card relationship). */}
          <NavSidebar />
          <div className="flex flex-1 gap-0.5 overflow-hidden py-1 pr-1">
            <div className="bg-background border-border/60 flex flex-1 overflow-hidden rounded-md border">
              <Outlet />
            </div>
            {isEvalOpen && <PromptEvaluatorPanel />}
            {isAIOpen && <AIAssistantPanel />}
          </div>
        </div>
        {/* WS 通知监听器 —— 只挂载在已认证布局之内,持有连接全程接收 server 推送 */}
        <AppNotificationListener />
      </div>
    </AuthGuard>
  );
}
