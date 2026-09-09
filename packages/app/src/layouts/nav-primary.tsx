import { BadgeCheck, Bell, CreditCard, LogOut, Palette, Sparkles } from "lucide-react";
import { useTranslation } from "react-i18next";

import { canAccess } from "@/lib/access";
import { cn } from "@/lib/utils";
import { AibuddyLogo } from "@/components/aibuddy-logo";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { usePlatform } from "@/context/platform-context";
import { useRouter } from "@/context/router-context";
import { useSubscription } from "@/hooks/queries/use-credit";
import { useLogout, useSession } from "@/hooks/use-auth";
import { getModuleByPathname, getNavModules, type ModuleConfig } from "@/route-config";

function NavItem({ config, isActive }: { config: ModuleConfig; isActive: boolean }) {
  const { Link } = useRouter();
  const { t } = useTranslation("menu");
  const IconComponent = config.icon;
  const label = t(config.id, config.label);

  return (
    <Link to={config.href} className="group relative flex w-full flex-col items-center justify-center gap-1 py-1.5">
      <span
        className={cn(
          "flex size-8 items-center justify-center rounded-md transition-colors",
          isActive
            ? "bg-primary/90 text-primary-foreground shadow-sm"
            : "text-sidebar-nav-muted group-hover:bg-sidebar-nav-active/10 group-hover:text-sidebar-nav-foreground",
        )}
      >
        <IconComponent className="size-5" />
      </span>
      <span className="text-sidebar-nav-muted text-2xs leading-none font-medium">{label}</span>
    </Link>
  );
}

function NavUserAvatar() {
  const { t } = useTranslation("common");
  const { data: user } = useSession();
  const { data: subscription } = useSubscription();
  const { navigate, Link } = useRouter();
  const logout = useLogout();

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
  const initials = name.slice(0, 1).toUpperCase();

  const handleLogout = () => {
    logout.mutate(undefined, {
      onSuccess: () => {
        navigate("/login");
      },
    });
  };

  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <button className="focus-visible:ring-ring cursor-pointer rounded-full outline-none focus-visible:ring-2">
              <Avatar className="h-8 w-8 transition-opacity hover:opacity-80">
                <AvatarImage src={user.avatar ?? undefined} alt={name} />
                <AvatarFallback className="bg-primary text-primary-foreground text-xs font-medium">
                  {initials}
                </AvatarFallback>
              </Avatar>
            </button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side="right" sideOffset={8}>
          <p className="font-medium">{name}</p>
          <p className="text-muted-foreground text-xs">{email}</p>
        </TooltipContent>
      </Tooltip>
      <DropdownMenuContent side="right" align="end" sideOffset={12} className="min-w-56">
        <DropdownMenuLabel className="p-0 font-normal">
          <div className="flex items-center gap-2 px-1 py-1.5">
            <Avatar className="h-8 w-8 rounded-lg">
              <AvatarImage src={user.avatar ?? undefined} alt={name} />
              <AvatarFallback className="rounded-lg text-xs">{initials}</AvatarFallback>
            </Avatar>
            <div className="grid flex-1 text-left text-sm leading-tight">
              <span className="truncate font-medium">{name}</span>
              <span className="text-muted-foreground truncate text-xs">{email}</span>
            </div>
          </div>
        </DropdownMenuLabel>
        {nextTierLabel && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuItem asChild>
                <Link to="/settings/billing">
                  <Sparkles className="mr-2 size-4" />
                  {t("userMenu.upgrade", { tier: nextTierLabel, defaultValue: `Upgrade to ${nextTierLabel}` })}
                </Link>
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuItem asChild>
            <Link to="/settings">
              <BadgeCheck className="mr-2 size-4" />
              {t("userMenu.account", "Account")}
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link to="/settings/appearance">
              <Palette className="mr-2 size-4" />
              {t("userMenu.appearance", "Appearance")}
            </Link>
          </DropdownMenuItem>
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
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={handleLogout} disabled={logout.isPending}>
          <LogOut className="mr-2 size-4" />
          {logout.isPending ? t("userMenu.loggingOut", "Logging out...") : t("userMenu.logout", "Log out")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function NavPrimary() {
  const { pathname } = useRouter();
  const platform = usePlatform();
  const { data: user } = useSession();
  const activeModule = getModuleByPathname(pathname);
  // Drop modules the user can't access (e.g. admin for non-admins) so the rail
  // matches what `RouteGate` will actually allow — same predicate, no drift.
  const visibleItems = getNavModules(platform).filter((m) => canAccess(user, m.access));
  const topItems = visibleItems.filter((m) => m.position === "top");
  const bottomItems = visibleItems.filter((m) => m.position === "bottom");

  return (
    <TooltipProvider delayDuration={300}>
      <nav className="bg-sidebar-nav flex h-full w-15 flex-col items-center px-2">
        <div className="flex h-[var(--layout-header-height)] w-full shrink-0 items-center justify-center pt-1">
          <AibuddyLogo className="h-8 w-auto" />
        </div>

        <div className="flex flex-1 flex-col items-center gap-1 pt-1">
          {topItems.map((item) => (
            <NavItem key={item.id} config={item} isActive={activeModule?.id === item.id} />
          ))}
        </div>

        <div className="flex flex-col items-center gap-1 pb-3">
          {bottomItems.map((item) => (
            <NavItem key={item.id} config={item} isActive={activeModule?.id === item.id} />
          ))}
          <div className="mt-1">
            <NavUserAvatar />
          </div>
        </div>
      </nav>
    </TooltipProvider>
  );
}
