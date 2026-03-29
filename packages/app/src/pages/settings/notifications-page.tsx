import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Island } from "@/components/layout/island";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@/components/layout/page-breadcrumb";
import { Label } from "@/components/ui/label";
import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";

interface NotificationItem {
  id: string;
  labelKey: string;
  descriptionKey: string;
  defaultLabel: string;
  defaultDescription: string;
}

const EMAIL_ITEMS: NotificationItem[] = [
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

const APP_ITEMS: NotificationItem[] = [
  {
    id: "app-contact-messages",
    labelKey: "notifications.appMessages",
    descriptionKey: "notifications.appMessagesDesc",
    defaultLabel: "Messages",
    defaultDescription: "In-app notification for new messages",
  },
  {
    id: "app-task-updates",
    labelKey: "notifications.taskUpdates",
    descriptionKey: "notifications.taskUpdatesDesc",
    defaultLabel: "Task updates",
    defaultDescription: "Notifications when tasks complete or need attention",
  },
];

export function NotificationsPage() {
  const { t } = useTranslation("settings");
  const [preferences, setPreferences] = useState<Record<string, boolean>>({
    "contact-messages": true,
    "news-and-updates": false,
    "security-alerts": true,
    "app-contact-messages": true,
    "app-task-updates": true,
  });

  const toggle = (id: string) => {
    setPreferences((prev) => ({ ...prev, [id]: !prev[id] }));
    // TODO: persist to API
  };

  return (
    <Island className="flex flex-1 flex-col">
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
            <p className="text-muted-foreground text-sm">
              {t("notifications.description", "Choose what notifications you receive")}
            </p>

            <Separator />

            <div className="space-y-1">
              <h3 className="text-sm font-medium">{t("notifications.emailTitle", "Email Notifications")}</h3>
              <p className="text-muted-foreground text-xs">
                {t("notifications.emailSubtitle", "Configure which emails you receive")}
              </p>
            </div>

            <div className="space-y-4">
              {EMAIL_ITEMS.map((item) => (
                <div key={item.id} className="flex items-center justify-between gap-4">
                  <div className="space-y-0.5">
                    <Label>{t(item.labelKey, item.defaultLabel)}</Label>
                    <p className="text-muted-foreground text-xs">{t(item.descriptionKey, item.defaultDescription)}</p>
                  </div>
                  <Switch checked={preferences[item.id]} onCheckedChange={() => toggle(item.id)} />
                </div>
              ))}
            </div>

            <Separator />

            <div className="space-y-1">
              <h3 className="text-sm font-medium">{t("notifications.appTitle", "App Notifications")}</h3>
              <p className="text-muted-foreground text-xs">
                {t("notifications.appSubtitle", "In-app notification preferences")}
              </p>
            </div>

            <div className="space-y-4">
              {APP_ITEMS.map((item) => (
                <div key={item.id} className="flex items-center justify-between gap-4">
                  <div className="space-y-0.5">
                    <Label>{t(item.labelKey, item.defaultLabel)}</Label>
                    <p className="text-muted-foreground text-xs">{t(item.descriptionKey, item.defaultDescription)}</p>
                  </div>
                  <Switch checked={preferences[item.id]} onCheckedChange={() => toggle(item.id)} />
                </div>
              ))}
            </div>
          </div>
        </div>
      </ScrollAreaShadow>
    </Island>
  );
}
