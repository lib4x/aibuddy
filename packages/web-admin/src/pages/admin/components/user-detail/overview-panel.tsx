import { useTranslation } from "react-i18next";

import { Card, CardContent, CardHeader, CardTitle } from "@aibuddy/app/components/ui/card";
import { Checkbox } from "@aibuddy/app/components/ui/checkbox";
import { Input } from "@aibuddy/app/components/ui/input";
import { Label } from "@aibuddy/app/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@aibuddy/app/components/ui/select";
import { Switch } from "@aibuddy/app/components/ui/switch";
import { useIsAdmin } from "@aibuddy/app/hooks/use-auth";
import { useRolePresentation } from "@aibuddy/app/hooks/use-role-presentation";
import type { AdminUserItem } from "@aibuddy/web-admin/contracts/admin.contract";
import { useAdminAction } from "@aibuddy/web-admin/hooks/use-admin-action";
import { useAssignableRoles } from "@aibuddy/web-admin/hooks/use-rbac";

export interface OverviewFormState {
  name: string;
  roles: string[];
  tier: string;
  isVerified: boolean;
}

export function OverviewPanel({
  user,
  form,
  onChange,
  isSaving,
}: {
  user: AdminUserItem;
  form: OverviewFormState;
  onChange: (next: OverviewFormState) => void;
  isSaving: boolean;
}) {
  const { t } = useTranslation("admin");
  const { t: tRbac } = useTranslation("rbac");
  const canWrite = useAdminAction("users.update");
  const canAssign = useAdminAction("users.assignRoles");
  const canBill = useAdminAction("billing.manage");
  const isAdmin = useIsAdmin();
  const roles = useAssignableRoles(canAssign);
  const presentRole = useRolePresentation();

  const set = <K extends keyof OverviewFormState>(key: K, value: OverviewFormState[K]) =>
    onChange({ ...form, [key]: value });

  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[1fr_296px]">
      {/* ── Left: Profile ── */}
      <Card className="overflow-hidden">
        <CardHeader className="pb-4">
          <CardTitle className="text-sm font-semibold">{t("userDetail.profile.title")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="user-name" className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
                {t("userDetail.profile.name")}
              </Label>
              <Input
                id="user-name"
                disabled={isSaving || !canWrite}
                value={form.name}
                onChange={(e) => set("name", e.target.value)}
                placeholder={t("userDetail.profile.namePlaceholder")}
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
                {t("userDetail.profile.email")}
              </Label>
              <Input value={user.email} disabled className="bg-muted/40" />
            </div>
            <div className="space-y-1.5">
              <Label className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
                {t("userDetail.profile.username")}
              </Label>
              <Input
                value={user.username ?? ""}
                placeholder={t("userDetail.profile.noUsername")}
                disabled
                className="bg-muted/40"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-muted-foreground text-xs font-medium tracking-wide uppercase">User ID</Label>
              <Input value={user.id} disabled className="bg-muted/40 font-mono text-xs" />
            </div>
          </div>
          <p className="text-muted-foreground text-xs">{t("userDetail.profile.readOnlyHint")}</p>
        </CardContent>
      </Card>

      {/* ── Right: Access + Verification ── */}
      <div className="flex flex-col gap-4">
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-semibold">{t("userDetail.access.title")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <Label className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
                {t("userDetail.access.role")}
              </Label>
              {canAssign ? (
                <div className="space-y-2">
                  {roles.isPending && <p role="status">{tRbac("status.loading")}</p>}
                  {roles.isError && (
                    <p role="alert" className="text-destructive">
                      {tRbac("status.failed")}
                    </p>
                  )}
                  {roles.data?.map((role) => (
                    <label key={role.id} className="flex items-center gap-2 text-sm">
                      <Checkbox
                        disabled={isSaving || (!isAdmin && (role.id === "admin" || user.roles.includes("admin")))}
                        checked={form.roles.includes(role.id)}
                        onCheckedChange={(checked) =>
                          set(
                            "roles",
                            checked === true ? [...form.roles, role.id] : form.roles.filter((id) => id !== role.id),
                          )
                        }
                      />
                      {presentRole(role).name}
                    </label>
                  ))}
                </div>
              ) : (
                <p className="text-sm">{form.roles.join("、") || "—"}</p>
              )}
              <p className="text-muted-foreground text-xs">{tRbac("roles.unionHint")}</p>
            </div>
            <div className="space-y-1.5">
              <Label className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
                {t("userDetail.access.tier")}
              </Label>
              <Select disabled={isSaving || !canBill} value={form.tier} onValueChange={(v) => set("tier", v)}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent matchTriggerWidth>
                  <SelectItem value="free">{t("users.tierFree")}</SelectItem>
                  <SelectItem value="lite">{t("users.tierLite")}</SelectItem>
                  <SelectItem value="pro">{t("users.tierPro")}</SelectItem>
                  <SelectItem value="ultra">{t("users.tierUltra")}</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-muted-foreground text-xs">{t("userDetail.access.tierHint")}</p>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-semibold">{t("userDetail.verification.title")}</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex items-center justify-between gap-4">
              <div className="min-w-0 space-y-1">
                <p className="text-sm font-medium">{t("userDetail.verification.label")}</p>
                <p className="text-muted-foreground text-xs">
                  {form.isVerified ? t("userDetail.verification.verified") : t("userDetail.verification.unverified")}
                </p>
              </div>
              <Switch
                disabled={isSaving || !canWrite}
                aria-label={t("userDetail.verification.label")}
                checked={form.isVerified}
                onCheckedChange={(v) => set("isVerified", v)}
              />
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
