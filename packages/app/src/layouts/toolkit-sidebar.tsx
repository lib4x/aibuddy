import { useState, type ReactNode } from "react";
import { Icon as IconifyIcon } from "@iconify/react";
import type { LucideIcon } from "lucide-react";
import { Cable, ChevronDown, ChevronRight, Cloud, Key, Network, Puzzle } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { McpServer } from "@zapvol/common";
import { SUPPORTED_PROVIDERS } from "@zapvol/common";

import { cn } from "@/lib/utils";
import { SidebarContent } from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { useRouter } from "@/context/router-context";
import { useApiKeyList } from "@/hooks/queries/use-api-key";
import { useMcpServerList } from "@/hooks/queries/use-mcp";
import { useSkillList } from "@/hooks/queries/use-skill";
import { ModuleSidebar } from "@/layouts/module-sidebar";
import { useSkillStore } from "@/pages/toolkit/store/skill-store";
import { useToolkitStore } from "@/pages/toolkit/store/toolkit-store";

/**
 * Toolkit drill panel — collapsible category groups (skills / keys / MCP), each
 * expanding to its item list; storage is a plain direct item. Clicking an item
 * selects it (store) and navigates to that category's page, which renders the
 * rich detail in the content area. The sidebar holds only name + status.
 */

type GroupKey = "skills" | "keys" | "mcp";

export function ToolkitSidebar({ onBack }: { onBack?: () => void }) {
  const { t } = useTranslation("toolkit");
  const { pathname, navigate } = useRouter();

  // Default-open the group matching the current route.
  const [open, setOpen] = useState<Record<GroupKey, boolean>>(() => ({
    skills: pathname.startsWith("/toolkit/skills"),
    keys: pathname.startsWith("/toolkit/api-keys"),
    mcp: pathname.startsWith("/toolkit/mcp"),
  }));
  const toggle = (k: GroupKey) => setOpen((o) => ({ ...o, [k]: !o[k] }));

  return (
    <ModuleSidebar title={t("sidebar.title")} onBack={onBack}>
      <SidebarContent>
        <div className="space-y-0.5 p-2">
          <ToolkitGroup icon={Puzzle} label={t("sidebar.skills", "Skills")} open={open.skills} onToggle={() => toggle("skills")}>
            <SkillsList onNavigate={() => navigate("/toolkit/skills")} />
          </ToolkitGroup>

          <ToolkitGroup icon={Key} label={t("sidebar.keys", "Keys")} open={open.keys} onToggle={() => toggle("keys")}>
            <ProvidersList onNavigate={() => navigate("/toolkit/api-keys")} />
          </ToolkitGroup>

          <ToolkitGroup icon={Cable} label={t("sidebar.mcp", "MCP")} open={open.mcp} onToggle={() => toggle("mcp")}>
            <ServersList onNavigate={() => navigate("/toolkit/mcp")} />
          </ToolkitGroup>

          {/* Storage — no sub-items, a plain direct item (full page). */}
          <button
            type="button"
            onClick={() => navigate("/storage")}
            className={cn(
              "flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-sm font-semibold transition-colors",
              pathname.startsWith("/storage") ? "bg-sidebar-accent" : "hover:bg-sidebar-accent",
            )}
          >
            <Cloud className="size-4 shrink-0" />
            <span className="flex-1 truncate">{t("sidebar.storage", "Storage")}</span>
          </button>
        </div>
      </SidebarContent>
    </ModuleSidebar>
  );
}

// ---------------------------------------------------------------------------
// Group shell + shared item
// ---------------------------------------------------------------------------

function ToolkitGroup({
  icon: Icon,
  label,
  open,
  onToggle,
  children,
}: {
  icon: LucideIcon;
  label: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <div>
      <button
        type="button"
        onClick={onToggle}
        className="hover:bg-sidebar-accent flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-sm font-semibold transition-colors"
      >
        <Icon className="size-4 shrink-0" />
        <span className="flex-1 truncate">{label}</span>
        {open ? (
          <ChevronDown className="text-muted-foreground size-4 shrink-0" />
        ) : (
          <ChevronRight className="text-muted-foreground size-4 shrink-0" />
        )}
      </button>
      {open && <div className="mt-0.5 mb-1 space-y-0.5 pl-6">{children}</div>}
    </div>
  );
}

function SubItem({
  active,
  leading,
  label,
  trailing,
  onClick,
}: {
  active: boolean;
  leading?: ReactNode;
  label: string;
  trailing?: ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors",
        active ? "bg-accent text-accent-foreground" : "hover:bg-accent/50",
      )}
    >
      {leading}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {trailing}
    </button>
  );
}

