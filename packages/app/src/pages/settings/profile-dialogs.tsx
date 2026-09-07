import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  Camera,
  Check,
  Copy,
  Eye,
  EyeOff,
  Globe,
  Loader2,
  Lock,
  Mail,
  Save,
  Send,
  User as UserIcon,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import { SaveButton } from "@/components/ui/save-button";
import { useUserClient } from "@/context/service-context";
import { useUpdatePassword, useUpdateProfile } from "@/hooks/queries/use-user";
import { useSession } from "@/hooks/use-auth";

export type ProfileVisibility = "private" | "public";

interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Read-only link row with a copy-to-clipboard button (shared by invite/share). */
function CopyableLink({ label, value }: { label: string; value: string }) {
  const { t } = useTranslation("settings");
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    void navigator.clipboard?.writeText(value);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      <InputGroup>
        <InputGroupInput value={value} readOnly />
        <InputGroupAddon align="inline-end">
          <InputGroupButton type="button" size="sm" onClick={handleCopy}>
            {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
            {copied ? t("profile.copied", "Copied") : t("profile.copy", "Copy")}
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
    </div>
  );
}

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

/** Edit profile — identity (real) + change password (real). */
export function EditProfileDialog({ open, onOpenChange }: DialogProps) {
  const { t } = useTranslation("settings");
  const { data: user } = useSession();
  const userClient = useUserClient();
  const queryClient = useQueryClient();
  const updateProfile = useUpdateProfile();
  const updatePassword = useUpdatePassword();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [username, setUsername] = useState(user?.username ?? "");
  const [name, setName] = useState(user?.name ?? "");
  const [showPasswords, setShowPasswords] = useState(false);

  // Reseed the form each time the dialog opens (or the session refreshes).
  useEffect(() => {
    if (open) {
      setUsername(user?.username ?? "");
      setName(user?.name ?? "");
    }
  }, [open, user?.username, user?.name]);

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

  const handleSave = async () => {
    await updateProfile.mutateAsync({ name, username });
    onOpenChange(false);
  };

  const handlePasswordChange = async (formData: FormData) => {
    await updatePassword.mutateAsync({
      currentPassword: String(formData.get("currentPassword") ?? ""),
      newPassword: String(formData.get("newPassword") ?? ""),
    });
    setShowPasswords(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("profile.edit.title", "Edit profile")}</DialogTitle>
          <DialogDescription>{t("profile.edit.description", "Update your identity and password.")}</DialogDescription>
        </DialogHeader>

        {/* Identity */}
        <div className="flex items-start gap-5">
          <div className="relative w-fit shrink-0">
            <Avatar
              className="size-16 cursor-pointer rounded-full"
              onClick={() => !isUploading && fileInputRef.current?.click()}
            >
              <AvatarImage src={user?.avatar ?? undefined} alt={user?.name ?? "User"} />
              <AvatarFallback className="rounded-full text-base">
                {user?.name?.charAt(0)?.toUpperCase() ?? "U"}
              </AvatarFallback>
            </Avatar>
            <div
              className="bg-background absolute -right-1 -bottom-1 flex size-6 cursor-pointer items-center justify-center rounded-full border shadow-sm"
              onClick={() => !isUploading && fileInputRef.current?.click()}
            >
              {isUploading ? <Loader2 className="size-3 animate-spin" /> : <Camera className="size-3" />}
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              className="hidden"
              onChange={handleAvatarUpload}
            />
          </div>
          <div className="grid min-w-0 flex-1 gap-3">
            <div className="space-y-1.5">
              <Label id="edit-username-label">{t("general.username", "Username")}</Label>
              <InputGroup>
                <InputGroupAddon>
                  <UserIcon className="size-4" />
                </InputGroupAddon>
                <InputGroupInput
                  aria-labelledby="edit-username-label"
                  placeholder={t("general.usernamePlaceholder", "Enter username")}
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                />
              </InputGroup>
            </div>
            <div className="space-y-1.5">
              <Label id="edit-name-label">{t("general.displayName", "Display name")}</Label>
              <InputGroup>
                <InputGroupAddon>
                  <UserIcon className="size-4" />
                </InputGroupAddon>
                <InputGroupInput
                  aria-labelledby="edit-name-label"
                  placeholder={t("general.displayNamePlaceholder", "Enter display name")}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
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

        {/* Change password */}
        <div className="border-t pt-4">
          <p className="mb-3 text-sm font-semibold">{t("profile.edit.password", "Change password")}</p>
          <form action={handlePasswordChange} className="space-y-3">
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
            <SaveButton
              type="submit"
              icon={Save}
              pending={updatePassword.isPending}
              label={t("sessions.updatePassword", "Update Password")}
            />
          </form>
        </div>

        <DialogFooter className="border-t pt-4">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t("general.cancel", "Cancel")}
          </Button>
          <SaveButton
            type="button"
            icon={Save}
            pending={updateProfile.isPending}
            onClick={handleSave}
            label={t("profile.edit.save", "Save changes")}
          />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Invite friends — UI shell over an invite link + (coming-soon) email invite. */
export function InviteFriendsDialog({ open, onOpenChange }: DialogProps) {
  const { t } = useTranslation("settings");
  const { data: user } = useSession();
  const inviteLink = `https://aibuddy.day/invite/${user?.username ?? user?.id ?? ""}`;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("profile.invite.title", "Invite friends")}</DialogTitle>
          <DialogDescription>
            {t("profile.invite.description", "Share your link — friends who join earn you bonus credits.")}
          </DialogDescription>
        </DialogHeader>
        <CopyableLink label={t("profile.invite.linkLabel", "Your invite link")} value={inviteLink} />
        <div className="space-y-1.5">
          <Label htmlFor="invite-email">{t("profile.invite.emailLabel", "Or invite by email")}</Label>
          <InputGroup>
            <InputGroupAddon>
              <Mail className="size-4" />
            </InputGroupAddon>
            <InputGroupInput
              id="invite-email"
              type="email"
              placeholder={t("profile.invite.emailPlaceholder", "friend@example.com")}
            />
          </InputGroup>
          <p className="text-muted-foreground text-xs">{t("profile.invite.soon", "Email invites are coming soon.")}</p>
        </div>
        <DialogFooter>
          <Button type="button" disabled>
            <Send className="size-4" />
            {t("profile.invite.send", "Send invite")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Share profile — UI shell over a public profile link. */
export function ShareProfileDialog({ open, onOpenChange }: DialogProps) {
  const { t } = useTranslation("settings");
  const { data: user } = useSession();
  const shareLink = `https://aibuddy.day/u/${user?.username ?? user?.id ?? ""}`;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("profile.share.title", "Share profile")}</DialogTitle>
          <DialogDescription>
            {t("profile.share.description", "Anyone with this link can view your public profile.")}
          </DialogDescription>
        </DialogHeader>
        <CopyableLink label={t("profile.share.linkLabel", "Public profile link")} value={shareLink} />
      </DialogContent>
    </Dialog>
  );
}

