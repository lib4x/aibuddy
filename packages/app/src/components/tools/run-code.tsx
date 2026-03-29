"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ChevronDown, ChevronRight, Play, RefreshCcw } from "lucide-react";

import type { RunCodeStreamChunk, ToolComponentProps, ToolStreamChunk } from "@zapvol/common";
import type { RunCodeInput, RunCodeOutput } from "@zapvol/common/tools/run-code.tool";

import { ToolBarHeader, ToolRoot, ToolScrollArea, ToolStatusBar } from "../ai-elements/tool-view";
import { Skeleton } from "../ui/skeleton";

// ─── Artifact Renderers ─────────────────────────────────────────────────────

function PngArtifact({ data }: { data: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={`data:image/png;base64,${data}`} alt="Chart output" className="h-auto max-w-full rounded-md" />
  );
}

function HtmlArtifact({ data }: { data: string }) {
  return <div className="overflow-auto rounded-md text-xs" dangerouslySetInnerHTML={{ __html: data }} />;
}

function SvgArtifact({ data }: { data: string }) {
  return <div className="overflow-auto rounded-md" dangerouslySetInnerHTML={{ __html: data }} />;
}

function JsonArtifact({ data }: { data: string }) {
  let formatted: string;
  try {
    formatted = JSON.stringify(JSON.parse(data), null, 2);
  } catch {
    formatted = data;
  }
  return <pre className="bg-muted/10 overflow-auto rounded-md p-3 font-mono text-xs">{formatted}</pre>;
}

function Artifacts({ artifacts }: { artifacts: RunCodeOutput["artifacts"] }) {
  if (!artifacts || artifacts.length === 0) return null;

  return (
    <div className="space-y-2">
      {artifacts.map((artifact, i) => {
        if (artifact.type === "image/png") return <PngArtifact key={i} data={artifact.data} />;
        if (artifact.type === "text/html") return <HtmlArtifact key={i} data={artifact.data} />;
        if (artifact.type === "image/svg+xml") return <SvgArtifact key={i} data={artifact.data} />;
        if (artifact.type === "application/json") return <JsonArtifact key={i} data={artifact.data} />;
        return (
          <pre key={i} className="bg-muted/10 overflow-auto rounded-md p-3 font-mono text-xs">
            {artifact.data}
          </pre>
        );
      })}
    </div>
  );
}

// ─── CodeLiveView: real-time stdout/stderr during execution ────────────────

function CodeLiveView({ chunks }: { chunks: ToolStreamChunk[] }) {
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [chunks.length]);

  const lines = chunks.filter(
    (c): c is RunCodeStreamChunk & { type: "stdout" | "stderr" } =>
      c.kind === "run-code" && (c.type === "stdout" || c.type === "stderr"),
  );
  if (lines.length === 0) return null;

  return (
    <pre className="text-muted-foreground max-h-48 overflow-y-auto font-mono text-xs leading-relaxed">
      {lines.map((c, i) => (
        <span key={i} className={c.type === "stderr" ? "text-destructive" : undefined}>
          {c.line}
          {"\n"}
        </span>
      ))}
      <div ref={bottomRef} />
    </pre>
  );
}

// ─── Main Component ─────────────────────────────────────────────────────────

