"use client";

import { FilePen } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ToolComponentProps } from "@aibuddy/common";
import type { FsWriteFileInput, FsWriteFileOutput } from "@aibuddy/common/tools/filesystem.tool";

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

// write_file 折叠行 = 「Created · config.ts」/「Overwrote · config.ts」(结果动词 · leaf)。
// 详情 = OutputCell(参考 Codex write diff):header(文件名 + `+N -0` diff stat + copy)+
// 「写入即新增」的绿色 added 源码(NotebookCode added)。源码统一高亮(.md 也显示源码)。

export const FsWriteFileComponent = ({ part }: ToolComponentProps<FsWriteFileOutput>) => {
  const { t } = useTranslation("common");
  const input = (part.input ?? {}) as Partial<FsWriteFileInput>;
  const data = part.output as FsWriteFileOutput | undefined;
  const { isPending, isDone } = getToolStatus(part);

  const filePath = input.path ?? "";
  const leaf = filePath.split(/[/\\]/).pop() || filePath;
  const language = filePath ? getLanguageByPath(filePath) : "";
  const content = input.content ?? "";
  const renderable = filePath ? isRenderablePath(filePath) : false;
  // 流式写入期间不高亮(每个 chunk 重 tokenize 太贵),写完再上色。
  const codeLanguage = isDone ? language : "";
  const lineCount = content ? content.split("\n").length : 0;

  const primary = isPending
    ? t("tools.fs.writing", { defaultValue: "Writing file…" })
    : buildVerbWithTarget(
        data?.created
          ? t("tools.fs.createdVerb", { defaultValue: "Created" })
          : t("tools.fs.overwroteVerb", { defaultValue: "Overwrote" }),
        leaf,
        { separator: "space" },
      );

  const header = (
    <OutputCellHeader title={leaf} titleAttr={toDisplayPath(filePath)} copyText={renderable ? content : undefined} />
  );

  // footer:diff 计数(写入即新增 → `+N`;created 额外 `-0`)+ 写入字节数。
  const footer = (
    <OutputMeta
      left={
        <span className="font-medium">
          <span className="text-success">+{lineCount}</span>
          {data?.created && <span className="text-muted-foreground/50"> -0</span>}
        </span>
      }
      right={data?.bytesWritten != null ? <span>{formatBytes(data.bytesWritten)}</span> : undefined}
    />
  );

  return (
    <CollapsibleToolLine part={part} icon={<FilePen className="size-3.5" />} primary={primary} scrollBody={false}>
      {part.state === "output-error" ? (
        <ToolErrorEmpty part={part} title={t("tools.fs.writeError", { defaultValue: "Failed to write file" })} />
      ) : isPending && !input.content ? (
        <OutputCell>
          <OutputSkeleton />
        </OutputCell>
      ) : filePath && !renderable ? (
        <OutputCell header={header} footer={footer}>
          <div className="text-muted-foreground/70 px-3 py-3 text-xs italic">
            {t("tools.fs.binaryPreview", {
              ext: leaf.split(".").pop()?.toUpperCase() ?? "",
              defaultValue: "Binary {{ext}} file — preview unavailable. Download or open externally to view.",
            })}
          </div>
        </OutputCell>
      ) : (
        <OutputCell header={header} footer={footer} followTail={isPending}>
          <NotebookCode content={content} language={codeLanguage} added />
        </OutputCell>
      )}
    </CollapsibleToolLine>
  );
};