function SourceLabel({ children }: { children: ReactNode }) {
  return (
    <span className="text-muted-foreground text-2xs shrink-0 tracking-wide uppercase opacity-70">{children}</span>
  );
}

function StatusDot({ on }: { on: boolean }) {
  return <span className={cn("size-1.5 shrink-0 rounded-full", on ? "bg-green-500" : "bg-muted-foreground/40")} />;
}

// Menu-shaped skeleton — mirrors a SubItem row (leading icon + label) so the
// loading state reads as "menu items loading", not generic bars.
function ListSkeleton() {
  const widths = ["w-3/5", "w-4/5", "w-1/2", "w-2/3"];
  return (
    <div className="space-y-0.5">
      {widths.map((w, i) => (
        <div key={i} className="flex items-center gap-2 px-2 py-1.5">
          <Skeleton className="size-4 shrink-0 rounded-sm" />
          <Skeleton className={cn("h-4 rounded", w)} />
        </div>
      ))}
    </div>
  );
}

function EmptyHint({ text }: { text: string }) {
  return <p className="text-muted-foreground px-2 py-1 text-xs">{text}</p>;
}

// ---------------------------------------------------------------------------
// Per-category lists
// ---------------------------------------------------------------------------

function SkillsList({ onNavigate }: { onNavigate: () => void }) {
  const { t } = useTranslation("toolkit");
  const { data, isLoading } = useSkillList();
  const { selectedSkill, selectSkill } = useSkillStore();

  if (isLoading) return <ListSkeleton />;

  // Flat list; source shown as a trailing label instead of separate groups.
  const items = [
    ...(data?.user ?? []).map((skill) => ({ skill, sourceLabel: t("skills.sourceMine", "Mine") })),
    ...(data?.system ?? []).map((skill) => ({ skill, sourceLabel: t("skills.sourceSystem", "System") })),
  ];
  if (items.length === 0) return <EmptyHint text={t("skills.noCustomSkills")} />;

  return (
    <>
      {items.map(({ skill, sourceLabel }) => (
        <SubItem
          key={`${skill.source}:${skill.name}`}
          active={selectedSkill?.name === skill.name && selectedSkill?.source === skill.source}
          label={skill.name}
          trailing={<SourceLabel>{sourceLabel}</SourceLabel>}
          onClick={() => {
            selectSkill(skill.name, skill.source);
            onNavigate();
          }}
        />
      ))}
    </>
  );
}

function ProvidersList({ onNavigate }: { onNavigate: () => void }) {
  const { activeProvider, setActiveProvider } = useToolkitStore();
  const { data: apiKeys = [] } = useApiKeyList();
  const keyMap = new Map(apiKeys.map((k) => [k.provider, k]));

  return (
    <>
      {SUPPORTED_PROVIDERS.map((p) => (
        <SubItem
          key={p.id}
          active={activeProvider === p.id}
          leading={
            <img alt={p.name} src={`https://models.dev/logos/${p.id}.svg`} className="size-4 shrink-0 dark:invert" />
          }
          label={p.name}
          trailing={<StatusDot on={!!keyMap.get(p.id)?.enabled} />}
          onClick={() => {
            setActiveProvider(p.id);
            onNavigate();
          }}
        />
      ))}
    </>
  );
}

function ServersList({ onNavigate }: { onNavigate: () => void }) {
  const { t } = useTranslation("toolkit");
  const { activeServerId, setActiveServerId } = useToolkitStore();
  const { data, isLoading } = useMcpServerList();

  if (isLoading) return <ListSkeleton />;

  const servers: McpServer[] = [...(data?.user ?? []), ...(data?.system ?? [])];
  if (servers.length === 0) return <EmptyHint text={t("sidebar.noServersConfigured")} />;

  return (
    <>
      {servers.map((s) => (
        <SubItem
          key={s.id}
          active={activeServerId === s.id}
          leading={
            s.icon ? (
              <IconifyIcon icon={s.icon} className="text-muted-foreground size-4 shrink-0" />
            ) : (
              <Network className="text-muted-foreground size-4 shrink-0" />
            )
          }
          label={s.displayName || s.name}
          trailing={<StatusDot on={s.installed && s.enabled} />}
          onClick={() => {
            setActiveServerId(s.id);
            onNavigate();
          }}
        />
      ))}
    </>
  );
}
