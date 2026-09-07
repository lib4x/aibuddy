"use client";

import { getToolName, isToolUIPart } from "ai";
import { NotebookText } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { AppMessagePart, AppToolPart, ToolComponentProps } from "@aibuddy/common";
import { TOOL_NAME_VIEW_SKILL } from "@aibuddy/common/ai/constants";

import { buildVerbWithTarget, ToolCompactRow } from "@/components/ai-elements/tool-compact-row";

/**
 * Chat-stream renderer for `view_skill` — T1 旁白行,统一渲染成 `查看技能 · {skillName}`。
 *
 * 读的是 SKILL.md 还是某个资源,对用户无价值 —— 只报技能名。
 *
 * 安全模型:skill 正文(SKILL.md prose / 资源文件 body)永不下发(confidential IP);
 * 资源 path / filename 也属 internal IP,不下发。
 *
 * 当同一个技能被连续读多次(先 SKILL.md、再资源)时,`MessageBody` 会把它们合并成
 * 一行 `ViewSkillGroup`(见下),避免连出多行同名噪声。
 */

/** part 是否是 view_skill 工具调用。MessageBody 分组用。 */
export function isViewSkillPart(part: AppMessagePart): part is AppToolPart {
  return isToolUIPart(part) && getToolName(part) === TOOL_NAME_VIEW_SKILL;
}

/** view_skill part 读的技能名。part → row,不依赖 useSkillList;MessageBody 判定"连续同名"用。 */
export function viewSkillNameOf(part: AppToolPart): string {
  const input = part.input as { skill_name?: string } | undefined;
  const output = part.output as { skillName?: string } | undefined;
  return output?.skillName ?? input?.skill_name ?? "skill";
}

export function ViewSkillComponent({ part }: ToolComponentProps) {
  const { t } = useTranslation("common");
  const skillName = viewSkillNameOf(part as AppToolPart);
  const verb = t("tools.skill.viewAction", { defaultValue: "View skill" });

  return (
    <ToolCompactRow
      part={part}
      icon={<NotebookText className="size-3.5" />}
      primary={buildVerbWithTarget(verb, skillName)}
      borderless
    />
  );
}

/**
 * 把 ≥2 个连续同名 view_skill 读取(先 SKILL.md、再资源…)合并成 ONE 旁白行,
 * 只保留 `查看技能 · {skillName}` —— 每次读取读的是 SKILL.md 还是资源对用户无价值,
 * 不再展开、不计次。状态取最后一次读取(仍在加载的资源显示 pending)。
 */
export function ViewSkillGroup({ parts }: { parts: AppToolPart[] }) {
  const { t } = useTranslation("common");
  const skillName = viewSkillNameOf(parts[0]);
  const verb = t("tools.skill.viewAction", { defaultValue: "View skill" });

  return (
    <ToolCompactRow
      // Status reflects the LATEST read (a still-loading resource shows pending), not the first.
      part={parts[parts.length - 1]}
      icon={<NotebookText className="size-3.5" />}
      primary={buildVerbWithTarget(verb, skillName)}
      borderless
    />
  );
}
