// TypeScript port of protocol.py — Volcengine real-time ASR v3 (bigmodel_async)
//
// Binary frame layout (all big-endian):
//   Byte 0: (version=1 << 4) | header_size_in_4bytes=1  →  0x11
//   Byte 1: (message_type << 4) | flags
//   Byte 2: (serialization_type << 4) | compression_type
//   Byte 3: 0x00 (reserved)
//   Then: [int32 seq] [uint32 payload_size] [compressed payload]

// ── Constants ──────────────────────────────────────────────

const VERSION = 0b0001;
const HEADER_SIZE = 1; // 1 × 4-byte unit = 4 bytes

const MessageType = {
  CLIENT_FULL_REQUEST: 0b0001,
  CLIENT_AUDIO_ONLY: 0b0010,
  SERVER_FULL_RESPONSE: 0b1001,
  SERVER_ERROR_RESPONSE: 0b1111,
} as const;

const Flags = {
  POS_SEQUENCE: 0b0001,
  NEG_SEQUENCE: 0b0010,
  NEG_WITH_SEQUENCE: 0b0011,
  HAS_EVENT: 0b0100,
} as const;

const Serialization = { JSON: 0b0001 } as const;
const Compression = { GZIP: 0b0001 } as const;

// ── Gzip helpers (browser-native Streams API) ────────────────

