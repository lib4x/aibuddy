"use client";

import { FileText } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ToolComponentProps } from "@zapvol/common";
import type { FsReadFileInput, FsReadFileOutput } from "@zapvol/common/tools/filesystem.tool";

import { formatBytes, getLanguageByPath, getToolStatus, isRenderablePath, toDisplayPath } from "@/lib/utils";
import { buildVerbWithTarget } from "@/components/ai-elements/tool-compact-row";
import { ToolErrorEmpty } from "@/components/ai-elements/tool-view";
import { CollapsibleToolLine } from "@/tools/components/collapsible-tool-line";
import {
  NotebookCode,
  OutputCell,
  OutputCellHeader,
  OutputMeta,
  OutputSkeleton,
} from "@/tools/components/notebook-code";

// read_file 折叠行 = 「Read · config.ts」(verb · leaf);详情 = OutputCell:
//   header(文件名 + copy)+ 源码(Shiki + 行号,plain 非 diff)+ footer(行范围/总数 · size)。
// read 不是 diff,所以 NotebookCode 不走 added 绿色。

export const FsReadFileComponent = ({ part }: ToolComponentProps<FsReadFileOutput>) => {
  const { t } = useTranslation("common");
  const input = part.input as FsReadFileInput | undefined;
  const data = part.output as FsReadFileOutput | undefined;
  const { isPending } = getToolStatus(part.state);

  const filePath = data?.path ?? input?.path ?? "";
  const leaf = filePath.split(/[/\\]/).pop() || filePath;
  const language = filePath ? getLanguageByPath(filePath) : "";
  const startLine = (data?.offset ?? 0) + 1;
  const renderable = data ? isRenderablePath(data.path) : false;
  const isPartial = !!data && (data.linesRead < data.totalLines || (data.offset ?? 0) > 0);

  const primary = isPending
    ? t("tools.fs.reading", { defaultValue: "Reading file…" })
    : buildVerbWithTarget(t("tools.fs.readVerb", { defaultValue: "Read" }), leaf, { mono: true, separator: "space" });

  const header = data ? (
    <OutputCellHeader
      title={leaf}
      titleAttr={toDisplayPath(filePath)}
      copyText={renderable ? data.content : undefined}
    />
  ) : undefined;

  const footer = data ? (
    <OutputMeta
      left={
        renderable ? (
          <span>
            {isPartial
              ? `Ln ${startLine}–${startLine + data.linesRead - 1} / ${data.totalLines}`
              : t("tools.fs.lines", { count: data.totalLines, defaultValue: "{{count}} lines" })}
          </span>
        ) : undefined
      }
      right={<span>{formatBytes(data.size)}</span>}
    />
  ) : undefined;

  return (
    <CollapsibleToolLine part={part} icon={<FileText className="size-3.5" />} primary={primary} scrollBody={false}>
      {isPending ? (
        <OutputCell>
          <OutputSkeleton />
        </OutputCell>
      ) : data && renderable ? (
        <OutputCell header={header} footer={footer}>
          <NotebookCode content={data.content} language={language} startLine={startLine} />
        </OutputCell>
      ) : data ? (
        <OutputCell header={header} footer={footer}>
          <div className="text-muted-foreground/70 px-3 py-3 text-xs italic">
            {t("tools.fs.binaryPreview", {
              ext: leaf.split(".").pop()?.toUpperCase() ?? "",
              defaultValue: "Binary {{ext}} file — preview unavailable. Download or open externally to view.",
            })}
          </div>
        </OutputCell>
      ) : part.state === "output-error" ? (
        <ToolErrorEmpty part={part} title={t("tools.fs.readError", { defaultValue: "Failed to read file" })} />
      ) : null}
    </CollapsibleToolLine>
  );
};
