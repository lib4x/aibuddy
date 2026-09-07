import { useState } from "react";
import { Globe, Lock, Share2, SquarePen, UserPlus } from "lucide-react";
import { useTranslation } from "react-i18next";

import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@/components/layout/page-breadcrumb";
import { Button } from "@/components/ui/button";
import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";

import {
  EditProfileDialog,
  InviteFriendsDialog,
  ShareProfileDialog,
  VisibilityDialog,
  type ProfileVisibility,
} from "./profile-dialogs";
import { ProfileHeatmap } from "./profile-heatmap";
import { ProfileIdentity } from "./profile-identity";
import { ProfileInsights } from "./profile-insights";
import { ProfilePlugins } from "./profile-plugins";
import { ProfileStats } from "./profile-stats";

type DialogKind = "invite" | "share" | "visibility" | "edit";

export function GeneralPage() {
  const { t } = useTranslation("settings");
  const [dialog, setDialog] = useState<DialogKind | null>(null);
  const [visibility, setVisibility] = useState<ProfileVisibility>("private");
  const isPrivate = visibility === "private";

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <PageBreadcrumb
            items={[
              { label: t("sidebar.title", "Settings"), href: "/settings" },
              { label: t("sidebar.general", "General") },
            ]}
          />
        }
        right={
          <>
            <Button variant="ghost" size="sm" onClick={() => setDialog("invite")}>
              <UserPlus className="size-4" />
              {t("profile.actions.invite", "Invite")}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setDialog("share")}>
              <Share2 className="size-4" />
              {t("profile.actions.share", "Share")}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setDialog("visibility")}>
              {isPrivate ? <Lock className="size-4" /> : <Globe className="size-4" />}
              {isPrivate ? t("profile.actions.private", "Private") : t("profile.actions.public", "Public")}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setDialog("edit")}>
              <SquarePen className="size-4" />
              {t("profile.actions.edit", "Edit")}
            </Button>
          </>
        }
      />

      <ScrollAreaShadow className="flex-1">
        <div className="p-6">
          <div className="mx-auto max-w-4xl space-y-4">
            <ProfileIdentity />
            <ProfileStats />
            <ProfileHeatmap />
            <div className="grid gap-4 md:grid-cols-2">
              <ProfileInsights />
              <ProfilePlugins />
            </div>
            <p className="text-muted-foreground text-center text-xs">
              {t("profile.placeholderNote", "Sample data — real usage stats are coming soon.")}
            </p>
          </div>
        </div>
      </ScrollAreaShadow>

      <EditProfileDialog open={dialog === "edit"} onOpenChange={(open) => setDialog(open ? "edit" : null)} />
      <InviteFriendsDialog open={dialog === "invite"} onOpenChange={(open) => setDialog(open ? "invite" : null)} />
      <ShareProfileDialog open={dialog === "share"} onOpenChange={(open) => setDialog(open ? "share" : null)} />
      <VisibilityDialog
        open={dialog === "visibility"}
        onOpenChange={(open) => setDialog(open ? "visibility" : null)}
        value={visibility}
        onChange={setVisibility}
      />
    </div>
  );
}
