import { useEffect, useState } from "react";
import { ArrowLeft, Loader2, Save } from "lucide-react";
import { useTranslation } from "react-i18next";

import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@/components/layout/page-breadcrumb";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useRouter } from "@/context/router-context";
import { useAdminUpdateUser, useAdminUser } from "@/hooks/queries/use-admin";

import { ActivityPanel } from "./components/user-detail/activity-panel";
import { CreditsPanel } from "./components/user-detail/credits-panel";
import { IdentityHero } from "./components/user-detail/identity-hero";
import { OverviewPanel, type OverviewFormState } from "./components/user-detail/overview-panel";
import { SessionsPanel } from "./components/user-detail/sessions-panel";

function deriveInitialForm(user: {
  name: string | null;
  roles: string[];
  tier: string;
  isVerified: boolean;
}): OverviewFormState {
  return {
    name: user.name ?? "",
    role: user.roles[0] ?? "user",
    tier: user.tier,
    isVerified: user.isVerified,
  };
}

export function UserEditPage({ id }: { id: string }) {
  const { t } = useTranslation("admin");
  const { navigate } = useRouter();
  const { data: user, isLoading } = useAdminUser(id);
  const updateUser = useAdminUpdateUser();

  const [form, setForm] = useState<OverviewFormState | null>(null);
  const [dirty, setDirty] = useState(false);
  const [tab, setTab] = useState("overview");

  useEffect(() => {
    if (user) {
      setForm(deriveInitialForm(user));
      setDirty(false);
    }
  }, [user]);

  const handleFormChange = (next: OverviewFormState) => {
    setForm(next);
    setDirty(true);
  };

  const handleSave = () => {
    if (!user || !form) return;
    // Send only changed fields — `updateUser` re-deletes/inserts role rows when
    // `roles` is present, so skipping unchanged fields avoids unnecessary writes.
    const currentRole = user.roles[0] ?? "user";
    const payload: { name?: string; isVerified?: boolean; roles?: string[]; tier?: string } = {};
    if (form.name !== (user.name ?? "")) payload.name = form.name;
    if (form.isVerified !== user.isVerified) payload.isVerified = form.isVerified;
    if (form.role !== currentRole) payload.roles = [form.role];
    if (form.tier !== user.tier) payload.tier = form.tier;
    if (Object.keys(payload).length === 0) {
      setDirty(false);
      return;
    }
    updateUser.mutate({ id: user.id, data: payload }, { onSuccess: () => setDirty(false) });
  };

  if (isLoading || !user || !form) {
    return (
      <div className="flex flex-1 flex-col overflow-hidden">
        <NavPanelHeader
          left={
            <PageBreadcrumb
              items={[
                { label: t("sidebar.title"), href: "/admin/users" },
                { label: t("sidebar.users"), href: "/admin/users" },
                { label: isLoading ? t("userDetail.loading") : t("userDetail.notFound") },
              ]}
            />
          }
        />
        <div className="flex flex-1 items-center justify-center">
          {isLoading ? (
            <Loader2 className="text-muted-foreground size-6 animate-spin" />
          ) : (
            <p className="text-muted-foreground text-sm">{t("userDetail.notFound")}</p>
          )}
        </div>
      </div>
    );
  }

  const displayName = user.name || user.username || user.email.split("@")[0];

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <PageBreadcrumb
            items={[
              { label: t("sidebar.title"), href: "/admin/users" },
              { label: t("sidebar.users"), href: "/admin/users" },
              { label: displayName },
            ]}
          />
        }
        right={
          <div className="flex items-center gap-2">
            {dirty && (
              <Badge variant="secondary" className="text-2xs">
                {t("userDetail.unsaved")}
              </Badge>
            )}
            <Button variant="ghost" size="sm" className="h-8" onClick={() => navigate("/admin/users")}>
              <ArrowLeft className="size-4" />
              {t("userDetail.back")}
            </Button>
            <Button size="sm" className="h-8" onClick={handleSave} disabled={!dirty || updateUser.isPending}>
              {updateUser.isPending ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
              {updateUser.isPending ? t("userDetail.saving") : t("userDetail.save")}
            </Button>
          </div>
        }
      />

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="w-full space-y-6 px-8 py-6">
          <IdentityHero user={user} />

          <Tabs value={tab} onValueChange={setTab} className="gap-6">
            <TabsList className="gap-1">
              <TabsTrigger value="overview" className="px-4">
                {t("userDetail.tabs.overview")}
              </TabsTrigger>
              <TabsTrigger value="sessions" className="px-4">
                {t("userDetail.tabs.sessions")}
              </TabsTrigger>
              <TabsTrigger value="credits" className="px-4">
                {t("userDetail.tabs.credits")}
              </TabsTrigger>
              <TabsTrigger value="activity" className="px-4">
                {t("userDetail.tabs.activity")}
              </TabsTrigger>
            </TabsList>

            <TabsContent value="overview" forceMount className="data-[state=inactive]:hidden">
              <OverviewPanel user={user} form={form} onChange={handleFormChange} />
              {updateUser.error && (
                <p className="text-destructive mt-3 text-xs">
                  {updateUser.error instanceof Error ? updateUser.error.message : t("userDetail.failedToUpdate")}
                </p>
              )}
            </TabsContent>

            <TabsContent value="sessions" forceMount className="data-[state=inactive]:hidden">
              <SessionsPanel userId={user.id} />
            </TabsContent>

            <TabsContent value="credits" forceMount className="data-[state=inactive]:hidden">
              <CreditsPanel userId={user.id} />
            </TabsContent>

            <TabsContent value="activity" forceMount className="data-[state=inactive]:hidden">
              <ActivityPanel userId={user.id} />
            </TabsContent>
          </Tabs>
        </div>
      </div>
    </div>
  );
}
