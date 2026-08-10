"use client";

import { useState, type ReactNode } from "react";
import {
  BookMarked,
  Briefcase,
  ExternalLink,
  MessageSquareQuote,
  StickyNote,
  TextSearch,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import type { RecallMemoryInput, SaveMemoryInput, ToolComponentProps } from "@aibuddy/common";

import { formatBytes, getToolStatus } from "@/lib/utils";
import { MessageResponse } from "@/components/ai-elements/message";
import { buildVerbWithTarget } from "@/components/ai-elements/tool-compact-row";
import { ToolErrorEmpty } from "@/components/ai-elements/tool-view";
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

// save = "bookmark a note"; recall = "search my knowledge" — the icon speaks the action, not just
// the shared memory identity (the row's verb text carries identity). TextSearch (search over text
// content) over FileSearch: recall matches the prose of notes, not files — the .md storage is an
// implementation detail. Pairs with grep's text-search register, distinct from glob's file-search.
const SAVE_ICON = <BookMarked className="size-3.5" />;
const RECALL_ICON = <TextSearch className="size-3.5" />;

/** Leaf name of a memory filename (e.g. "user_role.md"); falls back to the whole string. */
function leafOf(filename: string): string {
  return filename.split(/[/\\]/).pop() || filename;
}

// ── memory category → icon ──
// A recalled memory is a *kind of note* (user / feedback / project / reference); each gets a
// distinct glyph so the list is scannable. The glyph is tinted with the system theme color
// (`text-primary`), NOT a per-category hue — categories are told apart by icon *shape* + the
// translated `type` chip, so the surface stays monochrome and follows whatever theme (incl.
// the mono variant) is active. Category is derived from the filename prefix (the memory naming
// scheme); notes without a known prefix fall back to a neutral note glyph.
type MemoryCategory = "user" | "feedback" | "project" | "reference" | "default";

const CATEGORY_ICON: Record<MemoryCategory, LucideIcon> = {
  user: UserRound,
  feedback: MessageSquareQuote,
  project: Briefcase,
  reference: ExternalLink,
  default: StickyNote,
};

/** Derive category from the memory filename prefix (`user_…`, `feedback_…`, …); `default` if none. */
function categoryOf(filename: string | undefined): MemoryCategory {
  const match = filename ? /^(user|feedback|project|reference)[_-]/.exec(leafOf(filename)) : null;
  return (match?.[1] as MemoryCategory | undefined) ?? "default";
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
    <CollapsibleToolLine part={part} icon={SAVE_ICON} primary={primary} secondary={secondary} scrollBody={false}>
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

/**
 * One matched memory, rendered as a single scannable line: theme-tinted category glyph + title
 * (the memory's one-line description) + category suffix. The default is ONE line — recall's job is
 * "which memories fired", and the title already summarizes each. Click expands the full content +
 * filename for the rare case the operator wants the whole fact without leaving the chat (the Memory
 * page holds everything). This is deliberately lighter than search results (tavily/exa), whose body
 * is new external prose that must be read; a recalled fact is already known, so a title suffices.
 * The glyph uses the system theme color (`text-primary`); categories differ by icon shape + suffix.
 */
function MemoryEntry({ description, filename, content }: RecalledMemory) {
  const { t } = useTranslation("common");
  const [expanded, setExpanded] = useState(false);

  const category = categoryOf(filename);
  const Icon = CATEGORY_ICON[category];
  const title = description || filename;
  const kindLabel = category === "default" ? null : t(`tools.memory.type.${category}`, { defaultValue: category });

  return (
    <button
      type="button"
      onClick={() => setExpanded((v) => !v)}
      className="hover:bg-muted/50 flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left transition-colors"
    >
      {/* Bare icon (no chip), sized + toned to the collapsed ToolCompactRow's icon grammar
          (size-3.5 + muted — same as grep's per-file glyph). A recalled memory is a detail line
          UNDER the recall header, so its glyph must not out-weigh the parent row's icon; a larger,
          accent-colored glyph inverted that hierarchy. Category is told apart by icon *shape* + the
          uppercase suffix, not by size or color, so the surface stays monochrome under any theme.
          Boxed to h-5 (= text-sm's line height) + items-center so the glyph centers on the TITLE
          line, not the whole (expandable) column — items-start keeps the box pinned to the first
          line when the entry expands. */}
      <span className="flex h-5 shrink-0 items-center">
        <Icon className="text-muted-foreground size-3.5" />
      </span>
      <span className="min-w-0 flex-1">
        {title && (
          <span className="flex items-baseline">
            <span className="text-foreground/85 min-w-0 flex-1 truncate text-sm">{title}</span>
            {kindLabel && (
              <span className="text-muted-foreground/60 text-2xs shrink-0 tracking-wide uppercase">
                <span className="text-muted-foreground/40 mx-1.5">·</span>
                {kindLabel}
              </span>
            )}
          </span>
        )}
        {/* Content + filename only on expand — the collapsed row stays a single scannable line. */}
        {expanded && content && (
          <span className="text-muted-foreground mt-1 block text-xs leading-relaxed whitespace-pre-wrap">
            {content}
          </span>
        )}
        {expanded && filename && <span className="text-muted-foreground/70 mt-1.5 block text-xs">{filename}</span>}
      </span>
    </button>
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
    <CollapsibleToolLine part={part} icon={RECALL_ICON} primary={primary} secondary={secondary} scrollBody={false}>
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
        ) : null // 未命中 → 折叠行「未命中」自述,不展开
      ) : part.state === "output-error" ? (
        <ToolErrorEmpty part={part} title={t("tools.memory.error", { defaultValue: "Failed" })} />
      ) : null}
    </CollapsibleToolLine>
  );
};
