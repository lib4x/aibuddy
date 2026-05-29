"use client";

import { useMemo } from "react";
import Ansi from "ansi-to-react";
import { Clock, File, Image, Link, Package, RefreshCcw } from "lucide-react";

import type { ShellStreamChunk, ToolComponentProps, ToolStreamChunk } from "@zapvol/common";
import type { ShellInput, ShellOutput } from "@zapvol/common/tools/shell.tool";

import {
  ToolBarHeader,
  ToolHeaderCommand,
  ToolRoot,
  ToolScrollArea,
  ToolStatusBar,
} from "@/components/ai-elements/tool-view";
import { Skeleton } from "@/components/ui/skeleton";

// ── Artifact renderers (unchanged) ──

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
          // eslint-disable-next-line @next/next/no-img-element
          <img src={artifact.url} alt={artifact.title || "Artifact"} className="h-auto max-w-full rounded border" />
        )}
        {artifact.base64 && (
          // eslint-disable-next-line @next/next/no-img-element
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
        className="bg-muted/20 hover:bg-muted/40 flex items-center gap-2 rounded-md border p-2 text-xs text-blue-500 underline decoration-blue-500/30 transition-colors"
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

// ── Terminal output renderer ──

function TerminalOutput({ output, isStreaming }: { output: string; isStreaming?: boolean }) {
  // bg 跟容器一致（inline-expanded 时由 bg-sidebar 提供，panel 时由 Workspace 提供），
  // 不再叠 bg-muted/30 形成双层；padding 用 px-4 py-2 跟项目 chrome 节奏对齐。
  return (
    <div className="px-4 py-2 font-mono text-sm leading-relaxed">
      <pre className="text-foreground break-words whitespace-pre-wrap">
        <Ansi>{output}</Ansi>
        {isStreaming && <span className="bg-foreground ml-0.5 inline-block h-4 w-2 animate-pulse" />}
      </pre>
    </div>
  );
}

// ── Live streaming view ──

function ShellLiveView({ chunks }: { chunks: ToolStreamChunk[] }) {
  const liveOutput = useMemo(() => {
    const lines = chunks.filter(
      (c): c is ShellStreamChunk & { type: "stdout" | "stderr" } =>
        c.kind === "shell" && (c.type === "stdout" || c.type === "stderr"),
    );
    return lines.map((c) => c.line).join("\n");
  }, [chunks]);

  return <TerminalOutput output={liveOutput} isStreaming />;
}

// ── Main Component ──

export const ShellComponent = ({
  part,
  streamChunks = [],
}: ToolComponentProps<ShellOutput> & { streamChunks?: ToolStreamChunk[] }) => {
  const input = part.input as ShellInput;
  const data = part.output as ShellOutput | undefined;

  if (!input) {
    return (
      <div className="space-y-3 p-4">
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-3 w-24" />
      </div>
    );
  }

  const isExecuting = part.state === "input-available";
  const isDone = part.state === "output-available" || part.state === "output-error";
  // body 只渲染纯结果（命令已经在 T1 row / panel header 里展示了）。
  // result trim 尾部空行避免底部余白；空结果留给上层 footer 的"无输出"+ exit code。
  const trimmedResult = data?.result?.replace(/\n+$/, "") ?? "";

  return (
    <ToolRoot>
      <ToolBarHeader state={part.state}>
        <ToolHeaderCommand command={input.command} />
      </ToolBarHeader>

      <ToolScrollArea>
        {/* input-streaming（LLM 在拼参数）阶段不画 body —— row 上的 shimmer 已足够；
            execute 真正开始（input-available）后才出现实时 stdout/stderr。 */}
        {isExecuting && <ShellLiveView chunks={streamChunks} />}
        {isDone && (
          <>
            {trimmedResult && <TerminalOutput output={trimmedResult} />}
            {!!data?.artifacts && (
              <div className="shrink-0 space-y-2 border-t p-3">
                <h3 className="text-muted-foreground flex items-center gap-1.5 text-xs font-medium tracking-wider uppercase">
                  <Package className="h-3.5 w-3.5" />
                  Artifacts
                </h3>
                <ArtifactsList data={data.artifacts} />
              </div>
            )}
          </>
        )}
      </ToolScrollArea>

      <ToolStatusBar>
        {isDone && data ? (
          <>
            <div className="flex items-center gap-4">
              {data.executionTime !== undefined && (
                <span className="flex items-center gap-1.5">
                  <Clock className="h-3.5 w-3.5" />
                  {data.executionTime}ms
                </span>
              )}
            </div>
            <span>Exit {data.exitCode}</span>
          </>
        ) : isExecuting ? (
          <>
            <span className="flex items-center gap-1.5">
              <RefreshCcw className="text-muted-foreground h-3 w-3 animate-spin" />
              Executing...
            </span>
            <span>Shell</span>
          </>
        ) : (
          <>
            <span />
            <span>Shell</span>
          </>
        )}
      </ToolStatusBar>
    </ToolRoot>
  );
};
