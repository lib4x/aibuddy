import { useRef, useState } from "react";
import { useCompletion } from "@ai-sdk/react";
import { Check, ChevronDown, FileText, Sparkles, Square, X } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { AITextAction } from "@aibuddy/common";

import { cn } from "@/lib/utils";
import { MessageResponse } from "@/components/ai-elements/message";
import { Island } from "@/components/layout/island";
import { Button } from "@/components/ui/button";
import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";
import { Textarea } from "@/components/ui/textarea";
import { getAuthToken } from "@/api/auth-token";
import { useAIAssistantStore } from "@/stores/ai-assistant-store";

const DEFAULT_API = "/api/ai/text/stream";

// ---------------------------------------------------------------------------
// Inner panel — keyed by target.api so useCompletion reinitializes
// ---------------------------------------------------------------------------

function AIAssistantPanelInner({ api }: { api: string }) {
  const { t } = useTranslation("common");
  const { target, close, setResult } = useAIAssistantStore();

  const [guidance, setGuidance] = useState("");
  const [contextExpanded, setContextExpanded] = useState(false);
  const activeActionRef = useRef<AITextAction | null>(null);

  // useCompletion 的 headers 是被 `{ ...headers }` 静态展开的(@ai-sdk/react@3.0.136
  // 的 useCompletion 没走 resolve(),传函数会被展成空对象),所以这里必须给静态对象。
  // 面板用 key={api} 重挂载,token 在面板生命周期内取一次就够。
  const token = getAuthToken();
  const authHeaders = token ? { Authorization: `Bearer ${token}` } : undefined;

  const { completion, isLoading, complete, stop, error, setCompletion } = useCompletion({
    api,
    credentials: "include",
    streamProtocol: "text",
    headers: authHeaders,
  });

  if (!target) return null;

  const hasResult = !isLoading && completion.length > 0;

  function handleAction(action: AITextAction) {
    activeActionRef.current = action;
    setCompletion("");
    void complete("", {
      body: {
        action,
        content: target!.content || undefined,
        userGuidance: guidance.trim() || undefined,
        targetLanguage: action === "translate" ? "zh" : undefined,
        ...target!.extraBody,
      },
    });
  }

  function handleApply() {
    if (completion && activeActionRef.current) {
      setResult({
        targetId: target!.id,
        action: activeActionRef.current,
        content: completion,
      });
      resetPanel();
    }
  }

  function handleClose() {
    if (isLoading) stop();
    resetPanel();
    close();
  }

  function resetPanel() {
    setCompletion("");
    setGuidance("");
    activeActionRef.current = null;
  }

  return (
    <Island className="flex w-96 shrink-0 flex-col">
      {/* ── Header + context ── */}
      <div className="shrink-0 px-3">
        {/* Title row */}
        <div className="flex h-10 items-center gap-1.5">
          <Sparkles className="text-muted-foreground size-3.5" />
          <span className="text-foreground text-xs font-medium">{target.title || t("aiAssistant.title")}</span>
          {target.contextSummary && (
            <span className="text-muted-foreground text-2xs truncate">· {target.contextSummary}</span>
          )}
          <div className="flex-1" />
          <Button variant="ghost" size="icon-sm" onClick={handleClose}>
            <X className="size-3.5" />
          </Button>
        </div>
        {/* Content preview (collapsible) */}
        {target.content && (
          <div className="pb-2">
            <button
              type="button"
              onClick={() => setContextExpanded((v) => !v)}
              className={cn(
                "bg-muted/40 text-2xs w-full rounded-md px-2 py-1.5 text-left transition-colors",
                "text-muted-foreground hover:text-foreground",
                !contextExpanded && "flex items-center gap-1.5",
              )}
            >
              {contextExpanded ? (
                <pre className="max-h-32 overflow-y-auto leading-relaxed whitespace-pre-wrap">{target.content}</pre>
              ) : (
                <>
                  <FileText className="size-3 shrink-0" />
                  <span className="min-w-0 flex-1 truncate">{target.content}</span>
                  <ChevronDown className="size-3 shrink-0" />
                </>
              )}
            </button>
          </div>
        )}
      </div>

      {/* ── Result area (streaming, scrollable) ── */}
      <ScrollAreaShadow className="min-h-0 flex-1 px-3" scrollBarSize={0}>
        {error && (
          <div className="rounded-md border border-red-200 bg-red-50 p-2 dark:border-red-900 dark:bg-red-950">
            <p className="text-destructive text-xs">{error.message}</p>
          </div>
        )}
        {(isLoading || completion) && (
          <MessageResponse className="text-sm" isStreaming={isLoading}>
            {completion}
          </MessageResponse>
        )}
      </ScrollAreaShadow>

      {/* ── Bottom ── */}
      <div className="shrink-0 space-y-2 px-3 py-2">
        {/* Apply / Discard */}
        {hasResult && (
          <div className="flex gap-1.5">
            <Button size="sm" className="h-7 flex-1 text-xs" onClick={handleApply}>
              <Check className="size-3" />
              {t("aiAssistant.apply")}
            </Button>
            <Button size="sm" variant="outline" className="h-7 flex-1 text-xs" onClick={() => setCompletion("")}>
              <X className="size-3" />
              {t("aiAssistant.discard")}
            </Button>
          </div>
        )}

        {/* Input + actions — single bordered container */}
        <div className="border-input overflow-hidden rounded-lg border">
          <Textarea
            value={guidance}
            onChange={(e) => setGuidance(e.target.value)}
            placeholder={t("aiAssistant.guidancePlaceholder")}
            className="min-h-12 resize-none rounded-none border-0 text-xs leading-relaxed shadow-none focus-visible:ring-0"
            rows={2}
            disabled={isLoading}
          />
          <div className="flex items-center justify-end gap-1.5 px-2 pb-2">
            {isLoading ? (
              <Button size="xs" variant="outline" className="text-2xs h-7" onClick={stop}>
                <Square className="size-2.5" />
                {t("aiAssistant.stop")}
              </Button>
            ) : (
              target.actions.map((action) => (
                <Button
                  key={action}
                  size="xs"
                  variant="outline"
                  className="text-2xs h-7"
                  onClick={() => handleAction(action)}
                  disabled={action !== "generate" && !target.content.trim()}
                >
                  {t(`aiAssistant.actions.${action}`)}
                </Button>
              ))
            )}
          </div>
        </div>
      </div>
    </Island>
  );
}

// ---------------------------------------------------------------------------
// Outer wrapper — keys inner panel by API so useCompletion reinitializes
// ---------------------------------------------------------------------------

export function AIAssistantPanel() {
  const { isOpen, target } = useAIAssistantStore();

  if (!isOpen || !target) return null;

  // Prod (web): prefix the API origin so the stream hits the API domain, not the Pages
  // origin. Empty in dev → relative + Vite proxy. target.api values are relative paths.
  const apiBase = import.meta.env.AIBUDDY_API_URL ?? "";
  const api = `${apiBase}${target.api || DEFAULT_API}`;

  return <AIAssistantPanelInner key={api} api={api} />;
}
