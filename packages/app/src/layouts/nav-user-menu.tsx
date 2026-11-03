import {
  ArrowRight,
  Check,
  ChevronsUpDown,
  Globe,
  KeyRound,
  LogOut,
  Monitor,
  Moon,
  Palette,
  Settings,
  ShieldCheck,
  Sparkles,
  Sun,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import { accessEntry, adminEntry } from "@/lib/admin-access";
import { cn } from "@/lib/utils";
import { AgentAvatar } from "@/components/agent-avatar";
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

export function NavUserMenu({ collapsed = false, compact = false }: { collapsed?: boolean; compact?: boolean } = {}) {
  const iconOnly = collapsed || compact;
  const { t, i18n } = useTranslation("common");
  const { t: tSettings } = useTranslation("settings");
  const { data: user } = useSession();
  const { data: subscription } = useSubscription();
  const { navigate, Link } = useRouter();
  const logout = useLogout();
  const platform = usePlatform();
  const { themeMode, setThemeMode } = useTheme();

  // Web-only: built-in admin retains the entry; delegated roles enter their first allowed page.
  const adminHref = adminEntry(user);
  const showAdmin = platform === "web" && Boolean(adminHref);
  const accessHref = platform === "web" ? accessEntry(user) : null;

  if (!user) return null;

  const nextTierLabel =
    subscription?.tier === "free"
      ? "Lite"
      : subscription?.tier === "lite"
        ? "Pro"
        : subscription?.tier === "pro"
          ? "Ultra"
          : null;
  const name = user.name || user.username || "User";
  const email = user.email ?? "";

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
    <div className={cn(compact ? "shrink-0 pl-1" : "p-2", collapsed && "flex justify-center")}>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={t("userMenu.account")}
            title={iconOnly ? t("userMenu.account") : undefined}
            className={cn(
              "hover:bg-sidebar-accent focus-visible:ring-ring flex cursor-pointer items-center rounded-md text-left transition-colors outline-none focus-visible:ring-2",
              iconOnly ? "size-8 justify-center" : "w-full gap-2 p-1",
            )}
          >
            {/* Avatar stays size-6 (sm) in both states so toggling collapse never resizes it
                (avoids flicker). Reuses AgentAvatar so it tracks the app-wide avatar treatment;
                `flat` matches the sibling chat-sidebar avatars (subtle in the hover row). */}
            <AgentAvatar name={name} avatar={user.avatar} size="sm" shape="circle" flat className="shrink-0" />
            {!iconOnly && (
              <>
                <div className="flex min-w-0 flex-1 items-baseline gap-1.5 text-left text-sm leading-tight">
                  <span className="shrink-0 font-medium">{name}</span>
                  <span className="text-muted-foreground truncate text-xs">{email}</span>
                </div>
                <ChevronsUpDown className="text-muted-foreground size-4 shrink-0" />
              </>
            )}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          side={collapsed ? "right" : "top"}
          align={iconOnly ? "end" : "start"}
          sideOffset={8}
          className={cn("min-w-56", !iconOnly && "w-(--radix-dropdown-menu-trigger-width)")}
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
          {/* Slim account menu: quick toggles (theme / language) + a single entry
              into the full Settings surface. Depth pages (account, notifications,
              billing) live behind the Settings click, not as top-level menu rows. */}
          <DropdownMenuGroup>
            <DropdownMenuItem asChild>
              <Link to="/settings">
                <Settings className="mr-2 size-4" />
                {t("settings", "Settings")}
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
          </DropdownMenuGroup>
          {(showAdmin || accessHref) && (
            <>
              <DropdownMenuSeparator />
              {showAdmin && (
                <DropdownMenuItem asChild>
                  <Link to={adminHref ?? "/admin/users"}>
                    <ShieldCheck className="mr-2 size-4" />
                    {t("userMenu.admin", "Admin")}
                  </Link>
                </DropdownMenuItem>
              )}
              {accessHref && (
                <DropdownMenuItem asChild>
                  <Link to={accessHref}>
                    <KeyRound className="mr-2 size-4" />
                    {t("userMenu.access", "Access control")}
                  </Link>
                </DropdownMenuItem>
              )}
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
