import { useState } from "react";
import { Icon } from "@iconify/react";
import { Row, Table } from "@tanstack/react-table";
import { EllipsisVertical, SquarePen } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import type { AdminUserItem } from "@/contracts/admin.contract";
import { useAdminUpdateUser } from "@/hooks/queries/use-admin";

export function RowActions({ row, table }: { row: Row<AdminUserItem>; table: Table<AdminUserItem> }) {
  const { t } = useTranslation("admin");
  const [editOpen, setEditOpen] = useState(false);

  const handleSuccess = () => {
    table.options.meta?.refetchData?.();
  };

  return (
    <>
      <div className="flex justify-center">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm">
              <EllipsisVertical className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => setEditOpen(true)}>
              <SquarePen className="size-4" />
              {t("editUser.edit")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <EditUserDialog user={row.original} open={editOpen} onOpenChange={setEditOpen} onSuccess={handleSuccess} />
    </>
  );
}

// ============================================================================
// Edit User Dialog
// ============================================================================

interface EditFormValues {
  name: string;
  isVerified: boolean;
  role: string;
  tier: string;
}

function EditUserDialog({
  user,
  open,
  onOpenChange,
  onSuccess,
}: {
  user: AdminUserItem;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onSuccess: () => void;
}) {
  const currentRole = user.roles[0] ?? "user";

  const [form, setForm] = useState<EditFormValues>({
    name: user.name ?? "",
    isVerified: user.isVerified,
    role: currentRole,
    tier: user.tier,
  });

  const { t } = useTranslation("admin");
  const updateUser = useAdminUpdateUser();

  const displayName = user.name || user.username || user.email;

  const set = <K extends keyof EditFormValues>(key: K, value: EditFormValues[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  const handleSave = async () => {
    // Only submit changed fields
    const payload: { name?: string; isVerified?: boolean; roles?: string[]; tier?: string } = {};
    if (form.name !== (user.name ?? "")) payload.name = form.name;
    if (form.isVerified !== user.isVerified) payload.isVerified = form.isVerified;
    if (form.role !== currentRole) payload.roles = [form.role];
    if (form.tier !== user.tier) payload.tier = form.tier;

    if (Object.keys(payload).length === 0) {
      onOpenChange(false);
      return;
    }

    try {
      await updateUser.mutateAsync({ id: user.id, data: payload });
      onOpenChange(false);
      onSuccess();
    } catch {
      // Error is handled by mutation state
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("editUser.title")}</DialogTitle>
          <DialogDescription>{t("editUser.description", { name: displayName, email: user.email })}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {/* Name */}
          <div className="space-y-1.5">
            <Label className="text-xs">{t("editUser.nameLabel")}</Label>
            <Input
              value={form.name}
              onChange={(e) => set("name", e.target.value)}
              placeholder={t("editUser.namePlaceholder")}
            />
          </div>

          {/* Role */}
          <div className="space-y-1.5">
            <Label className="text-xs">{t("editUser.roleLabel")}</Label>
            <Select value={form.role} onValueChange={(v) => set("role", v)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="user">{t("users.roleUser")}</SelectItem>
                <SelectItem value="admin">{t("users.roleAdmin")}</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {/* Tier */}
          <div className="space-y-1.5">
            <Label className="text-xs">{t("editUser.tierLabel")}</Label>
            <Select value={form.tier} onValueChange={(v) => set("tier", v)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="lite">{t("users.tierLite")}</SelectItem>
                <SelectItem value="pro">{t("users.tierPro")}</SelectItem>
                <SelectItem value="ultra">{t("users.tierUltra")}</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {/* Verified */}
          <div className="flex items-center justify-between">
            <Label className="text-xs">{t("editUser.emailVerified")}</Label>
            <Switch checked={form.isVerified} onCheckedChange={(v) => set("isVerified", v)} />
          </div>

          {updateUser.error && (
            <p className="text-destructive text-xs">
              {updateUser.error instanceof Error ? updateUser.error.message : t("editUser.failedToUpdate")}
            </p>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("editUser.cancel")}
          </Button>
          <Button onClick={() => void handleSave()} disabled={updateUser.isPending}>
            {updateUser.isPending && <Icon icon="mdi:loading" className="size-3.5 animate-spin" />}
            {t("editUser.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
