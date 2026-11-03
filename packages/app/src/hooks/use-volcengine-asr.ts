import { useCallback, useRef, useState } from "react";
import { toast } from "sonner";

import { DESKTOP_LOOPBACK_ORIGIN } from "@aibuddy/common";

import { createAsrClient, type AsrClient, type AsrResponse } from "@/lib/volcengine-asr";
import { getAuthToken } from "@/api/auth-token";

// ── State machine ─────────────────────────────────────────────
// idle → starting → listening → stopping → idle
// Any state can transition to error on failure.

export type AsrState = "idle" | "starting" | "listening" | "stopping" | "error";

export interface UseVolcengineAsrResult {
  state: AsrState;
  /** Current interim text (ghost text — not yet confirmed by the model). */
  interimText: string;
  /** Start recording. No-op if already active. */
  start: () => Promise<void>;
  /** Stop recording. No-op if idle. */
  stop: () => void;
  error: string | null;
}

interface UseVolcengineAsrOptions {
  /** Called with the confirmed (definite) utterance text to insert into the editor. */
  onFinalText: (text: string) => void;
}

/** Build the backend ASR proxy WS URL. Returns null when no auth token is available. */
function buildAsrProxyUrl(): string | null {
  const token = getAuthToken();
  if (!token) return null;

  const path = `/ws/asr?token=${encodeURIComponent(token)}`;

  // Desktop: loopback server — same derivation as use-websocket.ts
  if ((window as { electron?: unknown }).electron) {
    return `${DESKTOP_LOOPBACK_ORIGIN.replace(/^http/, "ws")}${path}`;
  }

  const apiUrl = import.meta.env.AIBUDDY_API_URL as string | undefined;
  if (apiUrl) {
    const api = new URL(apiUrl);
    const protocol = api.protocol === "https:" ? "wss:" : "ws:";
    return `${protocol}//${api.host}${path}`;
  }

  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  const isDev = window.location.port === "8000" || window.location.port === "8002";
  const host = isDev ? `${window.location.hostname}:8001` : window.location.host;
  return `${protocol}//${host}${path}`;
}

export function useVolcengineAsr({ onFinalText }: UseVolcengineAsrOptions): UseVolcengineAsrResult {
  const [state, setState] = useState<AsrState>("idle");
  const [interimText, setInterimText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const clientRef = useRef<AsrClient | null>(null);

  // Latest onFinalText via ref — the client closure must see fresh callbacks.
  const onFinalTextRef = useRef(onFinalText);
  onFinalTextRef.current = onFinalText;

  // Tracks the current interim text so stop() can commit it without capturing
  // stale state from the useCallback closure.
  const interimTextRef = useRef("");

  const handleResponse = useCallback((resp: AsrResponse) => {
    if (resp.code !== 0) {
      setError(`ASR error: ${resp.code}`);
      setState("error");
      return;
    }

    const utterances = resp.result?.utterances;
    if (!utterances?.length) {
      if (resp.isLastPackage) {
        setInterimText("");
        setState("idle");
      }
      return;
    }

    let interimCandidate = "";

    for (const u of utterances) {
      if (u.definite) {
        const trimmed = u.text.trim();
        if (trimmed) onFinalTextRef.current(trimmed);
        interimCandidate = "";
      } else {
        interimCandidate = u.text;
      }
    }

    interimTextRef.current = interimCandidate;
    setInterimText(interimCandidate);

    if (resp.isLastPackage) {
      if (interimCandidate.trim()) {
        onFinalTextRef.current(interimCandidate.trim());
      }
      interimTextRef.current = "";
      setInterimText("");
      setState("idle");
    }
  }, []);

  const start = useCallback(async () => {
    if (state !== "idle" && state !== "error") return;

    setState("starting");
    setError(null);
    setInterimText("");

    try {
      const wsUrl = buildAsrProxyUrl();
      if (!wsUrl) {
        toast.error("语音输入不可用", { description: "请先登录后再使用语音功能" });
        setState("idle");
        return;
      }

      const client = createAsrClient({
        wsUrl,
        onResponse: handleResponse,
        onError: (err) => {
          toast.error("语音连接出错", { description: err.message });
          setError(err.message);
          setState("error");
          interimTextRef.current = "";
          setInterimText("");
          clientRef.current = null;
        },
        onClose: () => {
          interimTextRef.current = "";
          setInterimText("");
          setState("idle");
          clientRef.current = null;
        },
      });

      clientRef.current = client;
      await client.start();
      setState("listening");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to start voice input";
      toast.error("语音启动失败", { description: msg });
      setError(msg);
      setState("idle");
      interimTextRef.current = "";
      setInterimText("");
      clientRef.current = null;
    }
  }, [state, handleResponse]);

  const stop = useCallback(() => {
    if (state !== "listening") return;
    // Commit any interim text that hasn't been confirmed as definite yet — without
    // this, the ghost text the user sees at the moment they stop is silently lost.
    const pending = interimTextRef.current.trim();
    if (pending) onFinalTextRef.current(pending);
    interimTextRef.current = "";
    setInterimText("");
    clientRef.current?.stop();
    clientRef.current = null;
    setState("idle");
  }, [state]);

  return { state, interimText, start, stop, error };
}
