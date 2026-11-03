/**
 * Quick diagnostic: test the Volcengine ASR WebSocket endpoint.
 *
 * Usage:
 *   node apps/server/scripts/test-volcengine-asr.mjs
 */

import { readFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { createGunzip, createGzip } from "zlib";
import WebSocket from "ws";

const __dirname = dirname(fileURLToPath(import.meta.url));

// ── Load .env ──────────────────────────────────────────────────────────────────
const envPath = join(__dirname, "../.env");
try {
  const lines = readFileSync(envPath, "utf8").split("\n");
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq < 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed
      .slice(eq + 1)
      .trim()
      .replace(/^["']|["']$/g, "");
    if (!(key in process.env)) process.env[key] = val;
  }
} catch {
  console.warn("⚠  Could not read .env — relying on process.env only");
}

const API_KEY = process.env.VOLCENGINE_ASR_API_KEY ?? "";
const RESOURCE_ID = process.env.VOLCENGINE_ASR_RESOURCE_ID ?? "volc.bigasr.sauc.duration";
const ASR_BASE = "wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async";

if (!API_KEY) {
  console.error("✗ VOLCENGINE_ASR_API_KEY is not set");
  process.exit(1);
}

console.log(`API key  : ${API_KEY.slice(0, 8)}…`);
console.log(`Resource : ${RESOURCE_ID}`);
console.log(`Endpoint : ${ASR_BASE}`);
console.log("─".repeat(60));

// ── Gzip helpers ───────────────────────────────────────────────────────────────
function compress(buf) {
  return new Promise((resolve, reject) => {
    const gz = createGzip();
    const chunks = [];
    gz.on("data", (c) => chunks.push(c));
    gz.on("end", () => resolve(Buffer.concat(chunks)));
    gz.on("error", reject);
    gz.end(buf);
  });
}

function decompress(buf) {
  return new Promise((resolve, reject) => {
    const gz = createGunzip();
    const chunks = [];
    gz.on("data", (c) => chunks.push(c));
    gz.on("end", () => resolve(Buffer.concat(chunks)));
    gz.on("error", reject);
    gz.end(buf);
  });
}

// ── Frame builder ──────────────────────────────────────────────────────────────
async function buildConfigFrame(seq, payload) {
  const json = Buffer.from(JSON.stringify(payload));
  const compressed = await compress(json);

  const frame = Buffer.alloc(4 + 4 + 4 + compressed.length);
  frame[0] = (1 << 4) | 1; // version=1, header_size=1
  frame[1] = (1 << 4) | 1; // msg_type=FULL_REQUEST(1), flags=POS_SEQ(1)
  frame[2] = (1 << 4) | 1; // serialization=JSON(1), compression=GZIP(1)
  frame[3] = 0x00;
  frame.writeInt32BE(seq, 4);
  frame.writeUInt32BE(compressed.length, 8);
  compressed.copy(frame, 12);
  return frame;
}

// ── Response parser ────────────────────────────────────────────────────────────
async function parseFrame(data) {
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
  const headerBytes = (buf[0] & 0x0f) * 4;
  const msgType = buf[1] >> 4;
  const flags = buf[1] & 0x0f;
  const compression = buf[2] & 0x0f;

  let offset = headerBytes;
  const isLast = Boolean(flags & 0x02);
  if (flags & 0x01) offset += 4; // skip seq

  let json = null;
  if (msgType === 0b1001 || msgType === 0b1111) {
    const size = buf.readUInt32BE(offset);
    offset += 4;
    let payload = buf.slice(offset, offset + size);
    if (compression === 1) payload = await decompress(payload);
    try {
      json = JSON.parse(payload.toString());
    } catch {
      json = payload.toString();
    }
  }

  return { msgType, isLast, json };
}

// ── Main ───────────────────────────────────────────────────────────────────────
// Try both auth styles; Volcengine docs show headers but some endpoints want query params.
const requestId = crypto.randomUUID();
const urlWithParams = new URL(ASR_BASE);
urlWithParams.searchParams.set("X-Api-Key", API_KEY);
urlWithParams.searchParams.set("X-Api-Resource-Id", RESOURCE_ID);
urlWithParams.searchParams.set("X-Api-Request-Id", requestId);

console.log("Trying: credentials in HTTP headers…");
let ws = new WebSocket(ASR_BASE, {
  headers: {
    "X-Api-Key": API_KEY,
    "X-Api-Resource-Id": RESOURCE_ID,
    "X-Api-Request-Id": requestId,
  },
});

// Capture raw HTTP error status if available
ws.on("unexpected-response", (req, res) => {
  let body = "";
  res.on("data", (c) => (body += c));
  res.on("end", () => {
    console.log(`  HTTP ${res.statusCode}: ${body.slice(0, 200)}`);
  });
});

const TIMEOUT_MS = 10000;
let timer;

const result = await new Promise((resolve) => {
  timer = setTimeout(() => resolve({ ok: false, reason: "Timed out (8s) waiting for server response" }), TIMEOUT_MS);

  ws.on("open", async () => {
    console.log("✓ WebSocket connected");
    try {
      const payload = {
        user: { uid: "test-probe" },
        audio: { format: "pcm", codec: "raw", rate: 16000, bits: 16, channel: 1 },
        request: {
          model_name: "bigmodel",
          enable_itn: true,
          enable_punc: true,
          show_utterances: true,
          enable_nonstream: false,
        },
      };
      const frame = await buildConfigFrame(1, payload);
      ws.send(frame);
      console.log(`→ Config frame sent (${frame.length} bytes)`);
    } catch (err) {
      resolve({ ok: false, reason: `Failed to build/send config frame: ${err.message}` });
    }
  });

  ws.on("message", async (data) => {
    try {
      const frame = await parseFrame(data);
      console.log("← Response:", JSON.stringify(frame.json, null, 2));
      const code = frame.json?.code ?? frame.json?.Code ?? 0;
      if (code === 0) {
        resolve({ ok: true });
      } else {
        const msg = frame.json?.message ?? frame.json?.Message ?? "";
        resolve({ ok: false, reason: `Server returned code ${code}: ${msg}` });
      }
    } catch (err) {
      resolve({ ok: false, reason: `Failed to parse response: ${err.message}` });
    }
  });

  ws.on("error", async (err) => {
    if (err.message.includes("403")) {
      // Retry with credentials in query params instead
      console.log("  Headers approach got 403 — retrying with query params…");
      try {
        ws.terminate();
      } catch {}
      ws = new WebSocket(urlWithParams.toString());
      ws.on("unexpected-response", (req, res) => {
        let body = "";
        res.on("data", (c) => (body += c));
        res.on("end", () => console.log(`  HTTP ${res.statusCode}: ${body.slice(0, 200)}`));
      });
      ws.on("open", async () => {
        console.log("✓ WebSocket connected (query params)");
        try {
          const frame = await buildConfigFrame(1, {
            user: { uid: "test-probe" },
            audio: { format: "pcm", codec: "raw", rate: 16000, bits: 16, channel: 1 },
            request: { model_name: "bigmodel", enable_itn: true, enable_punc: true, show_utterances: true },
          });
          ws.send(frame);
        } catch (e) {
          resolve({ ok: false, reason: e.message });
        }
      });
      ws.on("message", async (data) => {
        const frame = await parseFrame(data).catch(() => ({ json: null }));
        console.log("← Response:", JSON.stringify(frame.json, null, 2));
        const code = frame.json?.code ?? 0;
        if (code === 0) resolve({ ok: true, method: "query params" });
        else resolve({ ok: false, reason: `code=${code} ${frame.json?.message ?? ""}` });
      });
      ws.on("error", (e2) => resolve({ ok: false, reason: `Both methods failed. Last error: ${e2.message}` }));
      ws.on("close", (c, r) => resolve({ ok: false, reason: `Closed ${c} ${r?.toString() ?? ""}` }));
    } else {
      resolve({ ok: false, reason: `WebSocket error: ${err.message}` });
    }
  });

  ws.on("close", (code, reason) => {
    resolve({ ok: false, reason: `WebSocket closed: ${code} ${reason?.toString() ?? ""}` });
  });
});

clearTimeout(timer);
try {
  ws.terminate();
} catch {}

console.log("─".repeat(60));
if (result.ok) {
  console.log(`✓ Volcengine ASR reachable — config handshake accepted${result.method ? ` (${result.method})` : ""}`);
} else {
  console.error(`✗ ${result.reason}`);
  process.exit(1);
}
