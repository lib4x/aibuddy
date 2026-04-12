/**
 * 客户端工具配置注册表
 *
 * 将工具名映射到 displayMode、组件、图标等客户端渲染配置。
 */

import type { ComponentType } from "react";
import {
  Brain,
  Building2,
  CheckCircle,
  CircleHelp,
  FileEdit,
  FilePlus,
  FileSearch,
  FileText,
  FolderOpen,
  ListChecks,
  ListTodo,
  Package,
  Search,
  Sparkles,
  Terminal,
  User,
} from "lucide-react";

import type { ToolComponentProps, ToolDisplayMode, ToolInlineComponentProps } from "@zapvol/common";

import AskUserQuestionComponent, { AskUserQuestionInlineComponent } from "@/tools/components/ask-user-question";
import { CompleteInlineComponent } from "@/tools/components/complete";
import { ConfirmComponent, ConfirmInlineComponent } from "@/tools/components/confirm";
import { SearchCompaniesComponent, SearchCompaniesInline } from "@/tools/components/exa-company-search";
import { SearchPeopleComponent, SearchPeopleInline } from "@/tools/components/exa-people-search";
import { FsEditFileComponent } from "@/tools/components/fs-edit-file";
import FsGlob from "@/tools/components/fs-glob";
import FsGrep from "@/tools/components/fs-grep";
import { FsLsComponent } from "@/tools/components/fs-ls";
import { FsReadFileComponent } from "@/tools/components/fs-read-file";
import { FsWriteFileComponent } from "@/tools/components/fs-write-file";
import { LoadSkillInlineComponent } from "@/tools/components/load-skill";
import { ReflectComponent } from "@/tools/components/reflect";
import { ShellComponent } from "@/tools/components/shell";
import { TaskComponent } from "@/tools/components/task";
import { TavilySearchComponent, TavilySearchInline } from "@/tools/components/tavily-search";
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
  },
  glob: {
    name: "glob",
    displayName: "glob",
    category: FS_CATEGORY,
    icon: Search,
    displayMode: "panel",
    component: FsGlob,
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
  },

  exa_people_search: {
    name: "exa_people_search",
    displayName: "exa_people_search",
    icon: User,
    displayMode: "panel",
    component: SearchPeopleComponent,
    inlineComponent: SearchPeopleInline,
  },
  exa_company_search: {
    name: "exa_company_search",
    displayName: "exa_company_search",
    icon: Building2,
    displayMode: "panel",
    component: SearchCompaniesComponent,
    inlineComponent: SearchCompaniesInline,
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
  load_skill: {
    name: "load_skill",
    displayName: "load_skill",
    icon: Sparkles,
    displayMode: "inline",
    inlineComponent: LoadSkillInlineComponent,
  },
};

/**
 * 按工具名获取客户端配置。
 * MCP 工具（mcp_ 前缀）暂不支持，返回 undefined。
 */
export function getClientToolConfig(toolName: string): ClientToolConfig | undefined {
  return clientToolConfigs[toolName];
}
