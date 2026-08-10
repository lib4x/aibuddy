"use client";

import { useState } from "react";
import { getToolName, isToolUIPart } from "ai";
import { NotebookText } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { AppMessagePart, AppToolPart, ToolComponentProps } from "@aibuddy/common";
import { TOOL_NAME_VIEW_SKILL } from "@aibuddy/common/ai/constants";

import { cn } from "@/lib/utils";
import { buildVerbWithTarget, ToolCompactRow } from "@/components/ai-elements/tool-compact-row";

/**
 * Chat-stream renderer for `view_skill` — T1 旁白行。
 *
 *   SKILL.md 读取 → `查看技能 · {skillName}`
 *   资源读取      → 追加通用 secondary "资源" / "resource"
 *
 * 安全模型:skill 正文(SKILL.md prose / 资源文件 body)永不下发(confidential IP);
 * 资源 path / filename 也属 internal IP 不下发,resource 读只显示通用 "资源"。
 *
 * 当同一个技能被连续读多次(先 SKILL.md、再资源)时,`MessageBody` 会把它们折叠进
 * `ViewSkillGroup`(见下),避免连出多行同名噪声。
 */

/** 从一个 view_skill part 抽出 skillName + 是否读的是根 SKILL.md。part → row,不依赖 useSkillList。 */
function extractSkill(part: AppToolPart): { skillName: string; isRoot: boolean } {
  const input = part.input as { skill_name?: string; path?: string } | undefined;
  const output = part.output as { skillName?: string; path?: string } | undefined;
  const skillName = output?.skillName ?? input?.skill_name ?? "skill";
  const path = output?.path ?? input?.path ?? "SKILL.md";
  return { skillName, isRoot: path === "SKILL.md" };
}

/** part 是否是 view_skill 工具调用。MessageBody 分组用。 */
export function isViewSkillPart(part: AppMessagePart): part is AppToolPart {
  return isToolUIPart(part) && getToolName(part) === TOOL_NAME_VIEW_SKILL;
}

/** view_skill part 读的技能名。MessageBody 判定"连续同名"用。 */
export function viewSkillNameOf(part: AppToolPart): string {
  return extractSkill(part).skillName;
}

export function ViewSkillComponent({ part }: ToolComponentProps) {
  const { t } = useTranslation("common");
  const { skillName, isRoot } = extractSkill(part as AppToolPart);

  const verb = t("tools.skill.viewAction", { defaultValue: "View skill" });
  const secondary = isRoot ? undefined : t("tools.skill.resource", { defaultValue: "resource" });

  return (
    <ToolCompactRow
      part={part}
      icon={<NotebookText className="size-3.5" />}
      primary={buildVerbWithTarget(verb, skillName)}
      secondary={secondary}
      borderless
    />
  );
}

/**
 * 折叠 ≥2 个连续同名 view_skill 读取(先 SKILL.md、再资源…)为一行可展开的组。
 * 折叠态与单行 view_skill 同语域(borderless 旁白),secondary 显示次数;展开后按序列出
 * 每次读取的区分点(SKILL.md / 资源),不重复技能名、不泄漏资源路径。
 */
export function ViewSkillGroup({ parts }: { parts: AppToolPart[] }) {
  const { t } = useTranslation("common");
  const [open, setOpen] = useState(false);

  const skillName = viewSkillNameOf(parts[0]);
  const verb = t("tools.skill.viewAction", { defaultValue: "View skill" });

  return (
    <div className="w-fit max-w-full">
      <div className="group/tool cursor-pointer" onClick={() => setOpen((v) => !v)}>
        <ToolCompactRow
          // Status reflects the LATEST read (a still-loading resource shows pending), not the first.
          part={parts[parts.length - 1]}
          icon={<NotebookText className="size-3.5" />}
          primary={buildVerbWithTarget(verb, skillName)}
          secondary={t("tools.skill.count", { count: parts.length, defaultValue: "{{count}} views" })}
          isExpanded={open}
          borderless
        />
      </div>
      {open && (
        <div className="border-border/50 mt-0.5 ml-[9px] flex flex-col gap-0.5 border-l pl-3">
          {parts.map((p, i) => {
            const { isRoot } = extractSkill(p);
            return (
              <span key={i} className={cn("text-muted-foreground text-xs")}>
                {isRoot ? "SKILL.md" : t("tools.skill.resource", { defaultValue: "resource" })}
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}
