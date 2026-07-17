"use client";

import type { ReactNode } from "react";
import { BookMarked } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { RecallMemoryInput, SaveMemoryInput, ToolComponentProps } from "@zapvol/common";

import { formatBytes, getToolStatus } from "@/lib/utils";
import { MessageResponse } from "@/components/ai-elements/message";
import { buildVerbWithTarget } from "@/components/ai-elements/tool-compact-row";
import { ToolEmptyResult, ToolErrorEmpty } from "@/components/ai-elements/tool-view";
import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";
import { Skeleton } from "@/components/ui/skeleton";
import { CollapsibleToolLine } from "@/tools/components/collapsible-tool-line";
import { OutputCell, OutputCellHeader, OutputMeta } from "@/tools/components/notebook-code";

// save is persisted as an .md file, but memory content is prose meant to be READ — so the body
// renders the markdown (unlike write_file, whose cell shows source + a diff gutter because its job
// is to verify the exact bytes written). We keep the framed OutputCell + filename header for the
// "saved document" look. recall is a search: query + the matched memories listed inline (the one
// place the user can see WHICH memories were surfaced this turn — the Memory page lists all, not the
// per-call selection). The content is the user's OWN data, not confidential IP, so showing it is fine.

interface RecalledMemory {
  filename?: string;
  description?: string;
  content?: string;
}
interface RecallMemoryOutput {
  memories?: RecalledMemory[];
  message?: string;
}
interface SaveMemoryOutput {
  saved?: boolean;
  filename?: string;
  message?: string;
}

const ICON = <BookMarked className="size-3.5" />;

/** Leaf name of a memory filename (e.g. "user_role.md"); falls back to the whole string. */
function leafOf(filename: string): string {
  return filename.split(/[/\\]/).pop() || filename;
}

// ── save_memory ──

export const MemorySaveComponent = ({ part }: ToolComponentProps<SaveMemoryOutput>) => {
  const { t } = useTranslation("common");
  const input = (part.input ?? {}) as Partial<SaveMemoryInput>;
  const { isPending } = getToolStatus(part);

  const filename = input.filename ?? "";
  const content = input.content ?? "";
  const lineCount = content ? content.split("\n").length : 0;
  const byteSize = content ? new TextEncoder().encode(content).length : 0;

  const footer =
    content && !isPending ? (
      <OutputMeta
        left={<span>{t("tools.fs.lines", { count: lineCount, defaultValue: "{{count}} lines" })}</span>}
        right={<span>{formatBytes(byteSize)}</span>}
      />
    ) : undefined;

  const verb = t("tools.memory.saveAction", { defaultValue: "Save memory" });
  const primary =
    isPending && !input.name
      ? t("tools.memory.saving", { defaultValue: "Saving…" })
      : buildVerbWithTarget(verb, input.name);
  const secondary =
    !isPending && input.type ? t(`tools.memory.type.${input.type}`, { defaultValue: input.type }) : undefined;

  return (
    <CollapsibleToolLine part={part} icon={ICON} primary={primary} secondary={secondary} scrollBody={false}>
      {part.state === "output-error" ? (
        <ToolErrorEmpty part={part} title={t("tools.memory.error", { defaultValue: "Failed" })} />
      ) : isPending && !content ? (
        <OutputCell>
          <div className="space-y-2 px-3 py-3">
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-3 w-4/5" />
            <Skeleton className="h-3 w-2/3" />
          </div>
        </OutputCell>
      ) : (
        <OutputCell
          header={
            filename ? <OutputCellHeader title={leafOf(filename)} titleAttr={filename} copyText={content} /> : undefined
          }
          footer={footer}
          followTail={isPending}
        >
          {/* Prose, not source: render the markdown body (see header comment). */}
          <div className="px-3 py-2 text-sm">
            <MessageResponse isStreaming={isPending}>{content}</MessageResponse>
          </div>
        </OutputCell>
      )}
    </CollapsibleToolLine>
  );
};

// ── recall_memory ──

/** One matched memory in the recall list: title (description → filename) + content. */
function MemoryEntry({ description, filename, content }: RecalledMemory) {
  const title = description || filename;
  return (
    <div className="px-2 py-1.5">
      {title && (
        <div className="flex items-baseline gap-2">
          <span className="text-foreground min-w-0 flex-1 truncate text-sm font-medium">{title}</span>
          {filename && description && (
            <span className="text-muted-foreground text-2xs shrink-0 truncate font-mono">{filename}</span>
          )}
        </div>
      )}
      {content && <p className="text-muted-foreground mt-1 text-xs leading-relaxed whitespace-pre-wrap">{content}</p>}
    </div>
  );
}

/** Scrollable wrapper for the populated list — caps height, no shadow of its own to clip. */
function ScrollBody({ children }: { children: ReactNode }) {
  return (
    <ScrollAreaShadow viewportClassName="max-h-64 overscroll-contain" scrollBarSize={6}>
      <div className="pr-2.5">{children}</div>
    </ScrollAreaShadow>
  );
}

export const MemoryRecallComponent = ({ part }: ToolComponentProps<RecallMemoryOutput>) => {
  const { t } = useTranslation("common");
  const input = part.input as RecallMemoryInput | undefined;
  const output = (part.state === "output-available" ? part.output : null) as RecallMemoryOutput | null;
  const isLoading = part.state === "input-streaming" || part.state === "input-available";

  const query = input?.query;
  const verb = t("tools.memory.recallAction", { defaultValue: "Recall memory" });
  const memories = output?.memories ?? [];
  const primary =
    isLoading && !query
      ? t("tools.memory.searching", { defaultValue: "Searching…" })
      : buildVerbWithTarget(verb, query);
  const secondary = !isLoading
    ? memories.length > 0
      ? t("tools.memory.foundCount", { count: memories.length, defaultValue: "{{count}} memories found" })
      : t("tools.memory.noneFound", { defaultValue: "No memories found" })
    : undefined;

  return (
    <CollapsibleToolLine part={part} icon={ICON} primary={primary} secondary={secondary} scrollBody={false}>
      {isLoading ? (
        <div className="space-y-2 px-2 py-1.5">
          <Skeleton className="h-3 w-full" />
          <Skeleton className="h-3 w-3/4" />
        </div>
      ) : output ? (
        memories.length > 0 ? (
          <ScrollBody>
            <div className="flex flex-col gap-1">
              {memories.map((m, i) => (
                <MemoryEntry key={m.filename ?? i} {...m} />
              ))}
            </div>
          </ScrollBody>
        ) : (
          <ToolEmptyResult
            title={t("tools.memory.noneFound", { defaultValue: "No memories found" })}
            description={t("tools.memory.emptyDescription", { defaultValue: "Nothing matched this query." })}
          />
        )
      ) : part.state === "output-error" ? (
        <ToolErrorEmpty part={part} title={t("tools.memory.error", { defaultValue: "Failed" })} />
      ) : null}
    </CollapsibleToolLine>
  );
};
