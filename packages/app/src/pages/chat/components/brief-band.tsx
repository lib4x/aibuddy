import { useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import type { TeamMemberState, TeamTaskState } from "@/stores/team-store";

interface BriefBandProps {
  member: TeamMemberState;
  task?: TeamTaskState;
  /** Upstream member names this worker picked up from — rendered as the band's tail. */
  handoffFrom?: string | null;
}

/**
 * 任务书带 —— worker 消息的第一行：它奉命做什么。
 *
 * 频道的社交契约是「派单 → 干活 → 交付」。没有任务书带，worker 的交付就是一段
 * 无来由的独白：读者看得到结论，看不到它被要求回答的问题，也就无法判断交付是否对题。
 *
 * 形态上刻意不是卡片：一条发丝竖线 + 缩进，与 worker 的 process 区同一竖直节奏
 * （见 message-row 的 latestProcessPart）。默认只显示标题（一行），点开才是完整
 * 任务书正文——任务书是**依据**不是**内容**，常驻展开会把交付挤下屏。
 */
export function BriefBand({ member, task, handoffFrom }: BriefBandProps) {
  const { t } = useTranslation("chat");
  const [open, setOpen] = useState(false);

  const title = task?.title ?? member.taskTitle;
  if (!title) return null;

  const body = task?.prompt;
  const expandable = Boolean(body);
  const Chevron = open ? ChevronDown : ChevronRight;

  return (
    // No rail/indent: the brief shares the content-edge with the name and the delivery
    // below it, so the member turn reads down a single left column. (The rail used to echo
    // the streaming live-step's rail, but once the run finishes that rail is gone, leaving
    // the brief as a lone indented line — a jag right where the eye scans "what's this task".)
    <div className="mb-1.5">
      <button
        type="button"
        onClick={expandable ? () => setOpen((v) => !v) : undefined}
        disabled={!expandable}
        className={cn(
          // inline-flex + max-w-full (not w-full): the row is content-width, so the
          // trailing chevron hugs the text instead of floating at the far edge — the
          // tool rows' hug-content convention (see collapsible-tool-line.tsx).
          // text-sm matches the deliverable body + main-view message text; hierarchy is
          // carried by color (muted label vs foreground title), not a smaller size.
          "text-muted-foreground inline-flex max-w-full items-center gap-1.5 text-left text-sm transition-colors",
          expandable && "hover:text-foreground cursor-pointer",
        )}
      >
        {/* 「任务书」标签用 muted，标题用 foreground —— 标签是结构，标题是内容。 */}
        <span className="text-muted-foreground/70 shrink-0">{t("channel.brief.label")}</span>
        <span className="text-foreground min-w-0 truncate">{title}</span>
        {handoffFrom && (
          <span className="text-muted-foreground/60 min-w-0 shrink truncate">
            <span className="mx-1">·</span>
            {t("channel.member.handoffFrom", { names: handoffFrom })}
          </span>
        )}
        {/* 展开箭头紧随内容行尾（右侧、贴着文字），不再抢占标签前的左缘 —— 点开是次级动作，交付标题才是主体。 */}
        {expandable && <Chevron className="size-3.5 shrink-0" />}
      </button>
      {open && body && <p className="text-muted-foreground mt-1 text-sm leading-relaxed whitespace-pre-wrap">{body}</p>}
    </div>
  );
}
