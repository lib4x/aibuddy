import { Loader2, Save } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Badge } from "@aibuddy/app/components/ui/badge";
import { Button } from "@aibuddy/app/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@aibuddy/app/components/ui/card";
import { Input } from "@aibuddy/app/components/ui/input";
import { Label } from "@aibuddy/app/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@aibuddy/app/components/ui/select";
import { Switch } from "@aibuddy/app/components/ui/switch";
import type { AdminUserItem } from "@aibuddy/web-admin/contracts/admin.contract";

export interface OverviewFormState {
  name: string;
  role: string;
  tier: string;
  isVerified: boolean;
}

export function OverviewPanel({
  user,
  form,
  onChange,
  onSave,
  isSaving,
  dirty,
  error,
}: {
  user: AdminUserItem;
  form: OverviewFormState;
  onChange: (next: OverviewFormState) => void;
  onSave: () => void;
  isSaving: boolean;
  dirty: boolean;
  error?: string;
}) {
  const { t } = useTranslation("admin");

  const set = <K extends keyof OverviewFormState>(key: K, value: OverviewFormState[K]) =>
    onChange({ ...form, [key]: value });

  return (
    <div className="grid grid-cols-[1fr_296px] items-start gap-4">
      {/* ── Left: Profile ── */}
      <Card className="overflow-hidden">
        <CardHeader className="pb-4">
          <CardTitle className="text-sm font-semibold">{t("userDetail.profile.title")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="user-name" className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
                {t("userDetail.profile.name")}
              </Label>
              <Input
                id="user-name"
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

        {/* Save footer — lives inside the card */}
        <div className="border-border flex items-center gap-3 border-t px-6 py-3">
          <Button size="sm" onClick={onSave} disabled={!dirty || isSaving}>
            {isSaving ? <Loader2 className="size-3.5 animate-spin" /> : <Save className="size-3.5" />}
            {isSaving ? t("userDetail.saving") : t("userDetail.save")}
          </Button>
          {dirty && (
            <Badge variant="secondary" className="text-2xs">
              {t("userDetail.unsaved")}
            </Badge>
          )}
          {error && <p className="text-destructive text-xs">{error}</p>}
        </div>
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
              <Select value={form.role} onValueChange={(v) => set("role", v)}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent matchTriggerWidth>
                  <SelectItem value="user">{t("users.roleUser")}</SelectItem>
                  <SelectItem value="admin">{t("users.roleAdmin")}</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-muted-foreground text-xs">{t("userDetail.access.roleHint")}</p>
            </div>
            <div className="space-y-1.5">
              <Label className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
                {t("userDetail.access.tier")}
              </Label>
              <Select value={form.tier} onValueChange={(v) => set("tier", v)}>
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
              <Switch checked={form.isVerified} onCheckedChange={(v) => set("isVerified", v)} />
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
