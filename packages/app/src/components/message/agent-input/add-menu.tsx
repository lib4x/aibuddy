import { Icon } from "@iconify/react";
import type { Editor } from "@tiptap/react";
import { Box, Brain, Cable, CheckCheck, ListChecks, Settings, Target } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import {
  PromptInputActionAddAttachments,
  PromptInputActionMenu,
  PromptInputActionMenuContent,
  PromptInputActionMenuTrigger,
} from "@/components/ai-elements/prompt-input";
import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/ui/dropdown-menu";
import { Switch } from "@/components/ui/switch";
import { useRouter } from "@/context/router-context";
import { useMcpServerList } from "@/hooks/queries/use-mcp";
import { useAvailableSkills } from "@/hooks/queries/use-skill";
import { useEnabledMcpServerIds, useTaskUIActions, useThinkingEnabled } from "@/stores/task-ui-store";

import { getActiveSkillNames, toggleSkill } from "./editor/skill-commands";

// ─────────────────────────────────────────────
// McpSubmenu — the "MCP" flyout. Quick enable/disable of installed +
// authorized MCP servers; install / authorize live on the manage page (kept
// out of the composer to keep this a lightweight toggle list).
// ─────────────────────────────────────────────

function McpSubmenu() {
  const { t } = useTranslation("task");
  const { navigate } = useRouter();
  const { data } = useMcpServerList();
  const enabledIds = useEnabledMcpServerIds();
  const { toggleMcpServer } = useTaskUIActions();

  // "Ready" = installed AND authorized — only these can be toggled inline.
  const ready = [...(data?.system ?? []), ...(data?.user ?? [])].filter((s) => s.installed && s.authorized);

  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <Cable className="size-4" />
        {t("addMenu.mcp")}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="w-64 p-1">
        {ready.length > 0 && (
          <DropdownMenuLabel className="text-muted-foreground/90 text-2xs font-medium tracking-[0.04em]">
            {t("addMenu.mcpAvailable", { count: ready.length })}
          </DropdownMenuLabel>
        )}

        {ready.map((server) => (
          <div
            key={server.id}
            role="button"
            tabIndex={0}
            onClick={() => toggleMcpServer(server.id)}
            className="hover:bg-accent/50 flex h-8 cursor-pointer items-center gap-2 rounded-sm px-2 transition-colors"
          >
            <span className="bg-muted flex size-5 shrink-0 items-center justify-center rounded">
              {server.icon ? (
                <Icon icon={server.icon} className="size-3" />
              ) : (
                <Cable className="text-muted-foreground size-3" />
              )}
            </span>
            <span className="min-w-0 flex-1 truncate text-sm">{server.displayName}</span>
            <Switch checked={enabledIds.has(server.id)} className="pointer-events-none scale-90" />
          </div>
        ))}

        {ready.length === 0 && (
          <p className="text-muted-foreground px-2 py-3 text-center text-xs">{t("addMenu.mcpEmpty")}</p>
        )}

        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => navigate("/toolkit/mcp")}>
          <Settings className="size-4" />
          {t("addMenu.manageMcp")}
        </DropdownMenuItem>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

// ─────────────────────────────────────────────
// SkillsSubmenu — the "技能 (Skills)" flyout. Skills are click-to-SELECT (not
// switches): clicking toggles the inline skill chip in the editor (same chip
// the `/` picker produces — one source of truth). A Check marks the ones
// currently in the input. The chips serialize to `/name ` for the backend.
// ─────────────────────────────────────────────

