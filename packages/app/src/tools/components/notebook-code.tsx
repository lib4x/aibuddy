"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Check, Copy } from "lucide-react";
import type { BundledLanguage, ThemedToken } from "shiki";

import { cn } from "@/lib/utils";
import { highlightCode, TokenSpan } from "@/components/ai-elements/code-block";
import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";
import { Skeleton } from "@/components/ui/skeleton";

// 共享的「展开 cell」原语 —— read_file / write_file 点开后展示文件内容时共用同一套
// 单元外壳(OutputCell)+ 头栏(OutputCellHeader)+ 代码体(NotebookCode)。
// 参考(非照搬)Codex write/edit 详情:header(文件名 + copy)+ 行号 Shiki 内容 + footer
// (度量 / diff 计数)上下框住内容;write 用左侧绿竖条 + 绿行号作 added 提示(不染整块背景)。

const SKELETON_WIDTHS = [72, 45, 85, 60, 38, 90, 55, 68];

// ── Code body ──
// 行号 gutter + Shiki 高亮。行号从 startLine 起(read 的 offset 支持)。Shiki 异步:
// 首帧退回纯文本,callback 回来再上色。language="" 不高亮(流式写入避免逐 chunk 重 tokenize)。
// added=true:write 仅把行号染成 success 绿作 added 轻提示(不染背景、不加左竖条);
// diff 计数交给 footer 的 `+N -0`,内容观感跟 read 一致。
export function NotebookCode({
  content,
  language,
  startLine = 1,
  added = false,
}: {
  content: string;
  language: string;
  startLine?: number;
  added?: boolean;
}) {
  const lines = useMemo(() => content.split("\n"), [content]);
  // gutter 宽度按最大行号的位数自适应(主流编辑器做法):小文件窄、大/offset 文件加宽。
  // 至少 2 位,避免单数字 gutter 太窄。width 含左右 px-3(1.5rem),内容区 = digits ch。
  const gutterDigits = Math.max(2, String(startLine + Math.max(0, lines.length - 1)).length);
  const [tokens, setTokens] = useState<ThemedToken[][] | null>(() =>
    language ? (highlightCode(content, language as BundledLanguage)?.tokens ?? null) : null,
  );

  useEffect(() => {
    if (!language) {
      setTokens(null);
      return;
    }
    setTokens(highlightCode(content, language as BundledLanguage)?.tokens ?? null);
    highlightCode(content, language as BundledLanguage, (result) => setTokens(result.tokens));
  }, [content, language]);

  return (
    <div className="py-1.5 font-mono text-xs leading-5">
      {lines.map((rawLine, i) => {
        const lineTokens = tokens?.[i];
        return (
          <div key={i} className="flex">
            <span
              className={cn(
                "shrink-0 px-3 text-right tabular-nums select-none",
                added ? "text-success/80" : "text-muted-foreground/50",
              )}
              style={{ width: `calc(${gutterDigits}ch + 1.5rem)` }}
            >
              {startLine + i}
            </span>
            <span className="min-w-0 flex-1 pr-4 break-all whitespace-pre-wrap">
              {lineTokens && lineTokens.length > 0
                ? lineTokens.map((token, ti) => <TokenSpan key={ti} token={token} />)
                : rawLine || " "}
            </span>
          </div>
        );
      })}
    </div>
  );
}

// ── Cell shell ──
// 跟 T2 ToolActivityCard / draft-schedule 同一套 elevation 语言:`surface-elevated`
// 按 data-card-skin 二选一(shadow ring+drop / bordered 1px),透明 body 让 chat bg 透上来,
// 卡片的「形」由外壳阴影/边框勾出,而不是手搓一道 hairline。头栏靠 bg-sidebar 色块自分隔、
// 底栏靠软 border-t——不再三道 hairline 叠盒子。内容区自管 max-h-64 截断滚动(对齐
// CollapsibleToolLine 默认上限,所有消费者展开高度统一)。
export function OutputCell({
  header,
  children,
  footer,
  followTail = false,
}: {
  header?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  // 流式写入 / diff 时传工具的 isPending —— 让内容体贴底跟随最新追加的行(见 ScrollAreaShadow)。
  followTail?: boolean;
}) {
  return (
    <div className="surface-elevated overflow-hidden rounded-lg">
      {header}
      <ScrollAreaShadow
        viewportClassName="max-h-64 overscroll-contain"
        scrollBarSize={6}
        shadowFromClass="from-background"
        followTail={followTail}
      >
        {children}
      </ScrollAreaShadow>
      {footer}
    </div>
  );
}

// ── Cell header ──
// 头栏:左 = 文件名(只显 leaf,完整路径走 titleAttr hover),右 = copy。bg-sidebar
// 中性色块自成分隔(跟 T2 ToolActivityCard 头栏同色同做法),不再叠 border-b。
// 度量(行数 / size / diff)放 footer。
export function OutputCellHeader({
  title,
  titleAttr,
  copyText,
}: {
  title: ReactNode;
  titleAttr?: string;
  copyText?: string;
}) {
  return (
    <div className="bg-sidebar flex items-center justify-between gap-3 px-3 py-2">
      <span className="text-foreground/90 min-w-0 flex-1 truncate text-sm" title={titleAttr}>
        {title}
      </span>
      {copyText != null && copyText !== "" && <CopyButton text={copyText} />}
    </div>
  );
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const Icon = copied ? Check : Copy;
  return (
    <button
      type="button"
      aria-label="Copy"
      onClick={(e) => {
        e.stopPropagation();
        void navigator.clipboard?.writeText(text).then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1500);
        });
      }}
      className="text-muted-foreground/40 hover:text-foreground shrink-0 transition-colors"
    >
      <Icon className="size-3.5" />
    </button>
  );
}

// ── Meta footer ──
// 底栏:透明 + 一道软 border-t(border/40,比外壳 elevation 更弱),读作「附在卡片下的
// 元信息」而非第二条色带(对齐 ToolActivityCard footer 做法)。承载度量
// (read: 行范围/总数 · size;write: `+N -0` diff · size)。
export function OutputMeta({ left, right }: { left?: ReactNode; right?: ReactNode }) {
  return (
    <div className="text-muted-foreground/70 text-2xs border-border/40 flex items-center justify-between gap-3 border-t px-3 py-1.5">
      <div className="flex items-center gap-3">{left}</div>
      {right && <div className="flex items-center gap-3">{right}</div>}
    </div>
  );
}

// ── Loading skeleton ──
// 行号骨架,放进 OutputCell 里(短内容不触发滚动)。
export function OutputSkeleton() {
  return (
    <div className="space-y-1 px-1 py-1.5">
      {SKELETON_WIDTHS.map((w, i) => (
        <div key={i} className="flex items-center">
          <span
            className="text-muted-foreground/20 shrink-0 px-3 text-right font-mono text-xs tabular-nums"
            style={{ width: `calc(2ch + 1.5rem)` }}
          >
            {i + 1}
          </span>
          <Skeleton className="h-4" style={{ width: `${w}%` }} />
        </div>
      ))}
    </div>
  );
}
