import { BROWSER_BRIDGE_PROTOCOL_VERSION, browserBridgeMessageSchema } from "@aibuddy/common";
import type {
  BrowserBridgeError,
  BrowserBridgeEvent,
  BrowserBridgeMessage,
  BrowserBridgeRequest,
} from "@aibuddy/common";

export interface WsClientConfig {
  serverUrl: string;
  pairingToken: string;
  clientVersion: string;
  capabilities?: string[];
  reconnectBaseDelayMs?: number;
  reconnectMaxDelayMs?: number;
}

export type WsClientState =
  | { kind: "disconnected" }
  | { kind: "connecting" }
  | { kind: "handshaking" }
  | { kind: "connected"; serverVersion: string }
  | { kind: "reconnecting"; attempt: number; nextAt: number }
  | { kind: "fatal"; message: string };

export type RequestResult = { result: unknown } | { error: BrowserBridgeError };

export type RequestHandler = (request: BrowserBridgeRequest) => Promise<RequestResult>;

export type EventHandler = (event: BrowserBridgeEvent) => void;

export interface WsClient {
  start(): void;
  stop(): void;
  getState(): WsClientState;
  sendEvent(event: BrowserBridgeEvent): void;
  setRequestHandler(handler: RequestHandler): void;
  /** Subscribe to server→extension events (task_started / task_milestone / …). */
  onEvent(handler: EventHandler): () => void;
  onStateChange(listener: (state: WsClientState) => void): () => void;
}

const DEFAULT_BASE_DELAY_MS = 1_000;
const DEFAULT_MAX_DELAY_MS = 30_000;

export function createWsClient(config: WsClientConfig): WsClient {
  let socket: WebSocket | null = null;
  let state: WsClientState = { kind: "disconnected" };
  let stopped = false;
  let reconnectAttempt = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let requestHandler: RequestHandler | null = null;
  const listeners = new Set<(s: WsClientState) => void>();
  const eventHandlers = new Set<EventHandler>();

  const baseDelay = config.reconnectBaseDelayMs ?? DEFAULT_BASE_DELAY_MS;
  const maxDelay = config.reconnectMaxDelayMs ?? DEFAULT_MAX_DELAY_MS;

  function setState(next: WsClientState) {
    state = next;
    for (const l of listeners) l(next);
  }

  function clearReconnectTimer() {
    if (reconnectTimer !== null) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  }

  function connect() {
    if (stopped) return;
    clearReconnectTimer();
    setState({ kind: "connecting" });
    try {
      socket = new WebSocket(config.serverUrl);
    } catch (err) {
      console.warn("[aibuddy] WS construct failed", err);
      scheduleReconnect();
      return;
    }
    socket.onopen = handleOpen;
    socket.onmessage = handleMessage;
    socket.onerror = handleError;
    socket.onclose = handleClose;
  }

  function scheduleReconnect() {
    if (stopped) return;
    reconnectAttempt += 1;
    const delay = Math.min(baseDelay * 2 ** (reconnectAttempt - 1), maxDelay);
    const nextAt = Date.now() + delay;
    setState({ kind: "reconnecting", attempt: reconnectAttempt, nextAt });
    reconnectTimer = setTimeout(connect, delay);
  }

  function handleOpen() {
    setState({ kind: "handshaking" });
    sendRaw({
      type: "hello",
      protocolVersion: BROWSER_BRIDGE_PROTOCOL_VERSION,
      clientVersion: config.clientVersion,
      pairingToken: config.pairingToken,
      capabilities: config.capabilities ?? [],
    });
  }

  function handleMessage(ev: MessageEvent) {
    let parsed: BrowserBridgeMessage;
    try {
      const raw = typeof ev.data === "string" ? ev.data : String(ev.data);
      parsed = browserBridgeMessageSchema.parse(JSON.parse(raw));
    } catch (err) {
      console.warn("[aibuddy] WS message parse failed", err);
      return;
    }
    switch (parsed.type) {
      case "ack":
        // Defense-in-depth: server normally rejects incompatible clients via `reject`,
        // but verify here too so a buggy/old server can't trick us into talking the
        // wrong protocol. Strict equality for now since v1 has no back-compat story;
        // relax to >= when a forward-compat protocol revision lands.
        if (parsed.protocolVersion !== BROWSER_BRIDGE_PROTOCOL_VERSION) {
          setState({
            kind: "fatal",
            message: `Protocol mismatch: server reports v${parsed.protocolVersion}, extension requires v${BROWSER_BRIDGE_PROTOCOL_VERSION}`,
          });
          stopped = true;
          socket?.close(1000, "protocol mismatch");
          return;
        }
        reconnectAttempt = 0;
        setState({ kind: "connected", serverVersion: parsed.serverVersion });
        return;
      case "reject":
        setState({
          kind: "fatal",
          message: `Server rejected handshake (${parsed.error.code}): ${parsed.error.message}. Required min protocol version: ${parsed.requiredMinProtocolVersion}`,
        });
        stopped = true;
        socket?.close(1000, "rejected");
        return;
      case "request":
        void dispatchRequest(parsed);
        return;
      case "event":
        for (const h of eventHandlers) {
          try {
            h(parsed.event);
          } catch (err) {
            console.warn("[aibuddy] WS event handler threw", err);
          }
        }
        return;
      default:
        return;
    }
  }

  async function dispatchRequest(request: BrowserBridgeRequest): Promise<void> {
    if (!requestHandler) {
      sendRaw({
        type: "response",
        id: request.id,
        error: { code: "internal_error", message: "no request handler registered" },
      });
      return;
    }
    try {
      const result = await requestHandler(request);
      sendRaw({ type: "response", id: request.id, ...result });
    } catch (err) {
      sendRaw({
        type: "response",
        id: request.id,
        error: { code: "internal_error", message: err instanceof Error ? err.message : String(err) },
      });
    }
  }

  function handleError(ev: Event) {
    console.warn("[aibuddy] WS error", ev);
  }

  function handleClose() {
    socket = null;
    if (stopped || state.kind === "fatal") {
      setState({ kind: "disconnected" });
      return;
    }
    scheduleReconnect();
  }

  function sendRaw(msg: BrowserBridgeMessage) {
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      console.warn("[aibuddy] WS send dropped (socket not open)", msg.type);
      return;
    }
    socket.send(JSON.stringify(msg));
  }

  return {
    start() {
      if (socket) return;
      stopped = false;
      reconnectAttempt = 0;
      connect();
    },
    stop() {
      stopped = true;
      clearReconnectTimer();
      socket?.close(1000, "client stop");
      socket = null;
      setState({ kind: "disconnected" });
    },
    getState() {
      return state;
    },
    sendEvent(event) {
      sendRaw({ type: "event", event });
    },
    setRequestHandler(handler) {
      requestHandler = handler;
    },
    onEvent(handler) {
      eventHandlers.add(handler);
      return () => {
        eventHandlers.delete(handler);
      };
    },
    onStateChange(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