function SkillsSubmenu({ editor }: { editor: Editor }) {
  const { t, i18n } = useTranslation("task");
  const { list } = useAvailableSkills();
  const isZh = i18n.language.startsWith("zh");
  // Recomputed each render; the parent re-renders on every editor update (text
  // mirror), so the Check marks reflect insert/remove of the inline chips.
  const active = getActiveSkillNames(editor);

  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <Box className="size-4" />
        {t("addMenu.skills")}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="max-h-80 w-64 overflow-y-auto p-1">
        {list.length > 0 && (
          <DropdownMenuLabel className="text-muted-foreground/90 text-2xs font-medium tracking-[0.04em]">
            {t("addMenu.skillsAvailable", { count: list.length })}
          </DropdownMenuLabel>
        )}

        {list.map((skill) => {
          const isSelected = active.has(skill.name);
          return (
            <div
              key={skill.name}
              role="button"
              tabIndex={0}
              onClick={() => toggleSkill(editor, skill.name)}
              title={(isZh && skill.descriptionZh) || skill.description}
              className="hover:bg-accent/50 flex items-center gap-2 rounded-sm px-2 py-1.5 transition-colors"
            >
              <Box className="text-muted-foreground size-3.5 shrink-0" />
              <span className={cn("min-w-0 flex-1 truncate text-sm", isSelected && "text-primary font-medium")}>
                {skill.name}
              </span>
              {isSelected && <CheckCheck className="text-primary size-4 shrink-0" />}
            </div>
          );
        })}

        {list.length === 0 && (
          <p className="text-muted-foreground px-2 py-3 text-center text-xs">{t("addMenu.skillsEmpty")}</p>
        )}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

// ─────────────────────────────────────────────
// AgentInputAddMenu — the consolidated `+` menu (attachments · capability
// toggles · skills + MCP submenus). Mirrors the ChatGPT/Codex composer
// pattern so secondary capabilities live behind one entry point instead of
// separate footer buttons. Approval mode stays a footer pill (separate control).
// ─────────────────────────────────────────────

export function AgentInputAddMenu({
  showAttachments,
  showMcp,
  showSkills,
  editor,
  attachmentLabel,
}: {
  showAttachments: boolean;
  showMcp: boolean;
  /** Render the "技能 (Skills)" submenu (click-to-select). Requires `editor`
   *  — skills are inline chips in the input, toggled via the editor doc. */
  showSkills: boolean;
  editor: Editor | null;
  attachmentLabel: string;
}) {
  const { t } = useTranslation("task");
  const thinkingEnabled = useThinkingEnabled();
  const { setThinkingEnabled } = useTaskUIActions();

  return (
    <PromptInputActionMenu>
      <PromptInputActionMenuTrigger />
      <PromptInputActionMenuContent className="w-56" side="top" sideOffset={8}>
        {showAttachments && (
          <>
            <PromptInputActionAddAttachments label={attachmentLabel} />
            <DropdownMenuSeparator />
          </>
        )}

        {/* 思考模式 — 已接后端。per-message:composer 写进本轮消息 metadata.reasoning,
            orchestrator 逐轮读取。onSelect preventDefault 让菜单保持打开以便连续切换。 */}
        <DropdownMenuItem
          className="justify-between gap-2"
          onSelect={(e) => {
            e.preventDefault();
            setThinkingEnabled(!thinkingEnabled);
          }}
        >
          <span className="flex items-center gap-2">
            <Brain className="size-4" />
            {t("addMenu.thinkingMode")}
          </span>
          <Switch checked={thinkingEnabled} className="pointer-events-none scale-90" />
        </DropdownMenuItem>

        {/* Capability toggles — placeholders; backend not wired yet. Disabled so
            the surface matches the reference without faking behavior. */}
        <DropdownMenuItem disabled className="justify-between gap-2" title={t("addMenu.comingSoon")}>
          <span className="flex items-center gap-2">
            <ListChecks className="size-4" />
            {t("addMenu.planMode")}
          </span>
          <Switch disabled className="scale-90" />
        </DropdownMenuItem>
        <DropdownMenuItem disabled className="justify-between gap-2" title={t("addMenu.comingSoon")}>
          <span className="flex items-center gap-2">
            <Target className="size-4" />
            {t("addMenu.pursueGoal")}
          </span>
          <Switch disabled className="scale-90" />
        </DropdownMenuItem>

        {(showSkills && editor) || showMcp ? <DropdownMenuSeparator /> : null}
        {showSkills && editor && <SkillsSubmenu editor={editor} />}
        {showMcp && <McpSubmenu />}
      </PromptInputActionMenuContent>
    </PromptInputActionMenu>
  );
}
