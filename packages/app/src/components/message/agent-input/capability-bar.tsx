import { forwardRef, type ComponentProps } from "react";
import type { Editor } from "@tiptap/react";
import { Box, Cable, LibraryBig, Paperclip } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { usePromptInputAttachments } from "@/components/ai-elements/prompt-input";
import { useAttachableKnowledgeDocuments } from "@/hooks/queries/use-knowledge";
import { useMcpServerList } from "@/hooks/queries/use-mcp";
import { useAvailableSkills } from "@/hooks/queries/use-skill";
import { useEnabledKnowledgeIds, useEnabledMcpServerIds, useTaskUIActions } from "@/stores/task-ui-store";

import { getActiveSkillNames, toggleSkill } from "./editor/skill-commands";
import { ResourcePicker } from "./resource-picker";

// ─────────────────────────────────────────────
// CapabilityBar — the composer's flat, always-visible capability row. Every
// capability (attachments / skills / knowledge / MCP) is its own button that
// opens the shared ResourcePicker; no hidden `+` menu. Active buttons tint and
// carry a count. Container-query responsive (parent adds `@container/bar`):
// under the breakpoint the labels drop to icon-only so the footer NEVER wraps.
// ─────────────────────────────────────────────

const CapButton = forwardRef<
  HTMLButtonElement,
  ComponentProps<"button"> & {
    icon: React.ReactNode;
    label: string;
    active?: boolean;
    count?: number;
    /**
     * Icon-only always — never expand to show the label, even above the
     * `@xl/bar` breakpoint. For capabilities whose icon is self-explanatory
     * (attachments = paperclip); the `title` still surfaces the label on hover.
     */
    iconOnly?: boolean;
  }
>(({ icon, label, active = false, count, iconOnly = false, className, ...props }, ref) => (
  <button
    ref={ref}
    type="button"
    title={label}
    className={cn(
      "relative inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full px-0 text-xs font-medium whitespace-nowrap transition-colors",
      !iconOnly && "@xl/bar:w-auto @xl/bar:justify-start @xl/bar:px-2",
      active
        ? "bg-accent text-accent-foreground"
        : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
      className,
    )}
    {...props}
  >
    <span className="[&>svg]:size-3.5 [&>svg]:shrink-0">{icon}</span>
    {!iconOnly && <span className="hidden @xl/bar:inline">{label}</span>}
    {/* Count is an absolute corner badge in BOTH modes — kept out of the flex flow so it
        never widens the button or compresses the label into a wrap. */}
    {count != null && count > 0 && (
      <span className="bg-primary text-primary-foreground text-2xs ring-background absolute -top-1 -right-1 inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 font-semibold tabular-nums ring-2">
        {count}
      </span>
    )}
  </button>
));
CapButton.displayName = "CapButton";

