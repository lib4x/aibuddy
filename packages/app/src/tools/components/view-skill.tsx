"use client";

import { NotebookText } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ToolComponentProps } from "@zapvol/common";

import { buildVerbWithTarget, ToolCompactRow } from "@/components/ai-elements/tool-compact-row";

/**
 * Chat-stream renderer for `view_skill` — T1 旁白行。
 *
 *   SKILL.md 读取 → `查看技能 · {skillName}`(slug 已足够标识,跟 memory 显示 name
 *                   slug 同构,primary 复用 buildVerbWithTarget 保证字色/分隔一致)
 *   资源读取      → 追加通用 secondary "资源" / "resource"
 *
 * 不把 SKILL.md 的整段 description 塞进行内:它是长句,挤进单行旁白会触发边缘省略号、
 * 显得拥挤,也破坏「其它工具行 secondary 都是短词(类型/数量)」的一致性。需要完整
 * 描述去技能页看(那里有空间)。这也让本组件不再依赖 useSkillList —— 纯 part → row。
 *
 * 安全模型:skill 正文(SKILL.md prose / 资源文件 body)永不下发(confidential IP);
 * 资源 path / filename 也属 internal IP 不下发,resource 读只显示通用 "资源"。
 */
export function ViewSkillComponent({ part }: ToolComponentProps) {
  const { t } = useTranslation("common");

  const input = part.input as { skill_name?: string; path?: string } | undefined;
  const output = part.output as { skillName?: string; path?: string } | undefined;
  const skillName = output?.skillName ?? input?.skill_name ?? "skill";
  const path = output?.path ?? input?.path ?? "SKILL.md";
  const isSkillRoot = path === "SKILL.md";

  const verb = t("tools.skill.viewAction", { defaultValue: "View skill" });
  const secondary = isSkillRoot ? undefined : t("tools.skill.resource", { defaultValue: "resource" });

  return (
    <ToolCompactRow
      part={part}
      icon={<NotebookText className="size-3.5" />}
      primary={buildVerbWithTarget(verb, skillName, { mono: true })}
      secondary={secondary}
      borderless
    />
  );
}
