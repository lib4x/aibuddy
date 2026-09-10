import { useState } from "react";
import { CheckCircle2, ChevronDown, Circle, Info, XCircle } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@/components/layout/page-breadcrumb";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";
import { Switch } from "@/components/ui/switch";
import { useBrowserNotification, type BrowserNotificationPermission } from "@/hooks/use-browser-notification";
import { useDesktopNotificationPrefs, usePreferenceActions } from "@/stores/preferences-store";

import { SettingsRow, SettingsSection } from "./settings-ui";

interface SimpleToggleItem {
  id: string;
  labelKey: string;
  descriptionKey: string;
  defaultLabel: string;
  defaultDescription: string;
}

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
          <div className="mx-auto max-w-4xl space-y-4">
            <DesktopNotificationsSection />
            <EmailNotificationsSection />
          </div>
        </div>
      </ScrollAreaShadow>
    </div>
  );
}

// ─── Desktop notifications ────────────────────────────────────────────────────

function DesktopNotificationsSection() {
  const { t } = useTranslation("settings");
  const { permission, request } = useBrowserNotification();
  const prefs = useDesktopNotificationPrefs();
  const { setDesktopNotification } = usePreferenceActions();

  const permissionGranted = permission === "granted";
  const subOptionsActive = permissionGranted && prefs.enabled;

  return (
    <SettingsSection title={t("notifications.desktopTitle")} description={t("notifications.desktopSubtitle")}>
      <div className="space-y-4">
        <PermissionStatusBar permission={permission} onRequest={request} />

        <div className="divide-y">
          <SettingsRow
            label={t("notifications.desktopEnabled")}
            description={t("notifications.desktopEnabledDesc")}
            disabled={!permissionGranted}
          >
            <Switch
              checked={prefs.enabled}
              onCheckedChange={(v) => setDesktopNotification("enabled", v)}
              disabled={!permissionGranted}
            />
          </SettingsRow>

          <SettingsRow
            label={t("notifications.desktopCompleted")}
            description={t("notifications.desktopCompletedDesc")}
            disabled={!subOptionsActive}
            indent
          >
            <Switch
              checked={prefs.completed}
              onCheckedChange={(v) => setDesktopNotification("completed", v)}
              disabled={!subOptionsActive}
            />
          </SettingsRow>

          <SettingsRow
            label={t("notifications.desktopHitl")}
            description={t("notifications.desktopHitlDesc")}
            disabled={!subOptionsActive}
            indent
          >
            <Switch
              checked={prefs.hitl}
              onCheckedChange={(v) => setDesktopNotification("hitl", v)}
              disabled={!subOptionsActive}
            />
          </SettingsRow>

          <SettingsRow
            label={t("notifications.desktopErrored")}
            description={t("notifications.desktopErroredDesc")}
            disabled={!subOptionsActive}
            indent
          >
            <Switch
              checked={prefs.errored}
              onCheckedChange={(v) => setDesktopNotification("errored", v)}
              disabled={!subOptionsActive}
            />
          </SettingsRow>
        </div>
      </div>
    </SettingsSection>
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
    icon = <Circle className="size-4" />;
    textKey = "notifications.permissionDefault";
    actionable = true;
  }

  return (
    <div className="space-y-2">
      <div className={cn("flex items-center gap-3 rounded-md border px-3 py-2 text-xs", containerClass)}>
        <span className="shrink-0">{icon}</span>
        <span className="flex-1">{t(textKey)}</span>
        {actionable && (
          <Button size="sm" variant="default" className="h-7 px-2.5 text-xs" onClick={onRequest}>
            {t("notifications.permissionEnable")}
          </Button>
        )}
      </div>
      {/* denied 时浏览器禁止 JS 再弹授权,只能引导用户去站点设置手动改回 */}
      {permission === "denied" && <PermissionDeniedHelp />}
    </div>
  );
}

// 浏览器权限被拒后的分步引导 —— 折叠,默认收起,不喧宾夺主。
const DENIED_STEP_KEYS = ["permissionDeniedStep1", "permissionDeniedStep2", "permissionDeniedStep3"] as const;

function PermissionDeniedHelp() {
  const { t } = useTranslation("settings");
  return (
    <Collapsible>
      <CollapsibleTrigger className="group text-muted-foreground hover:text-foreground flex items-center gap-1 px-1 text-xs outline-none">
        <ChevronDown className="size-3.5 transition-transform group-data-[state=open]:rotate-180" />
        {t("notifications.permissionDeniedHelp")}
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ol className="text-muted-foreground mt-1.5 list-decimal space-y-1 pl-6 text-xs">
          {DENIED_STEP_KEYS.map((key) => (
            <li key={key}>{t(`notifications.${key}`)}</li>
          ))}
        </ol>
      </CollapsibleContent>
    </Collapsible>
  );
}

// ─── Email notifications ──────────────────────────────────────────────────────

function EmailNotificationsSection() {
  const { t } = useTranslation("settings");
  const [stubPrefs, setStubPrefs] = useState<Record<string, boolean>>({
    "contact-messages": true,
    "news-and-updates": false,
    "security-alerts": true,
  });

  return (
    <SettingsSection title={t("notifications.emailTitle")} description={t("notifications.emailSubtitle")}>
      <div className="divide-y">
        {EMAIL_ITEMS.map((item) => (
          <SettingsRow
            key={item.id}
            label={t(item.labelKey, item.defaultLabel)}
            description={t(item.descriptionKey, item.defaultDescription)}
            disabled
          >
            <Switch
              checked={stubPrefs[item.id] ?? false}
              onCheckedChange={(v) => setStubPrefs((prev) => ({ ...prev, [item.id]: v }))}
              disabled
            />
          </SettingsRow>
        ))}
      </div>
    </SettingsSection>
  );
}
