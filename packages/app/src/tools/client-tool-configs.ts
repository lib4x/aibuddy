/**
 * 客户端工具配置注册表
 *
 * 将工具名映射到 displayMode、组件、图标等客户端渲染配置。
 */

import type { ComponentType } from "react";
import {
  Archive,
  ArchiveRestore,
  Brain,
  Building2,
  Calendar,
  CheckCircle,
  CircleHelp,
  FileEdit,
  FilePlus,
  FileSearch,
  FileText,
  FolderOpen,
  Globe,
  LayoutGrid,
  ListChecks,
  ListTodo,
  MessageSquare,
  Move,
  Package,
  Search,
  SearchCheck,
  Sparkles,
  SquarePen,
  Terminal,
  User,
  Users,
} from "lucide-react";

import { TOOL_CONFIG_METAS, TOOL_KEY_TO_NAMES } from "@zapvol/common";
import type { ToolComponentProps, ToolDisplayMode, ToolInlineComponentProps } from "@zapvol/common";

import AskUserQuestionComponent, { AskUserQuestionInlineComponent } from "@/tools/components/ask-user-question";
import { CompleteInlineComponent } from "@/tools/components/complete";
import { ConfirmComponent, ConfirmInlineComponent } from "@/tools/components/confirm";
import { DraftScheduleInlineComponent } from "@/tools/components/draft-schedule";
import { SearchCompaniesComponent, SearchCompaniesInline } from "@/tools/components/exa-company-search";
import { SearchPeopleComponent, SearchPeopleInline } from "@/tools/components/exa-people-search";
import { FsEditFileComponent } from "@/tools/components/fs-edit-file";
import FsGlob from "@/tools/components/fs-glob";
import FsGrep from "@/tools/components/fs-grep";
import { FsLsComponent } from "@/tools/components/fs-ls";
import { FsReadFileComponent } from "@/tools/components/fs-read-file";
import { FsWriteFileComponent } from "@/tools/components/fs-write-file";
import {
  KanbanCreateCardInline,
  KanbanGetBoardInline,
  KanbanListBoardsInline,
  KanbanMoveCardInline,
  KanbanUpdateCardInline,
} from "@/tools/components/kanban";
import { RecallMemoryInline, SaveMemoryInline } from "@/tools/components/memory";
import { ReflectComponent } from "@/tools/components/reflect";
import { ShellComponent } from "@/tools/components/shell";
import { TaskComponent } from "@/tools/components/task";
import { TavilySearchComponent, TavilySearchInline } from "@/tools/components/tavily-search";
import {
  ClaimTaskInline,
  CompleteTeamTaskInline,
  CreateTeamTaskInline,
  DissolveTeamInline,
  SendTeamMessageInline,
} from "@/tools/components/team-inline";
import { SpawnTeamComponent, SpawnTeamInline } from "@/tools/components/team-spawn";
import { TeamStatusInline } from "@/tools/components/team-status";
import { ViewSkillInlineComponent } from "@/tools/components/view-skill";
import { WriteTodosComponent } from "@/tools/components/write-todos";

// ── 客户端工具配置类型 ────────────────────────────────────────

export interface ClientToolConfig {
  name: string;
  displayName: string;
  category?: string;
  icon: ComponentType<{ className?: string }>;
  displayMode: ToolDisplayMode;
  component?: ComponentType<ToolComponentProps>;
  inlineComponent?: ComponentType<ToolInlineComponentProps>;
  /** Search-class tool: hide outer icon chip; tool's component renders ToolHeaderSearch which owns the entire header slot */
  searchPill?: boolean;
}

// ── 注册表（顺序对齐 TOOL_CONFIG_METAS: core → system → advanced） ──

const FS_CATEGORY = "文件系统";