export function CapabilityBar({
  editor,
  showAttachments,
  showSkills,
  showKnowledge,
  showMcp,
  taskKnowledgeIds,
  onKnowledgeToggle,
}: {
  editor: Editor | null;
  showAttachments: boolean;
  showSkills: boolean;
  showKnowledge: boolean;
  showMcp: boolean;
  /**
   * Existing task: its CURRENT knowledge set (editable — knowledge is a resource,
   * not a locked binding). `onKnowledgeToggle` persists a change (applies to the
   * next message). Null/undefined + no handler → new task, uses the store draft.
   */
  taskKnowledgeIds?: string[] | null;
  onKnowledgeToggle?: (id: string) => void;
}) {
  const { t, i18n } = useTranslation("task");
  const isZh = i18n.language.startsWith("zh");

  const attachments = usePromptInputAttachments();

  const { list: skills } = useAvailableSkills();
  const activeSkills = editor ? getActiveSkillNames(editor) : new Set<string>();

  const knowledgeDocs = useAttachableKnowledgeDocuments();
  const enabledKnowledgeIds = useEnabledKnowledgeIds();

  const { data: mcp } = useMcpServerList();
  const readyMcp = [...(mcp?.system ?? []), ...(mcp?.user ?? [])].filter((s) => s.installed && s.authorized);
  const enabledMcpServerIds = useEnabledMcpServerIds();

  const { toggleKnowledge, toggleMcpServer } = useTaskUIActions();

  // Knowledge selection source: an existing task drives it from its persisted set
  // (edits persist via onKnowledgeToggle → apply to the next message); a new task
  // uses the composer draft. Either way the picker is editable — knowledge is a
  // resource, not a locked binding.
  const existingTask = taskKnowledgeIds != null;
  const knowledgeSelected = existingTask ? new Set(taskKnowledgeIds) : enabledKnowledgeIds;
  const onKnowledgeToggleFn = existingTask ? (onKnowledgeToggle ?? (() => {})) : toggleKnowledge;

  // Count only enabled items that ACTUALLY exist in the picker's list (ready MCP /
  // attachable docs). A stale id left in the persisted set — e.g. an MCP server
  // that's since been unauthorized, or a deleted knowledge doc — must not show a
  // phantom badge with nothing checked in the picker.
  const knowledgeCount = knowledgeDocs.reduce((n, d) => n + (knowledgeSelected.has(d.id) ? 1 : 0), 0);
  const mcpCount = readyMcp.reduce((n, s) => n + (enabledMcpServerIds.has(s.id) ? 1 : 0), 0);

  const knowIcon = <LibraryBig />;

  return (
    <>
      {showAttachments && (
        <CapButton
          icon={<Paperclip />}
          label={t("capability.attachments")}
          count={attachments.files.length}
          active={attachments.files.length > 0}
          iconOnly
          onClick={() => attachments.openFileDialog()}
        />
      )}

      {showSkills && editor && (
        <ResourcePicker
          searchPlaceholder={t("capability.searchSkills")}
          emptyText={t("addMenu.skillsEmpty")}
          items={skills.map((s) => ({
            id: s.name,
            name: s.name,
            desc: (isZh && s.descriptionZh) || s.description,
            icon: <Box className="size-4" />,
          }))}
          selected={activeSkills}
          onToggle={(name) => toggleSkill(editor, name)}
          trigger={
            <CapButton
              icon={<Box />}
              label={t("capability.skills")}
              count={activeSkills.size}
              active={activeSkills.size > 0}
            />
          }
        />
      )}

      {/* Knowledge — editable resource (new-task draft OR existing-task set that
          persists via onKnowledgeToggle). One picker; the selection source + toggle
          handler differ by mode (see derived above). */}
      {showKnowledge && (
        <ResourcePicker
          searchPlaceholder={t("capability.searchKnowledge")}
          emptyText={t("capability.knowledgeEmpty")}
          items={knowledgeDocs.map((d) => ({
            id: d.id,
            name: d.title,
            desc: [d.summary || d.source || "", t(`scope.${d.scope}`)].filter(Boolean).join(" · "),
            icon: <LibraryBig className="size-4" />,
          }))}
          selected={knowledgeSelected}
          onToggle={onKnowledgeToggleFn}
          trigger={
            <CapButton
              icon={knowIcon}
              // Nothing picked = the agent searches the whole visible knowledge base; a pick narrows it.
              label={knowledgeCount > 0 ? t("capability.knowledge") : t("capability.knowledgeAll")}
              count={knowledgeCount}
              active={knowledgeCount > 0}
            />
          }
        />
      )}

      {showMcp && (
        <ResourcePicker
          searchPlaceholder={t("capability.searchMcp")}
          emptyText={t("addMenu.mcpEmpty")}
          items={readyMcp.map((s) => ({ id: s.id, name: s.displayName }))}
          selected={enabledMcpServerIds}
          onToggle={toggleMcpServer}
          trigger={<CapButton icon={<Cable />} label={t("capability.mcp")} count={mcpCount} active={mcpCount > 0} />}
        />
      )}
    </>
  );
}
