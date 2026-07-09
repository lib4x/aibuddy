import {
  ArrowRight,
  BadgeCheck,
  Bell,
  Check,
  ChevronsUpDown,
  CreditCard,
  Globe,
  LogOut,
  Monitor,
  Moon,
  Palette,
  ShieldCheck,
  Sparkles,
  Sun,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import chinaFlag from "@/assets/flags/china.svg";
import usaFlag from "@/assets/flags/usa.svg";
import { usePlatform } from "@/context/platform-context";
import { useRouter } from "@/context/router-context";
import { useSubscription } from "@/hooks/queries/use-credit";
import { useLogout, useSession } from "@/hooks/use-auth";
import { supportedLanguages, type Language } from "@/i18n/i18n";
import { useTheme } from "@/theme/theme-provider";

/**
 * Footer of the single nav sidebar — user identity + the account menu.
 *
 * The admin entry lives here (not in the main nav) as a mode switch: clicking
 * it navigates into the admin section, which the shell's route-derived panel
 * picks up and renders as the admin menu.
 */
const FLAGS: Record<string, string> = {
  en: usaFlag,
  zh: chinaFlag,
};

export function NavUserMenu() {
  const { t, i18n } = useTranslation("common");
  const { t: tSettings } = useTranslation("settings");
  const { data: user } = useSession();
  const { data: subscription } = useSubscription();
  const { navigate, Link } = useRouter();
  const logout = useLogout();
  const platform = usePlatform();
  const { themeMode, setThemeMode } = useTheme();

  // NOTE: prototype gates the admin entry by platform (matches the previous
  // admin-module visibility). Replace with a real role check once an admin-role
  // identifier convention is confirmed.
  const showAdmin = platform === "web";

  if (!user) return null;

  const nextTierLabel = subscription?.tier === "lite" ? "Pro" : subscription?.tier === "pro" ? "Ultra" : null;
  const name = user.name || user.username || "User";
  const email = user.email ?? "";
  const initials = name.slice(0, 1).toUpperCase();

  const currentLang = i18n.language as Language;

  const themeOptions = [
    { value: "light" as const, icon: Sun, label: tSettings("theme.light", "Light") },
    { value: "dark" as const, icon: Moon, label: tSettings("theme.dark", "Dark") },
    { value: "system" as const, icon: Monitor, label: tSettings("theme.system", "System") },
  ];

  const handleLogout = () => {
    logout.mutate(undefined, { onSuccess: () => navigate("/login") });
  };

  return (
    <div className="p-2">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button className="hover:bg-sidebar-accent focus-visible:ring-ring flex w-full cursor-pointer items-center gap-2 rounded-md p-1 text-left transition-colors outline-none focus-visible:ring-2">
            <Avatar className="size-6 rounded-md">
              <AvatarImage src={user.avatar ?? undefined} alt={name} />
              <AvatarFallback className="bg-primary text-primary-foreground rounded-md text-xs font-medium">
                {initials}
              </AvatarFallback>
            </Avatar>
            <div className="flex min-w-0 flex-1 items-baseline gap-1.5 text-left text-sm leading-tight">
              <span className="shrink-0 font-medium">{name}</span>
              <span className="text-muted-foreground truncate text-xs">{email}</span>
            </div>
            <ChevronsUpDown className="text-muted-foreground size-4 shrink-0" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          side="top"
          align="start"
          sideOffset={8}
          className="w-(--radix-dropdown-menu-trigger-width) min-w-56"
        >
          {nextTierLabel && (
            <>
              <DropdownMenuGroup>
                <DropdownMenuItem asChild>
                  <Link to="/settings/billing">
                    <Sparkles className="mr-2 size-4" />
                    {t("userMenu.upgrade", { tier: nextTierLabel, defaultValue: `Upgrade to ${nextTierLabel}` })}
                  </Link>
                </DropdownMenuItem>
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
            </>
          )}
          <DropdownMenuGroup>
            <DropdownMenuItem asChild>
              <Link to="/settings">
                <BadgeCheck className="mr-2 size-4" />
                {t("userMenu.account", "Account")}
              </Link>
            </DropdownMenuItem>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <Palette className="mr-2 size-4" />
                {t("userMenu.appearance", "Appearance")}
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent sideOffset={6} className="min-w-40">
                {themeOptions.map(({ value, icon: Icon, label }) => (
                  <DropdownMenuItem key={value} onClick={() => setThemeMode(value)}>
                    <Icon className="mr-2 size-4" />
                    <span className="flex-1">{label}</span>
                    {themeMode === value && <Check className="size-4" />}
                  </DropdownMenuItem>
                ))}
                <DropdownMenuSeparator />
                <DropdownMenuItem asChild>
                  <Link to="/settings/appearance">
                    <span className="flex-1">{t("userMenu.more", "More")}</span>
                    <ArrowRight className="size-4" />
                  </Link>
                </DropdownMenuItem>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <Globe className="mr-2 size-4" />
                {t("language", "Language")}
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent sideOffset={6} className="min-w-40">
                {supportedLanguages.map(({ code, label }) => (
                  <DropdownMenuItem key={code} onClick={() => void i18n.changeLanguage(code)}>
                    {FLAGS[code] ? (
                      <img src={FLAGS[code]} alt={label} width={16} height={16} className="mr-2 rounded-full" />
                    ) : (
                      <Globe className="mr-2 size-4" />
                    )}
                    <span className="flex-1">{label}</span>
                    {currentLang === code && <Check className="size-4" />}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuItem asChild>
              <Link to="/settings/notifications">
                <Bell className="mr-2 size-4" />
                {t("userMenu.notifications", "Notifications")}
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link to="/settings/billing">
                <CreditCard className="mr-2 size-4" />
                {t("userMenu.billing", "Billing")}
              </Link>
            </DropdownMenuItem>
          </DropdownMenuGroup>
          {showAdmin && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild>
                <Link to="/admin/users">
                  <ShieldCheck className="mr-2 size-4" />
                  {t("userMenu.admin", "Admin")}
                </Link>
              </DropdownMenuItem>
            </>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={handleLogout} disabled={logout.isPending}>
            <LogOut className="mr-2 size-4" />
            {logout.isPending ? t("userMenu.loggingOut", "Logging out...") : t("userMenu.logout", "Log out")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