export const clientToolConfigs: Record<string, ClientToolConfig> = {
  // ── Core — agent 流程控制 ──
  ask_user_question: {
    name: "ask_user_question",
    displayName: "ask_user_question",
    icon: CircleHelp,
    displayMode: "hitl",
    component: AskUserQuestionComponent,
    inlineComponent: AskUserQuestionInlineComponent,
  },
  write_todos: {
    name: "write_todos",
    displayName: "write_todos",
    icon: ListTodo,
    displayMode: "inline",
    component: WriteTodosComponent,
  },
  complete: {
    name: "complete",
    displayName: "complete",
    icon: Package,
    displayMode: "inline",
    inlineComponent: CompleteInlineComponent,
  },
  confirm: {
    name: "confirm",
    displayName: "confirm",
    icon: CheckCircle,
    displayMode: "inline",
    component: ConfirmComponent,
    inlineComponent: ConfirmInlineComponent,
  },

  // ── System — filesystem ──
  ls: {
    name: "ls",
    displayName: "ls",
    category: FS_CATEGORY,
    icon: FolderOpen,
    displayMode: "panel",
    component: FsLsComponent,
  },
  read_file: {
    name: "read_file",
    displayName: "read_file",
    category: FS_CATEGORY,
    icon: FileText,
    displayMode: "panel",
    component: FsReadFileComponent,
  },
  write_file: {
    name: "write_file",
    displayName: "write_file",
    category: FS_CATEGORY,
    icon: FilePlus,
    displayMode: "panel",
    component: FsWriteFileComponent,
  },
  edit_file: {
    name: "edit_file",
    displayName: "edit_file",
    category: FS_CATEGORY,
    icon: FileEdit,
    displayMode: "panel",
    component: FsEditFileComponent,
  },
  grep: {
    name: "grep",
    displayName: "grep",
    category: FS_CATEGORY,
    icon: FileSearch,
    displayMode: "panel",
    component: FsGrep,
    searchPill: true,
  },
  glob: {
    name: "glob",
    displayName: "glob",
    category: FS_CATEGORY,
    icon: Search,
    displayMode: "panel",
    component: FsGlob,
    searchPill: true,
  },

  // ── System — execute ──
  execute: {
    name: "execute",
    displayName: "execute",
    icon: Terminal,
    displayMode: "panel",
    component: ShellComponent,
  },

  // ── System — search ──
  tavily_search: {
    name: "tavily_search",
    displayName: "tavily_search",
    icon: Search,
    displayMode: "panel",
    component: TavilySearchComponent,
    inlineComponent: TavilySearchInline,
    searchPill: true,
  },

  exa_people_search: {
    name: "exa_people_search",
    displayName: "exa_people_search",
    icon: User,
    displayMode: "panel",
    component: SearchPeopleComponent,
    inlineComponent: SearchPeopleInline,
    searchPill: true,
  },
  exa_company_search: {
    name: "exa_company_search",
    displayName: "exa_company_search",
    icon: Building2,
    displayMode: "panel",
    component: SearchCompaniesComponent,
    inlineComponent: SearchCompaniesInline,
    searchPill: true,
  },

  // ── System — tool search ──
  tool_search: {
    name: "tool_search",
    displayName: "tool_search",
    icon: SearchCheck,
    displayMode: "inline",
  },

  // ── Advanced ──
  reflect: {
    name: "reflect",
    displayName: "reflect",
    icon: Brain,
    displayMode: "inline",
    component: ReflectComponent,
  },
  task: {
    name: "task",
    displayName: "task",
    icon: ListChecks,
    displayMode: "panel",
    component: TaskComponent,
  },
  view_skill: {
    name: "view_skill",
    displayName: "view_skill",
    icon: Sparkles,
    displayMode: "inline",
    inlineComponent: ViewSkillInlineComponent,
  },
  save_memory: {
    name: "save_memory",
    displayName: "save_memory",
    icon: Archive,
    displayMode: "inline",
    inlineComponent: SaveMemoryInline,
  },
  recall_memory: {
    name: "recall_memory",
    displayName: "recall_memory",
    icon: ArchiveRestore,
    displayMode: "inline",
    inlineComponent: RecallMemoryInline,
  },

  // ── System — Browser Use ──
  browser: {
    name: "browser",
    displayName: "browser",
    icon: Globe,
    displayMode: "inline",
  },

  // ── Advanced — Agent Team ──
  spawn_team: {
    name: "spawn_team",
    displayName: "spawn_team",
    icon: Users,
    displayMode: "panel",
    component: SpawnTeamComponent,
    inlineComponent: SpawnTeamInline,
  },
  dissolve_team: {
    name: "dissolve_team",
    displayName: "dissolve_team",
    icon: Users,
    displayMode: "inline",
    inlineComponent: DissolveTeamInline,
  },
  team_status: {
    name: "team_status",
    displayName: "team_status",
    icon: Users,
    displayMode: "inline",
    inlineComponent: TeamStatusInline,
  },
  create_team_task: {
    name: "create_team_task",
    displayName: "create_team_task",
    icon: ListChecks,
    displayMode: "inline",
    inlineComponent: CreateTeamTaskInline,
  },
  send_team_message: {
    name: "send_team_message",
    displayName: "send_team_message",
    icon: MessageSquare,
    displayMode: "inline",
    inlineComponent: SendTeamMessageInline,
  },
  claim_task: {
    name: "claim_task",
    displayName: "claim_task",
    icon: ListChecks,
    displayMode: "inline",
    inlineComponent: ClaimTaskInline,
  },
  complete_team_task: {
    name: "complete_team_task",
    displayName: "complete_team_task",
    icon: CheckCircle,
    displayMode: "inline",
    inlineComponent: CompleteTeamTaskInline,
  },

  // ── Advanced — Wait-and-Resume (Case C) ──
  wait_and_resume: {
    name: "wait_and_resume",
    displayName: "wait_and_resume",
    icon: Calendar,
    displayMode: "inline",
  },

  // ── Advanced — Draft Schedule (HITL: agent proposes, user confirms in chat) ──
  draft_schedule: {
    name: "draft_schedule",
    displayName: "draft_schedule",
    icon: Calendar,
    displayMode: "hitl",
    inlineComponent: DraftScheduleInlineComponent,
  },

  // ── Advanced — Kanban (5 tool names) ──
  kanban_list_boards: {
    name: "kanban_list_boards",
    displayName: "kanban_list_boards",
    icon: LayoutGrid,
    displayMode: "inline",
    inlineComponent: KanbanListBoardsInline,
  },
  kanban_get_board: {
    name: "kanban_get_board",
    displayName: "kanban_get_board",
    icon: LayoutGrid,
    displayMode: "inline",
    inlineComponent: KanbanGetBoardInline,
  },
  kanban_create_card: {
    name: "kanban_create_card",
    displayName: "kanban_create_card",
    icon: FilePlus,
    displayMode: "inline",
    inlineComponent: KanbanCreateCardInline,
  },
  kanban_update_card: {
    name: "kanban_update_card",
    displayName: "kanban_update_card",
    icon: SquarePen,
    displayMode: "inline",
    inlineComponent: KanbanUpdateCardInline,
  },
  kanban_move_card: {
    name: "kanban_move_card",
    displayName: "kanban_move_card",
    icon: Move,
    displayMode: "inline",
    inlineComponent: KanbanMoveCardInline,
  },
};

