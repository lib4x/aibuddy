import { BadgeCheck, Bell, CreditCard, LogOut, Sparkles } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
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
import { ZapvolLogo } from "@/components/zapvol-logo";
import { usePlatform } from "@/context/platform-context";
import { useRouter } from "@/context/router-context";
import { useLogout, useSession } from "@/hooks/use-auth";
import { getModuleByPathname, getVisibleModules, type ModuleConfig } from "@/route-config";

function NavItem({ config, isActive }: { config: ModuleConfig; isActive: boolean }) {
  const { Link } = useRouter();
  const IconComponent = config.icon;

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Link
          to={config.href}
          className={cn(
            "relative flex h-8 w-8 items-center justify-center rounded-md transition-colors",
            isActive
              ? "bg-primary/90 text-primary-foreground shadow-sm"
              : "text-sidebar-nav-muted hover:text-sidebar-nav-foreground hover:bg-sidebar-nav-active/10",
          )}
        >
          <IconComponent className="size-4" />
          <span className="sr-only">{config.label}</span>
        </Link>
      </TooltipTrigger>
      <TooltipContent side="right" sideOffset={8}>
        {config.label}
      </TooltipContent>
    </Tooltip>
  );
}

function NavUserAvatar() {
  const { t } = useTranslation("common");
  const { data: user } = useSession();
  const { navigate } = useRouter();
  const logout = useLogout();

  if (!user) return null;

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
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuItem onClick={() => navigate("/settings/billing")}>
            <Sparkles className="mr-2 size-4" />
            {t("userMenu.upgrade", "Upgrade to Pro")}
          </DropdownMenuItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuItem onClick={() => navigate("/settings")}>
            <BadgeCheck className="mr-2 size-4" />
            {t("userMenu.account", "Account")}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => navigate("/settings/billing")}>
            <CreditCard className="mr-2 size-4" />
            {t("userMenu.billing", "Billing")}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => navigate("/settings/notifications")}>
            <Bell className="mr-2 size-4" />
            {t("userMenu.notifications", "Notifications")}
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
  const activeModule = getModuleByPathname(pathname);
  const visibleItems = getVisibleModules(platform);
  const topItems = visibleItems.filter((m) => m.position === "top");
  const bottomItems = visibleItems.filter((m) => m.position === "bottom");

  return (
    <TooltipProvider delayDuration={300}>
      <nav className="bg-sidebar-nav flex h-full w-10 flex-col items-center">
        <div className="flex h-14 w-full shrink-0 items-center justify-center pt-1">
          <ZapvolLogo className="size-7" />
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
