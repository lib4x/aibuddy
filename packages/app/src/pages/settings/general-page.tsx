import { useRef, useState } from "react";
import { Icon } from "@iconify/react";
import { useQueryClient } from "@tanstack/react-query";
import { Camera, Link2, Loader2, Mail, User as UserIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Island } from "@/components/layout/island";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@/components/layout/page-breadcrumb";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";
import { Separator } from "@/components/ui/separator";
import { useUserService } from "@/context/service-context";
import { useSession } from "@/hooks/use-auth";

const LINKED_ACCOUNTS: Array<{ name: string; icon: string; color?: string }> = [
  { name: "Google", icon: "logos:google-icon" },
  { name: "GitHub", icon: "simple-icons:github" },
  { name: "Instagram", icon: "simple-icons:instagram", color: "#E4405F" },
  { name: "Discord", icon: "logos:discord-icon" },
];

export function GeneralPage() {
  const { t } = useTranslation("settings");
  const { data: user } = useSession();
  const userService = useUserService();
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [username, setUsername] = useState(user?.username || "");
  const [name, setName] = useState(user?.name || "");
  const [isSaving, setIsSaving] = useState(false);
  const [isDirty, setIsDirty] = useState(false);

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsUploading(true);
    try {
      await userService.uploadAvatar(file);
      void queryClient.invalidateQueries({ queryKey: ["auth", "session"] });
    } finally {
      setIsUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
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

  return (
    <Island className="flex flex-1 flex-col">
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
          <div className="mx-auto max-w-3xl">
            <p className="text-muted-foreground mt-1 text-sm">
              {t("general.description", "Update your account settings.")}
            </p>
            <Separator className="my-5" />

            <form onSubmit={handleSubmit}>
              <div className="flex items-center gap-8">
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
                    <p className="text-muted-foreground text-xs">{t("general.emailHint", "Email cannot be changed")}</p>
                  </div>
                </div>
              </div>

              <Separator className="my-7" />

              <div>
                <p className="text-base font-medium">{t("general.linkedAccounts", "Linked Accounts")}</p>
                <p className="text-muted-foreground mt-0.5 text-sm">
                  {t("general.linkedAccountsDesc", "Manage your linked accounts and their permissions.")}
                </p>
                <div className="mt-4 space-y-3">
                  {LINKED_ACCOUNTS.map((acct) => (
                    <div key={acct.name} className="flex items-center justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-4">
                        <div className="bg-muted text-foreground flex size-10 items-center justify-center rounded-lg">
                          <Icon
                            icon={acct.icon}
                            className="size-5"
                            style={acct.color ? { color: acct.color } : undefined}
                          />
                        </div>
                        <p className="truncate font-medium">Sign in with {acct.name}</p>
                      </div>
                      <Button type="button" variant="outline" size="sm" className="shrink-0 rounded-full">
                        <Link2 className="size-3.5" />
                        {t("general.connect", "Connect")}
                      </Button>
                    </div>
                  ))}
                </div>
              </div>

              <div className="mt-8 flex justify-end gap-3">
                <Button type="button" variant="outline" disabled={!isDirty} onClick={handleReset}>
                  {t("general.cancel", "Cancel")}
                </Button>
                <Button type="submit" disabled={isSaving || !isDirty}>
                  {isSaving ? t("general.saving", "Saving...") : t("general.save", "Save")}
                </Button>
              </div>
            </form>
          </div>
        </div>
      </ScrollAreaShadow>
    </Island>
  );
}
