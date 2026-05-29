import { useTranslation } from "react-i18next";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import type { AdminUserItem } from "@/contracts/admin.contract";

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
}: {
  user: AdminUserItem;
  form: OverviewFormState;
  onChange: (next: OverviewFormState) => void;
}) {
  const { t } = useTranslation("admin");

  const set = <K extends keyof OverviewFormState>(key: K, value: OverviewFormState[K]) =>
    onChange({ ...form, [key]: value });

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>{t("userDetail.profile.title")}</CardTitle>
          <CardDescription>{t("userDetail.profile.description")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="user-name" className="text-xs">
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
              <Label className="text-xs">{t("userDetail.profile.email")}</Label>
              <Input value={user.email} disabled className="bg-muted/40" />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">{t("userDetail.profile.username")}</Label>
              <Input
                value={user.username ?? ""}
                placeholder={t("userDetail.profile.noUsername")}
                disabled
                className="bg-muted/40"
              />
            </div>
          </div>
          <p className="text-muted-foreground text-xs">{t("userDetail.profile.readOnlyHint")}</p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("userDetail.access.title")}</CardTitle>
          <CardDescription>{t("userDetail.access.description")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <Label className="text-xs">{t("userDetail.access.role")}</Label>
              <Select value={form.role} onValueChange={(v) => set("role", v)}>
                <SelectTrigger className="w-56">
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
              <Label className="text-xs">{t("userDetail.access.tier")}</Label>
              <Select value={form.tier} onValueChange={(v) => set("tier", v)}>
                <SelectTrigger className="w-56">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent matchTriggerWidth>
                  <SelectItem value="lite">{t("users.tierLite")}</SelectItem>
                  <SelectItem value="pro">{t("users.tierPro")}</SelectItem>
                  <SelectItem value="ultra">{t("users.tierUltra")}</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-muted-foreground text-xs">{t("userDetail.access.tierHint")}</p>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("userDetail.verification.title")}</CardTitle>
          <CardDescription>{t("userDetail.verification.description")}</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex items-center justify-between gap-4">
            <div className="min-w-0 space-y-1">
              <Label className="text-sm font-medium">{t("userDetail.verification.label")}</Label>
              <p className="text-muted-foreground text-xs">
                {form.isVerified ? t("userDetail.verification.verified") : t("userDetail.verification.unverified")}
              </p>
            </div>
            <Switch checked={form.isVerified} onCheckedChange={(v) => set("isVerified", v)} />
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
