"use client";

import { Lightbulb } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Streamdown } from "streamdown";

import type { ToolComponentProps } from "@aibuddy/common";
import type { ReflectInput, ReflectOutput } from "@aibuddy/common/tools/reflect.tool";

import { decodeModelText, getToolStatus } from "@/lib/utils";
import { CollapsibleToolLine } from "@/tools/components/collapsible-tool-line";

/**
 * Chat-stream renderer for `reflect` — T1「过程旁白」行,跟 native reasoning /
 * search / read_file 同一垂直节奏。
 *
 * 折叠态 = 一行 borderless 旁白「反思」(pending 时 shimmer「反思中…」);点击 →
 * 下方展开完整思考(Streamdown markdown)。语义上反思就是一段推理过程,所以视觉上
 * 归入旁白语域,而非旧版自绘的 surface-elevated 边框卡片(那套流式自动展开 / 1 秒
 * 自动收起是它独有的历史包袱,native reasoning 都不这么做)。
 *
 * 复用 `CollapsibleToolLine`(整个旁白语域工具的统一外壳)—— 折叠行的 icon / 字号 /
 * 间距 / chevron / pending shimmer 全由它经 ToolCompactRow 统一保证,本组件只提供
 * icon + 主文本 + body。
 */
export const ReflectComponent = ({ part }: ToolComponentProps<ReflectOutput>) => {
  const { t } = useTranslation("common");
  const input = part.input as ReflectInput | undefined;
  const { isPending } = getToolStatus(part);

  const thoughts = input?.thoughts;
  if (!thoughts) return null;

  const primary = isPending
    ? t("tools.reflect.reflecting", { defaultValue: "Reflecting…" })
    : t("tools.reflect.verb", { defaultValue: "Reflection" });

  return (
    <CollapsibleToolLine part={part} icon={<Lightbulb className="size-3.5" />} primary={primary}>
      <div className="text-muted-foreground px-2 pt-1 text-sm">
        <Streamdown>{decodeModelText(thoughts)}</Streamdown>
      </div>
    </CollapsibleToolLine>
  );
};