export const RunCodeComponent = ({
  part,
  streamChunks = [],
}: ToolComponentProps<RunCodeOutput> & { streamChunks?: ToolStreamChunk[] }) => {
  const input = part.input as RunCodeInput | undefined;
  const data = part.output as RunCodeOutput | undefined;
  const title = input?.title ?? input?.language ?? "Code";
  const hasArtifacts = (data?.artifacts?.length ?? 0) > 0;
  const hasOutput = !!data?.output?.trim();
  const isRunning = part.state === "input-available";
  const isStreaming = part.state === "input-streaming";
  const isDone = part.state === "output-available" || part.state === "output-error";

  const [codeCollapsed, setCodeCollapsed] = useState(false);

  const codeLines = useMemo(() => input?.code?.split("\n") ?? [], [input?.code]);

  return (
    <ToolRoot>
      <ToolBarHeader state={part.state}>
        <Play className="text-primary size-3.5 shrink-0" />
        <span className="truncate text-xs font-medium">{title}</span>
      </ToolBarHeader>

      <ToolScrollArea>
        <div className="flex flex-col gap-3 p-3">
          {/* ── Code Section ── */}
          <div>
            {/* Code label — collapsible */}
            <button
              type="button"
              className="text-muted-foreground hover:text-foreground mb-1 flex cursor-pointer items-center gap-1 text-[11px] font-medium transition-colors select-none"
              onClick={() => setCodeCollapsed((v) => !v)}
            >
              {codeCollapsed ? <ChevronRight className="size-3" /> : <ChevronDown className="size-3" />}
              <span>Code</span>
              {codeCollapsed && (
                <span className="text-muted-foreground/50 ml-1 truncate font-mono text-[10px] font-normal">
                  {codeLines[0]}
                </span>
              )}
            </button>

            {/* Code block */}
            {!codeCollapsed && (
              <div className="bg-muted/40 overflow-hidden rounded-md border">
                {isStreaming && !input?.code ? (
                  <div className="space-y-1.5 p-3">
                    {[65, 40, 80, 55, 35].map((w, i) => (
                      <Skeleton key={i} className="h-3.5" style={{ width: `${w}%` }} />
                    ))}
                  </div>
                ) : (
                  <div className="overflow-x-auto p-3 font-mono text-xs leading-relaxed">
                    {codeLines.map((line, i) => (
                      <div key={i} className="flex">
                        <span className="text-muted-foreground/50 w-8 shrink-0 pr-3 text-right select-none">
                          {i + 1}
                        </span>
                        <span className="text-foreground min-w-0 flex-1 break-all whitespace-pre-wrap">
                          {line || " "}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* ── Output Section ── */}
          {(isRunning || isDone) && (
            <div>
              {/* Output label */}
              <div className="text-muted-foreground mb-1 flex items-center gap-1 text-[11px] font-medium select-none">
                <span>Output</span>
                {isRunning && <RefreshCcw className="text-primary ml-1 size-3 animate-spin" />}
              </div>

              {/* Output content */}
              <div className="space-y-2">
                {/* Live streaming output */}
                {isRunning && <CodeLiveView chunks={streamChunks} />}

                {/* Final stdout */}
                {isDone && hasOutput && (
                  <pre className="text-foreground/80 overflow-x-auto font-mono text-xs leading-relaxed break-words whitespace-pre-wrap">
                    {data!.output}
                  </pre>
                )}

                {/* Error indicator */}
                {isDone && data?.hasError && (
                  <div className="text-destructive flex items-center gap-1.5 text-xs">
                    <AlertTriangle className="size-3.5 shrink-0" />
                    <span>Execution failed (exit code: {data.exitCode})</span>
                  </div>
                )}

                {/* Artifacts */}
                {isDone && hasArtifacts && <Artifacts artifacts={data!.artifacts} />}

                {/* No output placeholder */}
                {isDone && !hasOutput && !hasArtifacts && !data?.hasError && (
                  <span className="text-muted-foreground/50 text-xs italic">No output</span>
                )}
              </div>
            </div>
          )}
        </div>
      </ToolScrollArea>

      <ToolStatusBar>
        <div className="flex items-center gap-3">
          {isDone && data && (
            <>
              <span className={data.hasError ? "text-destructive font-medium" : "font-medium text-emerald-600"}>
                {data.hasError ? "Error" : "OK"}
              </span>
              {hasArtifacts && (
                <span>
                  {data.artifacts.length} artifact{data.artifacts.length > 1 ? "s" : ""}
                </span>
              )}
            </>
          )}
          {isRunning && <span>Executing...</span>}
          {isStreaming && <span>Receiving code...</span>}
        </div>
        <span>Python · Jupyter</span>
      </ToolStatusBar>
    </ToolRoot>
  );
};