/**
 * 按工具名获取客户端配置。
 * MCP 工具（serverName_toolName 格式）暂不支持，返回 undefined。
 */
export function getClientToolConfig(toolName: string): ClientToolConfig | undefined {
  return clientToolConfigs[toolName];
}

/**
 * 启动期一致性校验 — 防止 `TOOL_CONFIG_METAS` 里声明的工具在客户端没有渲染配置
 * （否则消息流里只会显示「Unknown tool」）。
 *
 * 从 `TOOL_KEY_TO_NAMES`（`@zapvol/common` 单一事实源）展开每个 config key 对应
 * 的全部 tool name，逐个检查 `clientToolConfigs` 是否都有对应条目。
 *
 * 任何漂移立即抛错；在 web 和 desktop 的 renderer 入口调用一次即可。
 */
export function assertClientToolConfigsConsistent(): void {
  const expectedToolNames = TOOL_CONFIG_METAS.flatMap((meta) => {
    const names = TOOL_KEY_TO_NAMES[meta.key];
    if (!names) {
      throw new Error(
        `TOOL_CONFIG_METAS key "${meta.key}" has no entry in TOOL_KEY_TO_NAMES. ` +
          `Fix: add "${meta.key}": [...toolNames] to @zapvol/common/ai/constants.ts.`,
      );
    }
    return names;
  });

  const missing = expectedToolNames.filter((name) => !(name in clientToolConfigs));
  if (missing.length === 0) return;

  throw new Error(
    `clientToolConfigs is missing entries for tool names: ${missing.join(", ")}.\n` +
      `  Fix: add a ClientToolConfig for each missing name in packages/app/src/tools/client-tool-configs.ts.`,
  );
}
