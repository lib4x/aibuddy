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

function ZapvolLogo() {
  return (
    <svg viewBox="0 0 1024 1024" className="size-7" aria-label="Zapvol">
      <path d="M678.4 0L262.4 422.4l211.2 134.4L339.2 1024l422.4-512-204.8-121.6z" fill="#FBBF24" />
      <path
        d="M243.2 448c-12.8-6.4-19.2-12.8-19.2-25.6s0-19.2 12.8-25.6L576 57.6 512 25.6 76.8 275.2v499.2L332.8 921.6l96-345.6-185.6-128z"
        fill="#3B82F6"
      />
      <path
        d="M524.8 377.6l83.2-256-294.4 294.4L486.4 531.2c19.2 6.4 25.6 19.2 19.2 38.4l-89.6 307.2 288-358.4L537.6 422.4c-12.8-12.8-19.2-25.6-12.8-44.8z"
        fill="#FBBF24"
      />
      <path
        d="M678.4 121.6l-83.2 256 179.2 108.8c6.4 6.4 12.8 12.8 19.2 25.6 0 12.8 0 19.2-6.4 25.6L422.4 979.2 512 1024l435.2-249.6v-499.2l-268.8-153.6z"
        fill="#3B82F6"
      />
    </svg>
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
          <ZapvolLogo />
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
