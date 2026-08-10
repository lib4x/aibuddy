"use client";

import { useState } from "react";
import Ansi from "ansi-to-react";
import { Check, Copy, File, Image, Link, Package, SquareTerminal, X } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ShellStreamChunk, ToolComponentProps, ToolStreamChunk } from "@aibuddy/common";
import type { ShellInput, ShellOutput } from "@aibuddy/common/tools/shell.tool";

import { getToolStatus, truncate } from "@/lib/utils";
import { buildVerbWithTarget } from "@/components/ai-elements/tool-compact-row";
import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";
import { useToolStreamChunks } from "@/stores/tool-store";
import { CollapsibleToolLine } from "@/tools/components/collapsible-tool-line";

// execute 走 reasoning 展示语域(component-driven, tier T1)。
//   折叠行 = 概况「已执行 1 条命令」(流式中「创建脚本中…」/ 执行中「执行脚本中…」shimmer)
//            —— 命令本体下沉详情(跟 read/write 一致的"概况上行、身份下沉")。
//   详情   = 「真实终端」面板(跟 read/write 的 OutputCell 同套 chrome:surface-elevated
//            外壳 + bg-sidebar 头栏 + 透明 body + 软 footer):
//            `Shell` 标签 + `$ command` 提示行 + ANSI 输出 + 右下角状态(✓ 成功 / ✗ Exit)。
// 折叠行跟其它工具保持一致;详情结构也跟 OutputCell 对齐,只是 body 承载终端输出。

// ── Artifact renderers (rendered below the terminal panel, on the normal surface) ──

function ArtifactRenderer({ artifact }: { artifact: any }) {
  if (!artifact) return null;

  if (
    artifact.type === "image" ||
    (typeof artifact.url === "string" && artifact.url.match(/\.(png|jpg|jpeg|gif|webp)$/i))
  ) {
    return (
      <div className="bg-background flex flex-col gap-2 rounded-md border p-2">
        <div className="text-muted-foreground flex items-center gap-2 text-xs font-medium">
          <Image className="h-3.5 w-3.5" />
          {artifact.title || "Image Artifact"}
        </div>
        {artifact.url && (
          <img src={artifact.url} alt={artifact.title || "Artifact"} className="h-auto max-w-full rounded border" />
        )}
        {artifact.base64 && (
          <img
            src={`data:image/png;base64,${artifact.base64}`}
            alt={artifact.title || "Artifact"}
            className="h-auto max-w-full rounded border"
          />
        )}
      </div>
    );
  }

  if (artifact.type === "file" || typeof artifact === "string") {
    const path = typeof artifact === "string" ? artifact : artifact.path || artifact.url;
    return (
      <div className="bg-muted/20 flex items-center gap-2 rounded-md border p-2 font-mono text-xs">
        <File className="h-3.5 w-3.5 shrink-0 text-blue-500" />
        <span className="truncate">{path}</span>
      </div>
    );
  }

  if (artifact.type === "link" || (artifact.url && !artifact.url.startsWith("data:"))) {
    return (
      <a
        href={artifact.url}
        target="_blank"
        rel="noopener noreferrer"
        className="bg-muted/20 hover:bg-muted/40 flex items-center gap-2 rounded-md border p-2 text-xs text-blue-500 transition-colors"
      >
        <Link className="h-3.5 w-3.5 shrink-0" />
        <span className="truncate">{artifact.title || artifact.url}</span>
      </a>
    );
  }

  return (
    <div className="bg-muted/10 overflow-auto rounded-md border p-2 font-mono text-xs">
      <pre>{JSON.stringify(artifact, null, 2)}</pre>
    </div>
  );
}

function ArtifactsList({ data }: { data: any }) {
  const list = Array.isArray(data) ? data : [data];
  if (list.length === 0) return null;
  return (
    <div className="grid grid-cols-1 gap-2">
      {list.map((item, idx) => (
        <ArtifactRenderer key={idx} artifact={item} />
      ))}
    </div>
  );
}

