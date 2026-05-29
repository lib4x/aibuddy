"use client";

import { useMemo } from "react";
import { FileText } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ToolComponentProps } from "@zapvol/common";

import { ToolCompactRow } from "@/components/ai-elements/tool-compact-row";
import { useSkillList } from "@/hooks/queries/use-skill";

/**
 * Chat-stream renderer for `view_skill` — both SKILL.md activation and
 * resource reads render as T1 (unified visual). Secondary 内容策略：
 *
 *   SKILL.md 读取 → primary = skillName, secondary = 真实 description 文本
 *                   （useSkillList 元数据，zh 优先 descriptionZh）
 *   资源读取      → primary = skillName, secondary = SKILL.md files: manifest
 *                   中 path 对应的 curated title（未来）；manifest 未实现时
 *                   回落到通用 "资源" / "resource"
 *
 * 安全模型：
 *   - skill 正文（SKILL.md prose / 资源文件 body）永远不下发——confidential IP
 *   - description 是 metadata（已在 skill listing 中公开），下发 chat 流 OK
 *   - 资源 path / filename 属于 internal IP，**不**下发；仅下发 manifest 中
 *     skill 作者主动声明的 curated title。manifest 缺失时显示通用 "资源"
 *     而非 path——保持 zero-leak
 *
 * component-driven 是必要的：description 由 useSkillList() 查表得到，
 * 不在 tool output 中携带（避免 LLM 输出冗余 + 减小 token），mapper 函数
 * 拿不到 hook。
 */
export function ViewSkillComponent({ part }: ToolComponentProps) {
  const { t, i18n } = useTranslation("common");
  const { data } = useSkillList();

  const input = part.input as { skill_name?: string; path?: string } | undefined;
  const output = part.output as { skillName?: string; path?: string } | undefined;
  const skillName = output?.skillName ?? input?.skill_name ?? "skill";
  const path = output?.path ?? input?.path ?? "SKILL.md";
  const isSkillRoot = path === "SKILL.md";

  const skill = useMemo(() => {
    if (!data) return null;
    return [...data.system, ...data.user].find((s) => s.name === skillName) ?? null;
  }, [data, skillName]);

  const isZh = (i18n.language ?? "en").startsWith("zh");

  const secondary: string | undefined = isSkillRoot
    ? // SKILL.md：真实描述（zh 优先 descriptionZh，缺则回 en description；
      // skill 不在缓存时 undefined，T1 只显示 skillName）
      skill
      ? isZh && skill.descriptionZh
        ? skill.descriptionZh
        : skill.description
      : undefined
    : // 资源读：未来从 SKILL.md files: manifest 查 path 的 curated title；
      // 当前 manifest 未实现 → 通用 fallback "资源" / "resource"。
      // 不显示 path/filename——保持 zero-leak（filename 是 internal IP）。
      t("tools.skill.resource", { defaultValue: "resource" });

  const verb = t("tools.skill.viewAction", { defaultValue: "View skill" });
  const primary = (
    <>
      <span>{verb}</span>
      <span className="text-muted-foreground/50"> · </span>
      <span className="text-muted-foreground/85 font-mono">{skillName}</span>
    </>
  );

  return (
    <ToolCompactRow part={part} icon={<FileText className="size-3.5" />} primary={primary} secondary={secondary} />
  );
}
