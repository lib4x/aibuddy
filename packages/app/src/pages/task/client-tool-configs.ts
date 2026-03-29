/**
 * 客户端工具配置注册表
 *
 * 将工具名映射到 displayMode、组件、图标等客户端渲染配置。
 * 对齐 myna 的 clientToolConfigs 架构。
 */

import type { ComponentType } from "react";
import {
  AreaChart,
  Brain,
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
} from "lucide-react";

import type { ToolComponentProps, ToolDisplayMode, ToolInlineComponentProps } from "@zapvol/common";

import AskUserQuestionComponent, { AskUserQuestionInlineComponent } from "@/components/tools/ask-user-question";
import { CompleteInlineComponent } from "@/components/tools/complete";
import { ConfirmComponent, ConfirmInlineComponent } from "@/components/tools/confirm";
import { FsEditFileComponent } from "@/components/tools/fs-edit-file";
import FsGlob from "@/components/tools/fs-glob";
import FsGrep from "@/components/tools/fs-grep";
import { FsLsComponent } from "@/components/tools/fs-ls";
import { FsReadFileComponent } from "@/components/tools/fs-read-file";
import { FsWriteFileComponent } from "@/components/tools/fs-write-file";
import { ReadSkillInlineComponent } from "@/components/tools/read-skill";
// ── 工具组件导入 ────────────────────────────────────────────

import { ReflectComponent } from "@/components/tools/reflect";
import { RunCodeComponent } from "@/components/tools/run-code";
import { ShellComponent } from "@/components/tools/shell";
import { TaskComponent } from "@/components/tools/task";
import { TavilySearchComponent, TavilySearchInline } from "@/components/tools/tavily-search";
import { WriteTodosComponent } from "@/components/tools/write-todos";

// ── 客户端工具配置类型 ────────────────────────────────────────

export interface ClientToolConfig {
  name: string;
  displayName: string;
  category?: string;
  icon: ComponentType<{ className?: string }>;
  displayMode: ToolDisplayMode;
  component?: ComponentType<ToolComponentProps<any>>;
  inlineComponent?: ComponentType<ToolInlineComponentProps>;
}

// ── 注册表（对齐 myna） ──────────────────────────────────────

const FS_CATEGORY = "文件系统";

export const clientToolConfigs: Record<string, ClientToolConfig> = {
  // ── Core 工具 ──
  reflect: {
    name: "reflect",
    displayName: "reflect",
    icon: Brain,
    displayMode: "inline",
    component: ReflectComponent,
  },
  write_todos: {
    name: "write_todos",
    displayName: "write_todos",
    icon: ListTodo,
    displayMode: "inline",
    component: WriteTodosComponent as ComponentType<ToolComponentProps<any>>,
  },
  read_skill: {
    name: "read_skill",
    displayName: "read_skill",
    icon: Sparkles,
    displayMode: "inline",
    inlineComponent: ReadSkillInlineComponent,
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
    component: ConfirmComponent as ComponentType<ToolComponentProps<any>>,
    inlineComponent: ConfirmInlineComponent,
  },
  task: {
    name: "task",
    displayName: "task",
    icon: ListChecks,
    displayMode: "panel",
    component: TaskComponent as ComponentType<ToolComponentProps<any>>,
  },

  // ── HITL 工具 ──
  ask_user_question: {
    name: "ask_user_question",
    displayName: "ask_user_question",
    icon: CircleHelp,
    displayMode: "hitl",
    component: AskUserQuestionComponent as ComponentType<ToolComponentProps<any>>,
    inlineComponent: AskUserQuestionInlineComponent,
  },

  // ── Filesystem 工具 ──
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

  // ── Shell 工具 ──
  execute: {
    name: "execute",
    displayName: "execute",
    icon: Terminal,
    displayMode: "panel",
    component: ShellComponent as ComponentType<ToolComponentProps<any>>,
  },
  run_code: {
    name: "run_code",
    displayName: "run_code",
    icon: AreaChart,
    displayMode: "panel",
    component: RunCodeComponent as ComponentType<ToolComponentProps<any>>,
  },

  // ── Third-party 工具 ──
  tavily_search: {
    name: "tavily_search",
    displayName: "tavily_search",
    icon: Search,
    displayMode: "panel",
    component: TavilySearchComponent,
    inlineComponent: TavilySearchInline,
  },
};

/**
 * 按工具名获取客户端配置。
 * MCP 工具（mcp_ 前缀）暂不支持，返回 undefined。
 */
export function getClientToolConfig(toolName: string): ClientToolConfig | undefined {
  return clientToolConfigs[toolName];
}