// ── Terminal output ──
// 走主题 token(透明 body + foreground 文字),随主题自适应、跟全局色相协调。普通输出走
// 继承色,ANSI 着色段是固定终端配色,两个主题都可读。output 与 `$ command` 间留一行。

function TerminalOutput({ output, isStreaming }: { output: string; isStreaming?: boolean }) {
  return (
    <pre className="text-foreground/85 mt-2 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap">
      <Ansi>{output}</Ansi>
      {isStreaming && <span className="bg-foreground/70 ml-0.5 inline-block h-3.5 w-1.5 animate-pulse" />}
    </pre>
  );
}

function ShellLiveView({ chunks }: { chunks: ToolStreamChunk[] }) {
  const lines = chunks.filter(
    (c): c is ShellStreamChunk & { type: "stdout" | "stderr" } =>
      c.kind === "shell" && (c.type === "stdout" || c.type === "stderr"),
  );
  return <TerminalOutput output={lines.map((c) => c.line).join("\n")} isStreaming />;
}

function TermCopyButton({ text }: { text: string }) {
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
      className="text-muted-foreground/60 hover:text-foreground shrink-0 opacity-0 transition-opacity group-hover/term:opacity-100"
    >
      <Icon className="size-3.5" />
    </button>
  );
}

// ── Terminal panel ("real shell", theme-adaptive) ──
// header(Shell 标签 + copy)+ scroll(`$ command` + 输出)+ footer(状态)。

function ShellPanel({
  command,
  status,
  copyText,
  children,
}: {
  command: string;
  status?: React.ReactNode;
  copyText?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="group/term surface-elevated overflow-hidden rounded-lg">
      <div className="bg-sidebar flex items-center justify-between px-3 py-2">
        {/* "Shell" 是技术名,中英文都保留英文 */}
        <span className="text-muted-foreground text-xs font-medium">Shell</span>
        {copyText ? <TermCopyButton text={copyText} /> : null}
      </div>
      <ScrollAreaShadow
        viewportClassName="max-h-64 overscroll-contain"
        scrollBarSize={6}
        shadowFromClass="from-background"
      >
        <div className="px-3 py-2 font-mono text-xs">
          {command && (
            <div className="text-foreground break-all whitespace-pre-wrap">
              <span className="text-muted-foreground/60 select-none">$ </span>
              {command}
            </div>
          )}
          {children}
        </div>
      </ScrollAreaShadow>
      {status ? <div className="border-border/40 flex justify-end border-t px-3 py-1.5">{status}</div> : null}
    </div>
  );
}

// ── Main Component ──

