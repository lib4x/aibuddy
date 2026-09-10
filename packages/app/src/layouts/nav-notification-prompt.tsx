import { Bell, BellOff, ChevronDown } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { useBrowserNotification } from "@/hooks/use-browser-notification";
import { useNotificationPromptDismissed, usePreferenceActions } from "@/stores/preferences-store";

// 被拦截时的分步引导 —— 复用 设置→通知 页里的同一批文案(单一来源,避免漂移)。
const DENIED_STEP_KEYS = ["permissionDeniedStep1", "permissionDeniedStep2", "permissionDeniedStep3"] as const;

/**
 * 侧边栏底部的"浏览器通知"快捷浮框 —— 把原本藏在 设置→通知 里的授权流程提到用户
 * 眼前。两态,底部各有一对动作按钮(次要「暂时不用」= 永久关掉 + 主要「开启」):
 *
 * - `default`(还没决定):「浏览器通知」+「暂时不用 / 开启」;点开启弹浏览器授权,
 *   授予后顺带打开主开关(desktopPrefs.enabled),用户点一次就真能收到通知。
 * - `denied`(被浏览器拦截):`request()` 已无法再弹授权,改为「通知已被拦截」+ 可展开
 *   的三步引导 + 单个「暂时不用」。
 *
 * `granted` / `unsupported`,或用户已关掉 → 不显示。
 */
export function NavNotificationPrompt() {
  const { t } = useTranslation("common");
  const { t: tSettings } = useTranslation("settings");
  const { permission, request } = useBrowserNotification();
  const dismissed = useNotificationPromptDismissed();
  const { setDesktopNotification, dismissNotificationPrompt } = usePreferenceActions();

  // 只在"还没决定"或"被拦截"时提示。granted / unsupported / 已关掉 → 不显示。
  if (dismissed || (permission !== "default" && permission !== "denied")) return null;

  const blocked = permission === "denied";

  const handleEnable = async () => {
    const next = await request();
    // 授予后打开主开关,让通知真正生效(权限随之变 granted → 本卡自动隐藏)。
    if (next === "granted") setDesktopNotification("enabled", true);
  };

  return (
    // 浮框:脱离布局流,悬浮在用户资料正上方(bottom-full),popover 皮肤 + 阴影。
    // 只留左右+顶部内边距(pb-0),让浮框底边紧贴用户行、中间不留空。
    <div className="absolute inset-x-0 bottom-full z-30 px-2 pt-2">
      <div className="bg-popover text-popover-foreground rounded-xl border p-3 shadow-lg">
        <div className="flex items-center gap-2">
          {blocked ? <BellOff className="size-4 shrink-0" /> : <Bell className="size-4 shrink-0" />}
          <span className="text-sm font-semibold">
            {blocked ? t("notifyPrompt.blockedTitle") : t("notifyPrompt.title")}
          </span>
        </div>
        <p className="text-muted-foreground mt-1 text-xs">
          {blocked ? t("notifyPrompt.blockedSubtitle") : t("notifyPrompt.subtitle")}
        </p>

        {blocked && (
          <Collapsible className="mt-2">
            <CollapsibleTrigger className="group text-muted-foreground hover:text-foreground flex items-center gap-1 text-xs outline-none">
              <ChevronDown className="size-3.5 transition-transform group-data-[state=open]:rotate-180" />
              {tSettings("notifications.permissionDeniedHelp")}
            </CollapsibleTrigger>
            <CollapsibleContent>
              <ol className="text-muted-foreground mt-1.5 list-decimal space-y-1 pl-5 text-xs">
                {DENIED_STEP_KEYS.map((key) => (
                  <li key={key}>{tSettings(`notifications.${key}`)}</li>
                ))}
              </ol>
            </CollapsibleContent>
          </Collapsible>
        )}

        <div className={cn("mt-3 gap-2", blocked ? "flex" : "grid grid-cols-2")}>
          <Button variant="outline" size="sm" className="w-full text-xs" onClick={dismissNotificationPrompt}>
            {t("notifyPrompt.later")}
          </Button>
          {!blocked && (
            <Button size="sm" className="w-full text-xs" onClick={() => void handleEnable()}>
              {t("notifyPrompt.enable")}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
