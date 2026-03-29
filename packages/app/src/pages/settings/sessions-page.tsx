import { useState } from "react";
import { Monitor, Smartphone, Tablet } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Island } from "@/components/layout/island";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@/components/layout/page-breadcrumb";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";
import { Separator } from "@/components/ui/separator";

export function SessionsPage() {
  const { t } = useTranslation("settings");
  const [isChanging, setIsChanging] = useState(false);

  const handlePasswordChange = async (formData: FormData) => {
    setIsChanging(true);
    const _current = formData.get("currentPassword") as string;
    const _newPass = formData.get("newPassword") as string;
    const _confirm = formData.get("confirmPassword") as string;
    // TODO: call password change API
    setIsChanging(false);
  };

  return (
    <Island className="flex flex-1 flex-col">
      <NavPanelHeader
        left={
          <PageBreadcrumb
            items={[
              { label: t("sidebar.title", "Settings"), href: "/settings" },
              { label: t("sidebar.sessions", "Sessions") },
            ]}
          />
        }
      />
      <ScrollAreaShadow className="flex-1">
        <div className="p-6">
          <div className="mx-auto max-w-3xl space-y-6">
            <p className="text-muted-foreground text-sm">
              {t("sessions.description", "Manage your password and active sessions.")}
            </p>
            <Separator />

            {/* Password Section */}
            <div>
              <h3 className="text-sm font-medium">{t("sessions.passwordTitle", "Change Password")}</h3>
              <p className="text-muted-foreground text-sm">
                {t("sessions.passwordDescription", "Update your account password")}
              </p>
            </div>

            <form action={handlePasswordChange} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="currentPassword">{t("sessions.currentPassword", "Current Password")}</Label>
                <Input
                  id="currentPassword"
                  name="currentPassword"
                  type="password"
                  required
                  autoComplete="current-password"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="newPassword">{t("sessions.newPassword", "New Password")}</Label>
                <Input
                  id="newPassword"
                  name="newPassword"
                  type="password"
                  required
                  autoComplete="new-password"
                  placeholder={t("sessions.passwordPlaceholder", "At least 6 characters")}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="confirmPassword">{t("sessions.confirmPassword", "Confirm New Password")}</Label>
                <Input
                  id="confirmPassword"
                  name="confirmPassword"
                  type="password"
                  required
                  autoComplete="new-password"
                />
              </div>

              <Button type="submit" disabled={isChanging}>
                {isChanging ? t("sessions.updating", "Updating...") : t("sessions.updatePassword", "Update Password")}
              </Button>
            </form>

            <Separator />

            {/* Active Sessions Section */}
            <div>
              <h3 className="text-sm font-medium">{t("sessions.activeTitle", "Active Sessions")}</h3>
              <p className="text-muted-foreground text-sm">
                {t("sessions.activeDescription", "Manage devices where you're currently logged in")}
              </p>
            </div>

            <div className="space-y-3">
              <SessionItem
                icon={<Monitor className="size-5" />}
                device={t("sessions.currentDevice", "Current Device")}
                browser="Chrome 131"
                os="Windows 11"
                isCurrent
              />
              <SessionItem
                icon={<Smartphone className="size-5" />}
                device="iPhone 15"
                browser="Safari 18"
                os="iOS 18"
              />
              <SessionItem icon={<Tablet className="size-5" />} device="iPad Pro" browser="Safari 18" os="iPadOS 18" />
            </div>
          </div>
        </div>
      </ScrollAreaShadow>
    </Island>
  );
}

function SessionItem({
  icon,
  device,
  browser,
  os,
  isCurrent,
}: {
  icon: React.ReactNode;
  device: string;
  browser: string;
  os: string;
  isCurrent?: boolean;
}) {
  const { t } = useTranslation("settings");

  return (
    <div className="border-border flex items-center gap-4 rounded-lg border p-4">
      <div className="text-muted-foreground">{icon}</div>
      <div className="flex-1">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium">{device}</span>
          {isCurrent && (
            <span className="bg-success/10 text-success rounded-full px-2 py-0.5 text-xs">
              {t("sessions.current", "Current")}
            </span>
          )}
        </div>
        <p className="text-muted-foreground text-xs">
          {browser} · {os}
        </p>
      </div>
      {!isCurrent && (
        <Button variant="outline" size="sm">
          {t("sessions.terminate", "Terminate")}
        </Button>
      )}
    </div>
  );
}
