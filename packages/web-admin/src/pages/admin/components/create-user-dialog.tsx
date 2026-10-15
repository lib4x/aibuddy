import { useState } from "react";
import { Eye, EyeOff, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";

import { adminCreateUserSchema, type AdminCreateUserInput } from "@aibuddy/common";
import { ApiError } from "@aibuddy/app/api/request";
import { Button } from "@aibuddy/app/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@aibuddy/app/components/ui/dialog";
import { Input } from "@aibuddy/app/components/ui/input";
import { Label } from "@aibuddy/app/components/ui/label";
import { SaveButton } from "@aibuddy/app/components/ui/save-button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@aibuddy/app/components/ui/select";
import { useRouter } from "@aibuddy/app/context/router-context";
import { useAdminCreateUser } from "@aibuddy/web-admin/hooks/use-admin-users";

export function CreateUserDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation("admin");
  const { navigate } = useRouter();
  const createUser = useAdminCreateUser();
  const [form, setForm] = useState<AdminCreateUserInput>({
    email: "",
    name: "",
    password: "",
    role: "user",
    tier: "free",
  });
  const [showPassword, setShowPassword] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const set = <K extends keyof AdminCreateUserInput>(key: K, value: AdminCreateUserInput[K]) => {
    setForm((previous) => ({ ...previous, [key]: value }));
    setInvalid(false);
    createUser.reset();
  };
  const close = () => {
    if (createUser.isPending) return;
    createUser.reset();
    onClose();
  };
  const submit = () => {
    if (createUser.isPending) return;
    const parsed = adminCreateUserSchema.safeParse(form);
    if (!parsed.success) {
      setInvalid(true);
      return;
    }
    createUser.mutate(parsed.data, {
      onSuccess: ({ id }) => {
        createUser.reset();
        onClose();
        navigate("/admin/users/" + id);
      },
    });
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("users.create.title")}</DialogTitle>
          <DialogDescription>{t("users.create.description")}</DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
          className="space-y-5"
          aria-busy={createUser.isPending}
        >
          <fieldset disabled={createUser.isPending} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="new-user-email">{t("users.columnEmail")}</Label>
              <Input
                id="new-user-email"
                type="email"
                autoComplete="off"
                required
                maxLength={255}
                value={form.email}
                onChange={(event) => set("email", event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="new-user-name">{t("users.create.name")}</Label>
              <Input
                id="new-user-name"
                autoComplete="off"
                maxLength={255}
                value={form.name}
                onChange={(event) => set("name", event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="new-user-password">{t("users.create.password")}</Label>
              <div className="relative">
                <Input
                  id="new-user-password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  required
                  minLength={8}
                  maxLength={128}
                  value={form.password}
                  onChange={(event) => set("password", event.target.value)}
                  className="pr-10"
                  aria-describedby="new-user-password-hint"
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className="absolute top-1/2 right-1 -translate-y-1/2"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={t(showPassword ? "users.create.hidePassword" : "users.create.showPassword")}
                >
                  {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </Button>
              </div>
              <p id="new-user-password-hint" className="text-muted-foreground text-xs">
                {t("users.create.passwordHint")}
              </p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="new-user-role">{t("users.columnRoles")}</Label>
                <Select
                  disabled={createUser.isPending}
                  value={form.role}
                  onValueChange={(value) => {
                    if (value === "user" || value === "admin") set("role", value);
                  }}
                >
                  <SelectTrigger id="new-user-role" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent matchTriggerWidth>
                    <SelectItem value="user">{t("users.roleUser")}</SelectItem>
                    <SelectItem value="admin">{t("users.roleAdmin")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="new-user-tier">{t("users.columnTier")}</Label>
                <Select
                  disabled={createUser.isPending}
                  value={form.tier}
                  onValueChange={(value) => {
                    if (value === "free" || value === "lite" || value === "pro" || value === "ultra")
                      set("tier", value);
                  }}
                >
                  <SelectTrigger id="new-user-tier" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent matchTriggerWidth>
                    {(["free", "lite", "pro", "ultra"] as const).map((tier) => (
                      <SelectItem key={tier} value={tier}>
                        {t(
                          tier === "free"
                            ? "users.tierFree"
                            : tier === "lite"
                              ? "users.tierLite"
                              : tier === "pro"
                                ? "users.tierPro"
                                : "users.tierUltra",
                        )}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </fieldset>
          {(invalid || createUser.isError) && (
            <p role="alert" className="text-destructive text-sm">
              {t(
                invalid
                  ? "users.create.invalid"
                  : createUser.error instanceof ApiError && createUser.error.code === "CONFLICT"
                    ? "users.create.duplicate"
                    : "users.create.failed",
              )}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={createUser.isPending} onClick={close}>
              {t("actions.cancel")}
            </Button>
            <SaveButton
              type="submit"
              icon={Plus}
              pending={createUser.isPending}
              label={t("users.create.submit")}
              savingLabel={t("users.create.creating")}
            />
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