/** Profile visibility — UI shell; selection is local until the backend exists. */
export function VisibilityDialog({
  open,
  onOpenChange,
  value,
  onChange,
}: DialogProps & { value: ProfileVisibility; onChange: (value: ProfileVisibility) => void }) {
  const { t } = useTranslation("settings");
  const [selected, setSelected] = useState<ProfileVisibility>(value);

  useEffect(() => {
    if (open) setSelected(value);
  }, [open, value]);

  const options: Array<{ key: ProfileVisibility; icon: typeof Lock; label: string; desc: string }> = [
    {
      key: "private",
      icon: Lock,
      label: t("profile.actions.private", "Private"),
      desc: t("profile.visibility.privateDesc", "Only you can see your profile and activity."),
    },
    {
      key: "public",
      icon: Globe,
      label: t("profile.actions.public", "Public"),
      desc: t("profile.visibility.publicDesc", "Anyone with the link can view your profile."),
    },
  ];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("profile.visibility.title", "Profile visibility")}</DialogTitle>
          <DialogDescription>
            {t("profile.visibility.description", "Choose who can see your profile.")}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          {options.map((opt) => {
            const active = selected === opt.key;
            return (
              <button
                key={opt.key}
                type="button"
                onClick={() => setSelected(opt.key)}
                className={cn(
                  "flex items-start gap-3 rounded-lg border p-3 text-left transition-colors",
                  active ? "border-primary bg-primary/5" : "hover:bg-accent",
                )}
              >
                <div className="bg-muted flex size-8 shrink-0 items-center justify-center rounded-md">
                  <opt.icon className="size-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-medium">{opt.label}</p>
                  <p className="text-muted-foreground mt-0.5 text-xs">{opt.desc}</p>
                </div>
              </button>
            );
          })}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t("general.cancel", "Cancel")}
          </Button>
          <Button
            type="button"
            onClick={() => {
              onChange(selected);
              onOpenChange(false);
            }}
          >
            {t("profile.visibility.save", "Save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