async function gzipCompress(data: Uint8Array): Promise<Uint8Array> {
  const cs = new CompressionStream("gzip");
  const writer = cs.writable.getWriter();
  const chunks: Uint8Array[] = [];

  const readDone = (async () => {
    const reader = cs.readable.getReader();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      chunks.push(value);
    }
  })();

  await writer.write(data as unknown as ArrayBuffer);
  await writer.close();
  await readDone;

  const total = chunks.reduce((n, c) => n + c.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

async function gzipDecompress(data: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream("gzip");
  const writer = ds.writable.getWriter();
  const chunks: Uint8Array[] = [];

  const readDone = (async () => {
    const reader = ds.readable.getReader();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      chunks.push(value);
    }
  })();

  await writer.write(data as unknown as ArrayBuffer);
  await writer.close();
  await readDone;

  const total = chunks.reduce((n, c) => n + c.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

// ── Frame builders ────────────────────────────────────────────

function makeHeader(msgType: number, flags: number, compression: number): Uint8Array {
  return new Uint8Array([
    (VERSION << 4) | HEADER_SIZE,
    (msgType << 4) | flags,
    (Serialization.JSON << 4) | compression,
    0x00,
  ]);
}

function writeInt32BE(view: DataView, offset: number, value: number) {
  view.setInt32(offset, value, false);
}
function writeUint32BE(view: DataView, offset: number, value: number) {
  view.setUint32(offset, value, false);
}

async function buildFullClientRequest(seq: number, payload: object): Promise<Uint8Array> {
  const json = new TextEncoder().encode(JSON.stringify(payload));
  const compressed = await gzipCompress(json);

  const buf = new ArrayBuffer(4 + 4 + 4 + compressed.byteLength);
  const view = new DataView(buf);
  const out = new Uint8Array(buf);

  out.set(makeHeader(MessageType.CLIENT_FULL_REQUEST, Flags.POS_SEQUENCE, Compression.GZIP), 0);
  writeInt32BE(view, 4, seq);
  writeUint32BE(view, 8, compressed.byteLength);
  out.set(compressed, 12);
  return out;
}

async function buildAudioFrame(seq: number, pcm: Uint8Array, isLast: boolean): Promise<Uint8Array> {
  const compressed = await gzipCompress(pcm);
  const flags = isLast ? Flags.NEG_WITH_SEQUENCE : Flags.POS_SEQUENCE;
  const effectiveSeq = isLast ? -seq : seq;

  // Audio-only frame: no JSON serialization → serialization nibble = 0
  const header = new Uint8Array([
    (VERSION << 4) | HEADER_SIZE,
    (MessageType.CLIENT_AUDIO_ONLY << 4) | flags,
    (0 << 4) | Compression.GZIP,
    0x00,
  ]);

  const buf = new ArrayBuffer(4 + 4 + 4 + compressed.byteLength);
  const view = new DataView(buf);
  const out = new Uint8Array(buf);

  out.set(header, 0);
  writeInt32BE(view, 4, effectiveSeq);
  writeUint32BE(view, 8, compressed.byteLength);
  out.set(compressed, 12);
  return out;
}

// ── Response parser ───────────────────────────────────────────

export interface AsrUtterance {
  text: string;
  start_time: number;
  end_time: number;
  definite: boolean;
}

export interface AsrResult {
  text?: string;
  utterances?: AsrUtterance[];
}

export interface AsrResponse {
  isLastPackage: boolean;
  code: number;
  result?: AsrResult;
  event?: number;
}

async function parseResponse(msg: ArrayBuffer): Promise<AsrResponse> {
  const data = new Uint8Array(msg);
  const view = new DataView(msg);

  const headerSizeBytes = (data[0] & 0x0f) * 4;
  const msgType = data[1] >> 4;
  const flags = data[1] & 0x0f;
  const compression = data[2] & 0x0f;

  let offset = headerSizeBytes;
  let payloadSeq: number | undefined;
  let isLastPackage = false;
  let event: number | undefined;

  if (flags & 0x01) {
    payloadSeq = view.getInt32(offset, false);
    offset += 4;
  }
  if (flags & 0x02) {
    isLastPackage = true;
  }
  if (flags & 0x04) {
    event = view.getInt32(offset, false);
    offset += 4;
  }

  void payloadSeq; // used only for diagnostics

  let payloadData: Uint8Array | null = null;

  if (msgType === MessageType.SERVER_FULL_RESPONSE) {
    const size = view.getUint32(offset, false);
    offset += 4;
    payloadData = data.slice(offset, offset + size);
  } else if (msgType === MessageType.SERVER_ERROR_RESPONSE) {
    const code = view.getInt32(offset, false);
    offset += 4;
    const size = view.getUint32(offset, false);
    offset += 4;
    payloadData = data.slice(offset, offset + size);
    return { isLastPackage, code, event };
  }

  if (!payloadData || payloadData.length === 0) {
    return { isLastPackage, code: 0, event };
  }

  let jsonBytes = payloadData;
  if (compression === Compression.GZIP) {
    jsonBytes = await gzipDecompress(payloadData);
  }

  const json = JSON.parse(new TextDecoder().decode(jsonBytes)) as {
    result?: AsrResult;
    code?: number;
    message?: string;
  };

  return {
    isLastPackage,
    code: json.code ?? 0,
    result: json.result,
    event,
  };
}

// ── AudioWorklet PCM capture (inline blob — no separate file needed) ─────────

const WORKLET_CODE = `
class PcmCaptureProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    // samplesPerChunk = 200ms × sampleRate.  Default: 3200 (200ms @ 16kHz)
    this._chunkSize = options.processorOptions?.samplesPerChunk ?? 3200;
    this._buffer = [];
    this._buffered = 0;
  }
  process(inputs) {
    const ch = inputs[0]?.[0];
    if (!ch) return true;
    this._buffer.push(ch.slice());
    this._buffered += ch.length;
    if (this._buffered >= this._chunkSize) {
      const chunk = new Float32Array(this._buffered);
      let off = 0;
      for (const b of this._buffer) { chunk.set(b, off); off += b.length; }
      this._buffer = [];
      this._buffered = 0;
      // Float32 → Int16 PCM
      const int16 = new Int16Array(chunk.length);
      for (let i = 0; i < chunk.length; i++) {
        int16[i] = Math.max(-32768, Math.min(32767, chunk[i] * 32768));
      }
      this.port.postMessage(int16.buffer, [int16.buffer]);
    }
    return true;
  }
}
registerProcessor('pcm-capture', PcmCaptureProcessor);
`;

async function loadWorklet(ctx: AudioContext): Promise<void> {
  const blob = new Blob([WORKLET_CODE], { type: "application/javascript" });
  const url = URL.createObjectURL(blob);
  try {
    await ctx.audioWorklet.addModule(url);
  } finally {
    URL.revokeObjectURL(url);
  }
}

// ── VolcengineAsrClient ───────────────────────────────────────

export interface AsrClientConfig {
  /** Full WebSocket URL to the backend ASR proxy (auth token already included). */
  wsUrl: string;
  /** Called for each server message (interim + final results). */
  onResponse: (r: AsrResponse) => void;
  onError: (err: Error) => void;
  onClose: () => void;
}

export interface AsrClient {
  /** Open WS + start mic capture. Resolves when the config handshake succeeds. */
  start(): Promise<void>;
  /** Flush the last audio chunk, send the terminal frame, close. */
  stop(): void;
}

export function createAsrClient(config: AsrClientConfig): AsrClient {
  let ws: WebSocket | null = null;
  let audioCtx: AudioContext | null = null;
  let micStream: MediaStream | null = null;
  let workletNode: AudioWorkletNode | null = null;
  let seq = 1;
  let stopped = false;

  const SEGMENT_MS = 200;
  const SAMPLE_RATE = 16000;
  const samplesPerChunk = (SAMPLE_RATE * SEGMENT_MS) / 1000;

  const payload = {
    user: { uid: "web-user" },
    audio: { format: "pcm", codec: "raw", rate: SAMPLE_RATE, bits: 16, channel: 1 },
    request: {
      model_name: "bigmodel",
      enable_itn: true,
      enable_punc: true,
      enable_ddc: true,
      show_utterances: true,
      enable_nonstream: false, // streaming mode — get incremental results
    },
  };

  async function handlePcmChunk(pcm: Uint8Array, isLast: boolean) {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const frame = await buildAudioFrame(seq, pcm, isLast);
    if (!isLast) seq++;
    ws.send(frame);
  }

  async function start() {
    // 1. Connect to backend proxy — auth token is in the URL query param.
    //    The server proxies binary frames to Volcengine with the API key in headers.
    ws = new WebSocket(config.wsUrl);
    ws.binaryType = "arraybuffer";

    await new Promise<void>((resolve, reject) => {
      ws!.onopen = () => resolve();
      ws!.onerror = () => reject(new Error("WebSocket connection failed"));
      ws!.onclose = (e) => {
        if (!stopped) reject(new Error(`WebSocket closed unexpectedly: ${e.code}`));
      };
    });

    // 2. Send the full client request (config frame, seq=1).
    const configFrame = await buildFullClientRequest(seq++, payload);
    ws.send(configFrame);

    // 3. Wait for the server ack (first response).
    // IMPORTANT: also cover ws.onclose here — if the server closes during onOpen
    // (e.g. auth failure, API key not configured) the close fires before any message
    // arrives and the promise would otherwise hang forever.
    await new Promise<void>((resolve, reject) => {
      const prevOnClose = ws!.onclose;
      ws!.onclose = (e) => {
        ws!.onclose = prevOnClose;
        const msg =
          e.code === 4503
            ? "语音服务配置错误，请联系管理员检查 Volcengine 资源权限"
            : `ASR service unavailable (${e.code})`;
        reject(new Error(msg));
      };
      ws!.onmessage = async (evt) => {
        ws!.onclose = prevOnClose;
        const resp = await parseResponse(evt.data as ArrayBuffer);
        if (resp.code !== 0) {
          reject(new Error(`ASR init error: code=${resp.code}`));
          return;
        }
        resolve();
      };
    });

    // 4. Wire up the ongoing message handler.
    ws.onmessage = async (evt) => {
      const resp = await parseResponse(evt.data as ArrayBuffer);
      config.onResponse(resp);
      if (resp.isLastPackage || resp.code !== 0) {
        cleanup();
      }
    };
    ws.onclose = () => {
      if (!stopped) config.onClose();
      cleanup();
    };
    ws.onerror = () => {
      config.onError(new Error("WebSocket error"));
      cleanup();
    };

    // 5. Open mic and start AudioWorklet.
    micStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    audioCtx = new AudioContext({ sampleRate: SAMPLE_RATE });
    await loadWorklet(audioCtx);

    const source = audioCtx.createMediaStreamSource(micStream);
    workletNode = new AudioWorkletNode(audioCtx, "pcm-capture", {
      processorOptions: { samplesPerChunk },
    });

    workletNode.port.onmessage = (e: MessageEvent<ArrayBuffer>) => {
      if (stopped) return;
      const pcm = new Uint8Array(e.data);
      void handlePcmChunk(pcm, false);
    };

    source.connect(workletNode);
    workletNode.connect(audioCtx.destination);
  }

  function stop() {
    if (stopped) return;
    stopped = true;

    // Disconnect worklet so no more chunks fire after this.
    workletNode?.disconnect();

    // Send a synthetic empty final frame so the server knows to finalize.
    if (ws?.readyState === WebSocket.OPEN) {
      const empty = new Uint8Array(0);
      void buildAudioFrame(seq, empty, true).then((frame) => {
        if (ws?.readyState === WebSocket.OPEN) ws.send(frame);
      });
    }

    cleanup();
  }

  function cleanup() {
    workletNode?.disconnect();
    workletNode = null;
    if (micStream) {
      micStream.getTracks().forEach((t) => t.stop());
      micStream = null;
    }
    audioCtx?.close().catch(() => {});
    audioCtx = null;
    // Don't close the WS here — let the server send the last package first,
    // then the onmessage handler calls cleanup() again (guard: already null).
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.close();
    }
    ws = null;
  }

  return { start, stop };
}
