import { useEffect } from "react";
import { PanelLeft } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Outlet } from "react-router-dom";

import { AIAssistantPanel } from "@/components/ai-assistant/ai-assistant-panel";
import { PromptEvaluatorPanel } from "@/components/ai-assistant/prompt-evaluator-panel";
import { AppNotificationListener } from "@/components/app-notification-listener";
import { AuthGuard } from "@/components/auth-guard";
import { CitationPanel } from "@/components/knowledge/citation-panel";
import { DesktopTitleBar } from "@/components/layout/desktop-title-bar";
import { Button } from "@/components/ui/button";
import { SidebarProvider, useSidebar } from "@/components/ui/sidebar";
import { usePlatform } from "@/context/platform-context";
import { useRouter } from "@/context/router-context";
import { useAIAssistantStore } from "@/stores/ai-assistant-store";
import { useCitationPanelStore } from "@/stores/citation-panel-store";
import { usePromptEvaluatorStore } from "@/stores/prompt-evaluator-store";

import { NavSidebar } from "./nav-sidebar";

/** Seed the sidebar's initial open state from the cookie the primitive writes. */
function readSidebarOpen(): boolean {
  if (typeof document === "undefined") return true;
  const match = document.cookie.match(/(?:^|;\s*)sidebar_state=(true|false)/);
  return match ? match[1] === "true" : true;
}

/**
 * 主布局内层 —— 运行在 SidebarProvider 之内,故可读取折叠/移动抽屉状态。
 * - Desktop: DesktopTitleBar（自定义标题栏） + NavSidebar（单栏钻入式导航） + 内容区
 * - Web: NavSidebar + 内容区
 */
function MainLayoutInner() {
  const { t } = useTranslation("menu");
  const platform = usePlatform();
  const { pathname } = useRouter();
  const { isMobile, openMobile, setOpenMobile } = useSidebar();
  const isAIOpen = useAIAssistantStore((s) => s.isOpen);
  const closeAI = useAIAssistantStore((s) => s.close);
  const isEvalOpen = usePromptEvaluatorStore((s) => s.isOpen);
  const closeEval = usePromptEvaluatorStore((s) => s.close);
  const isCitationOpen = useCitationPanelStore((s) => s.target !== null);
  const closeCitation = useCitationPanelStore((s) => s.close);

  // career / workbench are art-directed product surfaces — pin their brand color via a fixed
  // token scope (see [data-surface="product"] in themes.css) so the global theme picker can't repaint them.
  const isProductSurface = pathname.startsWith("/career") || pathname.startsWith("/workbench");

  // 路由变化时自动关闭 AI 助手、评估面板,以及移动端导航抽屉。
  useEffect(() => {
    closeAI();
    closeEval();
    closeCitation();
    setOpenMobile(false);
  }, [pathname, closeAI, closeEval, closeCitation, setOpenMobile]);

  return (
    <div className="flex h-svh w-full flex-col overflow-hidden">
      {platform === "desktop" && <DesktopTitleBar />}
      <div className="bg-sidebar flex flex-1 overflow-hidden">
        {/* Nav is part of the frame: same bg-sidebar color, full height, flush
            left, no rounding. The content floats as a rounded card — its
            rounded-left corner reveals the frame color, which matches the nav,
            so the seam is seamless (the old L1 + card relationship). On mobile
            NavSidebar renders as a Sheet overlay (zero frame width). */}
        <NavSidebar />
        <div className="relative flex flex-1 gap-0.5 overflow-hidden py-1 pr-1">
          {/* Mobile-only launcher for the nav drawer — desktop keeps the always
              -visible icon rail instead, so no floating trigger is needed there. */}
          {isMobile && !openMobile && (
            <Button
              variant="ghost"
              size="icon"
              aria-label={t("openMenu")}
              onClick={() => setOpenMobile(true)}
              className="bg-background/80 absolute top-2.5 left-2.5 z-30 size-8 border shadow-sm backdrop-blur"
            >
              <PanelLeft className="size-4" />
            </Button>
          )}
          <div
            data-surface={isProductSurface ? "product" : undefined}
            className="bg-background border-border/60 flex min-w-0 flex-1 overflow-hidden rounded-md border"
          >
            <Outlet />
          </div>
          {isEvalOpen && <PromptEvaluatorPanel />}
          {isAIOpen && <AIAssistantPanel />}
          {isCitationOpen && <CitationPanel />}
        </div>
      </div>
      {/* WS 通知监听器 —— 只挂载在已认证布局之内,持有连接全程接收 server 推送 */}
      <AppNotificationListener />
    </div>
  );
}

export function MainLayout() {
  return (
    <AuthGuard>
      {/* asContext keeps the provider wrapper-less so it doesn't inject the
          default w-full min-h-svh div that breaks this nested flex layout.
          Lifted here (from NavSidebar) so both the nav and the content-area
          mobile trigger share one collapse/drawer state. */}
      <SidebarProvider asContext defaultOpen={readSidebarOpen()}>
        <MainLayoutInner />
      </SidebarProvider>
    </AuthGuard>
  );
}
