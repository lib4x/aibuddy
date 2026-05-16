import { useState } from "react";
import { CheckCircle2, Circle, Info, XCircle } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@/components/layout/page-breadcrumb";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { useBrowserNotification, type BrowserNotificationPermission } from "@/hooks/use-browser-notification";
import {
  useDesktopNotificationPrefs,
  usePreferenceActions,
  type DesktopNotificationPrefs,
} from "@/stores/preferences-store";

interface SimpleToggleItem {
  id: string;
  labelKey: string;
  descriptionKey: string;
  defaultLabel: string;
  defaultDescription: string;
}

// 邮件偏好 —— server-side,目前 stub。toggle 不持久化。
const EMAIL_ITEMS: SimpleToggleItem[] = [
  {
    id: "contact-messages",
    labelKey: "notifications.contactMessages",
    descriptionKey: "notifications.contactMessagesDesc",
    defaultLabel: "Direct messages",
    defaultDescription: "Receive email when someone sends you a direct message",
  },
  {
    id: "news-and-updates",
    labelKey: "notifications.newsUpdates",
    descriptionKey: "notifications.newsUpdatesDesc",
    defaultLabel: "News & updates",
    defaultDescription: "Product updates, new features and improvements",
  },
  {
    id: "security-alerts",
    labelKey: "notifications.securityAlerts",
    descriptionKey: "notifications.securityAlertsDesc",
    defaultLabel: "Security alerts",
    defaultDescription: "Important account security notifications",
  },
];

export function NotificationsPage() {
  const { t } = useTranslation("settings");

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <PageBreadcrumb
            items={[
              { label: t("sidebar.title", "Settings"), href: "/settings" },
              { label: t("sidebar.notifications", "Notifications") },
            ]}
          />
        }
      />
      <ScrollAreaShadow className="flex-1">
        <div className="p-6">
          <div className="mx-auto max-w-3xl space-y-6">
            <p className="text-muted-foreground text-sm">{t("notifications.description")}</p>

            <DesktopNotificationsSection />

            <Separator />

            <EmailNotificationsSection />
          </div>
        </div>
      </ScrollAreaShadow>
    </div>
  );
}

// ============================================================================
// Desktop notifications —— device-level,localStorage 持久化
// ============================================================================

function DesktopNotificationsSection() {
  const { t } = useTranslation("settings");
  const { permission, request } = useBrowserNotification();
  const prefs = useDesktopNotificationPrefs();
  const { setDesktopNotification } = usePreferenceActions();

  const permissionGranted = permission === "granted";
  // 子选项可点的前提:权限已授予 + 用户主开关也开了
  const subOptionsActive = permissionGranted && prefs.enabled;

  const handleRequestPermission = async () => {
    await request();
  };

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <h3 className="text-sm font-medium">{t("notifications.desktopTitle")}</h3>
        <p className="text-muted-foreground text-xs">{t("notifications.desktopSubtitle")}</p>
      </div>

      <PermissionStatusBar permission={permission} onRequest={handleRequestPermission} />

      <div className="space-y-4 pt-2">
        <ToggleRow
          label={t("notifications.desktopEnabled")}
          description={t("notifications.desktopEnabledDesc")}
          checked={prefs.enabled}
          onChange={(v) => setDesktopNotification("enabled", v)}
          // 主开关:权限未授予时禁用,提示用户先解决权限
          disabled={!permissionGranted}
        />

        <ToggleRow
          label={t("notifications.desktopCompleted")}
          description={t("notifications.desktopCompletedDesc")}
          checked={prefs.completed}
          onChange={(v) => setDesktopNotification("completed", v)}
          disabled={!subOptionsActive}
          indent
        />
        <ToggleRow
          label={t("notifications.desktopHitl")}
          description={t("notifications.desktopHitlDesc")}
          checked={prefs.hitl}
          onChange={(v) => setDesktopNotification("hitl", v)}
          disabled={!subOptionsActive}
          indent
        />
        <ToggleRow
          label={t("notifications.desktopErrored")}
          description={t("notifications.desktopErroredDesc")}
          checked={prefs.errored}
          onChange={(v) => setDesktopNotification("errored", v)}
          disabled={!subOptionsActive}
          indent
        />
      </div>
    </div>
  );
}

function PermissionStatusBar({
  permission,
  onRequest,
}: {
  permission: BrowserNotificationPermission;
  onRequest: () => void;
}) {
  const { t } = useTranslation("settings");

  let icon = <Info className="size-4" />;
  let textKey = "notifications.permissionDefault";
  let containerClass = "border-border/50 bg-muted/30 text-muted-foreground";
  let actionable = false;

  if (permission === "granted") {
    icon = <CheckCircle2 className="size-4" />;
    textKey = "notifications.permissionGranted";
    containerClass = "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400";
  } else if (permission === "denied") {
    icon = <XCircle className="size-4" />;
    textKey = "notifications.permissionDenied";
    containerClass = "border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-400";
  } else if (permission === "unsupported") {
    icon = <XCircle className="size-4" />;
    textKey = "notifications.permissionUnsupported";
    containerClass = "border-border/50 bg-muted/30 text-muted-foreground";
  } else {
    // default —— 未请求过,可以申请
    icon = <Circle className="size-4" />;
    textKey = "notifications.permissionDefault";
    actionable = true;
  }

  return (
    <div className={cn("flex items-center gap-3 rounded-md border px-3 py-2 text-xs", containerClass)}>
      <span className="shrink-0">{icon}</span>
      <span className="flex-1">{t(textKey)}</span>
      {actionable && (
        <Button size="sm" variant="default" className="h-7 px-2.5 text-xs" onClick={onRequest}>
          {t("notifications.permissionEnable")}
        </Button>
      )}
    </div>
  );
}

// ============================================================================
// Email notifications —— server-side stub(目前不持久化,UI 占位)
// ============================================================================

function EmailNotificationsSection() {
  const { t } = useTranslation("settings");
  // 本地态 only —— TODO: 接入服务端 user preferences API 后改用 useQuery + mutation
  const [stubPrefs, setStubPrefs] = useState<Record<string, boolean>>({
    "contact-messages": true,
    "news-and-updates": false,
    "security-alerts": true,
  });

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <h3 className="text-sm font-medium">{t("notifications.emailTitle")}</h3>
        <p className="text-muted-foreground text-xs">{t("notifications.emailSubtitle")}</p>
      </div>

      <div className="space-y-4">
        {EMAIL_ITEMS.map((item) => (
          <ToggleRow
            key={item.id}
            label={t(item.labelKey, item.defaultLabel)}
            description={t(item.descriptionKey, item.defaultDescription)}
            checked={stubPrefs[item.id] ?? false}
            onChange={(v) => setStubPrefs((prev) => ({ ...prev, [item.id]: v }))}
            // 全部禁用,告诉用户尚未生效
            disabled
          />
        ))}
      </div>
    </div>
  );
}

// ============================================================================
// Shared UI
// ============================================================================

function ToggleRow({
  label,
  description,
  checked,
  onChange,
  disabled,
  indent,
}: {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
  indent?: boolean;
}) {
  return (
    <div className={cn("flex items-center justify-between gap-4", indent && "pl-6", disabled && "opacity-50")}>
      <div className="space-y-0.5">
        <Label>{label}</Label>
        {description && <p className="text-muted-foreground text-xs">{description}</p>}
      </div>
      <Switch checked={checked} onCheckedChange={onChange} disabled={disabled} />
    </div>
  );
}
