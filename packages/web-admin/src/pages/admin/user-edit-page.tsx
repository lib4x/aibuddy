import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2, Save } from "lucide-react";
import { useTranslation } from "react-i18next";

import { NavPanelHeader } from "@aibuddy/app/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@aibuddy/app/components/layout/page-breadcrumb";
import { Button } from "@aibuddy/app/components/ui/button";
import { SaveButton } from "@aibuddy/app/components/ui/save-button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@aibuddy/app/components/ui/tabs";
import type { AdminUserItem } from "@aibuddy/web-admin/contracts/admin.contract";
import { useAdminUpdateUser, useAdminUser } from "@aibuddy/web-admin/hooks/use-admin";
import { useAdminAction } from "@aibuddy/web-admin/hooks/use-admin-action";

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
    roles: user.roles,
    tier: user.tier,
    isVerified: user.isVerified,
  };
}

export function UserEditPage({ id }: { id: string }) {
  return <UserEditContent key={id} id={id} />;
}

function UserEditContent({ id }: { id: string }) {
  const { t } = useTranslation("admin");
  const { data: user, isLoading } = useAdminUser(id);
  const updateUser = useAdminUpdateUser();
  const queryClient = useQueryClient();

  // Keep drafts separate from server data so background refetches cannot erase edits.
  const [draft, setDraft] = useState<OverviewFormState | null>(null);
  const [tab, setTab] = useState("overview");
  const canReadSessions = useAdminAction("users.sessions.read");
  const canReadCredits = useAdminAction("users.credits.read");
  const canReadActivity = useAdminAction("users.activity.read");
  const allowedTabs = { overview: true, sessions: canReadSessions, credits: canReadCredits, activity: canReadActivity };
  const activeTab = allowedTabs[tab as keyof typeof allowedTabs] ? tab : "overview";
  const form = draft ?? (user ? deriveInitialForm(user) : null);
  const dirty = Boolean(
    user &&
    form &&
    (form.name !== (user.name ?? "") ||
      form.roles.length !== user.roles.length ||
      form.roles.some((role) => !user.roles.includes(role)) ||
      form.tier !== user.tier ||
      form.isVerified !== user.isVerified),
  );

  const handleFormChange = (next: OverviewFormState) => {
    if (updateUser.isPending) return;
    setDraft(next);
    updateUser.reset();
  };

  const handleDiscard = () => {
    if (updateUser.isPending) return;
    setDraft(null);
    updateUser.reset();
  };

  const handleSave = () => {
    if (!user || !form || !dirty || updateUser.isPending) return;
    // Send only changed fields — `updateUser` re-deletes/inserts role rows when
    // `roles` is present, so skipping unchanged fields avoids unnecessary writes.
    const rolesChanged =
      form.roles.length !== user.roles.length || form.roles.some((role) => !user.roles.includes(role));
    const payload: { name?: string; isVerified?: boolean; roles?: string[]; tier?: string } = {};
    if (form.name !== (user.name ?? "")) payload.name = form.name;
    if (form.isVerified !== user.isVerified) payload.isVerified = form.isVerified;
    if (rolesChanged) payload.roles = form.roles;
    if (form.tier !== user.tier) payload.tier = form.tier;
    if (Object.keys(payload).length === 0) {
      setDraft(null);
      return;
    }
    updateUser.mutate(
      { id: user.id, data: payload },
      {
        onSuccess: () => {
          queryClient.setQueryData<AdminUserItem>(["admin", "user", user.id], (current) => ({
            ...(current ?? user),
            ...payload,
          }));
          setDraft(null);
        },
      },
    );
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
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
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
      />

      <Tabs value={activeTab} onValueChange={setTab} className="min-h-0 flex-1 gap-0 overflow-hidden">
        <div className="bg-background border-border/60 shrink-0 border-b px-4 sm:px-6">
          <IdentityHero user={user} />
          <div className="overflow-x-auto pb-1">
            <TabsList variant="line" className="gap-6 p-0">
              {(["overview", "credits", "activity", "sessions"] as const)
                .filter((key) => allowedTabs[key])
                .map((key) => (
                  <TabsTrigger
                    key={key}
                    value={key}
                    className="data-[state=active]:text-foreground flex-none rounded-none px-0 text-sm after:bottom-[-4px]"
                  >
                    {t(`userDetail.tabs.${key}`)}
                  </TabsTrigger>
                ))}
            </TabsList>
          </div>
        </div>

        <TabsContent
          value="overview"
          forceMount
          className="flex min-h-0 flex-col overflow-hidden data-[state=inactive]:hidden"
        >
          <form
            className="flex min-h-0 flex-1 flex-col"
            onSubmit={(event) => {
              event.preventDefault();
              handleSave();
            }}
            aria-busy={updateUser.isPending}
          >
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-5 sm:px-6">
              <OverviewPanel user={user} form={form} onChange={handleFormChange} isSaving={updateUser.isPending} />
            </div>
            <div className="bg-background border-border/60 flex shrink-0 flex-wrap items-center justify-between gap-3 border-t px-4 py-3 sm:px-6">
              <div className="min-w-0 text-xs" aria-live="polite">
                {updateUser.isError ? (
                  <p role="alert" className="text-destructive">
                    {t("userDetail.failedToUpdate")}
                  </p>
                ) : (
                  <p className="text-muted-foreground">
                    {t(
                      updateUser.isPending
                        ? "userDetail.saving"
                        : dirty
                          ? "userDetail.unsaved"
                          : updateUser.isSuccess
                            ? "userDetail.saved"
                            : "userDetail.saveScope",
                    )}
                  </p>
                )}
              </div>
              <div className="ml-auto flex shrink-0 items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!dirty || updateUser.isPending}
                  onClick={handleDiscard}
                >
                  {t("userDetail.discard")}
                </Button>
                <SaveButton
                  type="submit"
                  size="sm"
                  icon={Save}
                  pending={updateUser.isPending}
                  disabled={!dirty}
                  label={t("userDetail.saveChanges")}
                  savingLabel={t("userDetail.saving")}
                />
              </div>
            </div>
          </form>
        </TabsContent>

        <TabsContent
          value="sessions"
          forceMount
          className="min-h-0 overflow-y-auto overscroll-contain px-4 py-5 data-[state=inactive]:hidden sm:px-6"
        >
          {canReadSessions && activeTab === "sessions" && <SessionsPanel userId={user.id} />}
        </TabsContent>

        <TabsContent
          value="credits"
          forceMount
          className="min-h-0 overflow-y-auto overscroll-contain px-4 py-5 data-[state=inactive]:hidden sm:px-6"
        >
          {canReadCredits && activeTab === "credits" && <CreditsPanel userId={user.id} />}
        </TabsContent>

        <TabsContent
          value="activity"
          forceMount
          className="min-h-0 overflow-y-auto overscroll-contain px-4 py-5 data-[state=inactive]:hidden sm:px-6"
        >
          {canReadActivity && activeTab === "activity" && <ActivityPanel userId={user.id} />}
        </TabsContent>
      </Tabs>
    </div>
  );
}