export const ShellComponent = ({ part }: ToolComponentProps<ShellOutput>) => {
  const { t } = useTranslation("common");
  // The live stdout/stderr chunks the backend forwards via TOOL_STREAM, buffered by
  // toolCallId in the tool-store (same seam the task subagent view uses). Read here
  // directly rather than via a prop — message-part renders component-driven tools with
  // a fixed prop set, so a `streamChunks` prop was never wired and the live terminal
  // stayed empty during execution.
  const streamChunks = useToolStreamChunks(part.toolCallId);
  const input = part.input as ShellInput | undefined;
  const data = part.output as ShellOutput | undefined;
  const { isError } = getToolStatus(part);

  // A preliminary tool-output is a chunkMs heartbeat (empty snapshot from the shell's async generator),
  // NOT completion — keep the tool rendered as running so the live terminal view stays until the real
  // final output arrives. See the ai-sdk/stream-timeouts doc.
  const isPreliminary = part.state === "output-available" && part.preliminary === true;
  const isExecuting = part.state === "input-available" || isPreliminary;
  const isDone = (part.state === "output-available" && !isPreliminary) || part.state === "output-error";

  const command = input?.command ?? "";
  // 折叠行里的命令只用于「识别」,上限 64 字符(绝大多数真实命令 < 64,只压病态长命令);
  // 完整命令在详情终端面板。CSS truncate 仍在,作窄屏兜底。
  const commandPreview = truncate(command, 64);
  const trimmedResult = data?.result?.replace(/\n+$/, "") ?? "";
  const exitOk = data?.exitCode === 0;
  const elapsed = data?.executionTime != null ? `${(data.executionTime / 1000).toFixed(1)}s` : undefined;

  // 折叠行(参考 shell.png / shell-streaming.png):命令显示在行里(跟 read/write 显文件名对齐)。
  //   input-streaming → 创建脚本中…(命令还在拼,shimmer)
  //   input-available → 正在运行 {command}(string primary,整句 shimmer,匹配 streaming 图)
  //   done            → 已运行 · {command} · 1.2s(verb · 命令 · 时长;失败显 Exit N)
  const primary =
    part.state === "input-streaming"
      ? t("tools.exec.creatingScript", { defaultValue: "Creating script…" })
      : part.state === "input-available" || isPreliminary
        ? t("tools.exec.runningCmd", { command: commandPreview, defaultValue: "Running {{command}}" })
        : buildVerbWithTarget(t("tools.exec.ran", { defaultValue: "Ran" }), commandPreview, {
            separator: "space",
          });
  const secondary =
    isDone && data?.exitCode != null
      ? exitOk
        ? elapsed
        : t("tools.exec.exit", { code: data.exitCode, defaultValue: "Exit {{code}}" })
      : undefined;
  // 命令失败(非零退出码,非工具报错)→ 把 warning 落在「Exit N」secondary 文字上,
  // icon 保持中性身份色(SquareTerminal 是「哪个工具」标识,不兼作状态通道);
  // 真正的工具报错才由 ToolCompactRow 换成 XCircle + destructive。
  const secondaryColor = !isError && data && !exitOk ? "text-warning" : undefined;

  // 终端右下角状态:仅在有退出码时显(工具级报错无退出码,靠 icon 表达)。
  const status =
    isDone && data?.exitCode != null ? (
      exitOk ? (
        <span className="text-success flex items-center gap-1 text-xs">
          <Check className="size-3.5" />
          {t("tools.exec.succeeded", { defaultValue: "Success" })}
        </span>
      ) : (
        <span className="text-warning flex items-center gap-1 text-xs">
          <X className="size-3.5" />
          {t("tools.exec.exit", { code: data.exitCode, defaultValue: "Exit {{code}}" })}
        </span>
      )
    ) : undefined;

  return (
    <CollapsibleToolLine
      part={part}
      icon={<SquareTerminal className="size-3.5" />}
      primary={primary}
      secondary={secondary}
      secondaryColor={secondaryColor}
      scrollBody={false}
    >
      {isExecuting ? (
        <ShellPanel command={command}>
          <ShellLiveView chunks={streamChunks} />
        </ShellPanel>
      ) : isDone ? (
        <>
          <ShellPanel command={command} status={status} copyText={trimmedResult || undefined}>
            {trimmedResult ? (
              <TerminalOutput output={trimmedResult} />
            ) : !data?.artifacts ? (
              <div className="text-muted-foreground/60 mt-2 text-xs">
                {t("tools.exec.noOutput", { defaultValue: "No output" })}
              </div>
            ) : null}
          </ShellPanel>
          {!!data?.artifacts && (
            <div className="mt-1.5 space-y-2">
              <div className="text-muted-foreground/70 text-2xs flex items-center gap-1.5 font-medium tracking-wider uppercase">
                <Package className="h-3.5 w-3.5" />
                {t("tools.exec.artifacts", { defaultValue: "Artifacts" })}
              </div>
              <ArtifactsList data={data.artifacts} />
            </div>
          )}
        </>
      ) : null}
    </CollapsibleToolLine>
  );
};
