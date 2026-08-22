import { useRef, useState } from "react";
import { Icon } from "@iconify/react";
import { useQueryClient } from "@tanstack/react-query";
import { Camera, Eye, EyeOff, Link2, Loader2, Lock, Mail, Save, User as UserIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@/components/layout/page-breadcrumb";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import { SaveButton } from "@/components/ui/save-button";
import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";
import { useUserClient } from "@/context/service-context";
import { useSession } from "@/hooks/use-auth";

import { SettingsSection } from "./settings-ui";

const LINKED_ACCOUNTS: Array<{ name: string; icon: string }> = [
  { name: "Google", icon: "logos:google-icon" },
  { name: "GitHub", icon: "logos:github-icon" },
];

/** Password field styled to match the Profile inputs (icon addon + reveal toggle). */
function PasswordField({
  id,
  label,
  placeholder,
  autoComplete,
  show,
  onToggleShow,
  toggleLabel,
}: {
  id: string;
  label: string;
  placeholder?: string;
  autoComplete: string;
  show: boolean;
  onToggleShow: () => void;
  toggleLabel: string;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <InputGroup>
        <InputGroupAddon>
          <Lock className="size-4" />
        </InputGroupAddon>
        <InputGroupInput
          id={id}
          name={id}
          type={show ? "text" : "password"}
          required
          autoComplete={autoComplete}
          placeholder={placeholder}
        />
        <InputGroupAddon align="inline-end">
          <InputGroupButton type="button" size="icon-xs" aria-label={toggleLabel} onClick={onToggleShow}>
            {show ? <EyeOff /> : <Eye />}
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
    </div>
  );
}

export function GeneralPage() {
  const { t } = useTranslation("settings");
  const { data: user } = useSession();
  const userClient = useUserClient();
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [username, setUsername] = useState(user?.username || "");
  const [name, setName] = useState(user?.name || "");
  const [isSaving, setIsSaving] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const [isChanging, setIsChanging] = useState(false);
  const [showPasswords, setShowPasswords] = useState(false);

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsUploading(true);
    try {
      await userClient.uploadAvatar(file);
      void queryClient.invalidateQueries({ queryKey: ["auth", "session"] });
    } finally {
      setIsUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleProfileSave = async () => {
    setIsSaving(true);
    // TODO: call profile update API
    setIsSaving(false);
    setIsDirty(false);
  };

  const handleReset = () => {
    setUsername(user?.username || "");
    setName(user?.name || "");
    setIsDirty(false);
  };

  const handlePasswordChange = async (_formData: FormData) => {
    setIsChanging(true);
    // TODO: call password change API using _formData (currentPassword/newPassword/confirmPassword)
    setIsChanging(false);
  };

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
      />
      <ScrollAreaShadow className="flex-1">
        <div className="p-6">
          <div className="mx-auto max-w-4xl space-y-4">

            {/* ── Profile ─────────────────────────────────────────── */}
            <SettingsSection
              title={t("general.profile", "Profile")}
              description={t("general.profileDesc", "Your account identity — name, avatar, and email.")}
              footer={
                <div className="flex justify-end gap-3">
                  <Button type="button" variant="outline" disabled={!isDirty} onClick={handleReset}>
                    {t("general.cancel", "Cancel")}
                  </Button>
                  <SaveButton
                    type="button"
                    icon={Save}
                    pending={isSaving}
                    disabled={!isDirty}
                    onClick={handleProfileSave}
                    label={t("general.save", "Save")}
                  />
                </div>
              }
            >
              <div className="flex items-start gap-6">
                {/* Avatar */}
                <div className="shrink-0">
                  <div className="relative w-fit">
                    <Avatar
                      className="size-20 cursor-pointer rounded-xl"
                      onClick={() => !isUploading && fileInputRef.current?.click()}
                    >
                      <AvatarImage src={user?.avatar ?? undefined} alt={user?.name ?? "User"} />
                      <AvatarFallback className="rounded-xl text-lg">
                        {user?.name?.charAt(0)?.toUpperCase() ?? "U"}
                      </AvatarFallback>
                    </Avatar>
                    <div
                      className="bg-background absolute -right-1 -bottom-1 flex size-7 cursor-pointer items-center justify-center rounded-full border shadow-sm"
                      onClick={() => !isUploading && fileInputRef.current?.click()}
                    >
                      {isUploading ? <Loader2 className="size-3.5 animate-spin" /> : <Camera className="size-3.5" />}
                    </div>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp,image/gif"
                      className="hidden"
                      onChange={handleAvatarUpload}
                    />
                  </div>
                </div>

                {/* Form fields */}
                <div className="grid min-w-0 flex-1 grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label id="username-label">{t("general.username", "Username")}</Label>
                    <InputGroup>
                      <InputGroupAddon>
                        <UserIcon className="size-4" />
                      </InputGroupAddon>
                      <InputGroupInput
                        placeholder={t("general.usernamePlaceholder", "Enter username")}
                        aria-labelledby="username-label"
                        value={username}
                        onChange={(e) => {
                          setUsername(e.target.value);
                          setIsDirty(true);
                        }}
                      />
                    </InputGroup>
                  </div>
                  <div className="space-y-1.5">
                    <Label id="name-label">{t("general.displayName", "Display name")}</Label>
                    <InputGroup>
                      <InputGroupAddon>
                        <UserIcon className="size-4" />
                      </InputGroupAddon>
                      <InputGroupInput
                        placeholder={t("general.displayNamePlaceholder", "Enter display name")}
                        aria-labelledby="name-label"
                        value={name}
                        onChange={(e) => {
                          setName(e.target.value);
                          setIsDirty(true);
                        }}
                      />
                    </InputGroup>
                  </div>
                  <div className="space-y-1.5">
                    <Label>{t("general.email", "Email")}</Label>
                    <InputGroup>
                      <InputGroupAddon>
                        <Mail className="size-4" />
                      </InputGroupAddon>
                      <InputGroupInput value={user?.email ?? ""} disabled type="email" />
                    </InputGroup>
                  </div>
                </div>
              </div>
            </SettingsSection>

            {/* ── Linked Accounts ─────────────────────────────────── */}
            <SettingsSection
              title={t("general.linkedAccounts", "Linked Accounts")}
              description={t("general.linkedAccountsDesc", "Manage your linked accounts and their permissions.")}
            >
              <div className="divide-y">
                {LINKED_ACCOUNTS.map((acct) => (
                  <div
                    key={acct.name}
                    className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="bg-background flex size-9 shrink-0 items-center justify-center rounded-lg border">
                        <Icon icon={acct.icon} className="size-4.5" />
                      </div>
                      <p className="truncate text-sm font-medium">{acct.name}</p>
                    </div>
                    <Button type="button" variant="outline" size="sm" className="shrink-0">
                      <Link2 className="size-3.5" />
                      {t("general.connect", "Connect")}
                    </Button>
                  </div>
                ))}
              </div>
            </SettingsSection>

            {/* ── Change Password ──────────────────────────────────── */}
            <SettingsSection
              title={t("sessions.passwordTitle", "Change Password")}
              description={t("sessions.passwordDescription", "Update your account password")}
            >
              <form action={handlePasswordChange} className="space-y-4">
                <PasswordField
                  id="currentPassword"
                  label={t("sessions.currentPassword", "Current Password")}
                  autoComplete="current-password"
                  show={showPasswords}
                  onToggleShow={() => setShowPasswords((v) => !v)}
                  toggleLabel={t("sessions.togglePassword", "Show or hide password")}
                />
                <PasswordField
                  id="newPassword"
                  label={t("sessions.newPassword", "New Password")}
                  placeholder={t("sessions.passwordPlaceholder", "At least 6 characters")}
                  autoComplete="new-password"
                  show={showPasswords}
                  onToggleShow={() => setShowPasswords((v) => !v)}
                  toggleLabel={t("sessions.togglePassword", "Show or hide password")}
                />
                <PasswordField
                  id="confirmPassword"
                  label={t("sessions.confirmPassword", "Confirm New Password")}
                  autoComplete="new-password"
                  show={showPasswords}
                  onToggleShow={() => setShowPasswords((v) => !v)}
                  toggleLabel={t("sessions.togglePassword", "Show or hide password")}
                />
                <SaveButton
                  type="submit"
                  icon={Save}
                  pending={isChanging}
                  label={t("sessions.updatePassword", "Update Password")}
                />
              </form>
            </SettingsSection>

          </div>
        </div>
      </ScrollAreaShadow>
    </div>
  );
}

