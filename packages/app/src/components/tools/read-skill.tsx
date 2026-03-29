"use client";

import { BookOpen, BookOpenCheck } from "lucide-react";
import { motion } from "motion/react";

import type { ToolInlineComponentProps } from "@zapvol/common";

/**
 * ReadSkill 内联展示组件
 *
 * 简洁展示：book icon + 读取 xx 技能
 * - 读取中：BookOpenText + 轻微翻书动效
 * - 已读取：BookOpenCheck + 静态
 */
export function ReadSkillInlineComponent({ part }: ToolInlineComponentProps) {
  const input = part.input as { skill_name?: string; path?: string } | undefined;
  const skillName = input?.skill_name ?? "技能";
  const filePath = input?.path;
  const label = filePath && filePath !== "SKILL.md" ? `${skillName}/${filePath}` : skillName;

  const isLoading = part.state === "input-streaming" || part.state === "input-available";
  const isDone = part.state === "output-available";
  const isError = part.state === "output-error" || part.state === "output-denied";

  const text = (() => {
    if (isLoading) return `读取 ${label}...`;
    if (isDone) return `已读取 ${label}`;
    if (isError) return `读取失败 ${label}`;
    return `读取 ${label}`;
  })();

  const IconComponent = isDone ? BookOpenCheck : BookOpen;

  return (
    <span className="text-foreground inline-flex items-center gap-1.5 text-sm">
      {isLoading ? (
        <motion.span
          animate={{ rotateY: [0, 12, 0] }}
          transition={{ repeat: Number.POSITIVE_INFINITY, duration: 1.5, ease: "easeInOut" }}
          style={{ transformStyle: "preserve-3d", perspective: 100 }}
        >
          <IconComponent className="size-3.5 shrink-0" />
        </motion.span>
      ) : (
        <IconComponent className="size-3.5 shrink-0" />
      )}
      {text}
    </span>
  );
}
