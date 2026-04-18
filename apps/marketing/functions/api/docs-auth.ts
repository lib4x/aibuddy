// Cloudflare Pages Function — verifies the docs access code and sets the gate cookie.
// Paired with functions/docs/_middleware.ts (reads the cookie).

interface PagesFunctionContext {
  request: Request;
}

// Access code = "zapvol" + MMDD in Beijing time. Rotates at 00:00 UTC+8 each day.
// We do NOT show this format on the gate page — the code has to be shared out of band.
const CODE_PREFIX = "zapvol";

function beijingParts(date: Date): Record<string, string> {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Shanghai",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const out: Record<string, string> = {};
  for (const p of parts) if (p.type !== "literal") out[p.type] = p.value;
  return out;
}

function expectedCodeFor(date: Date): string {
  const p = beijingParts(date);
  return `${CODE_PREFIX}${p.month ?? "00"}${p.day ?? "00"}`;
}

// Seconds until 24:00 Beijing time today — keeps the cookie's lifetime
// aligned with the access code's validity window.
function cookieMaxAgeSeconds(date: Date): number {
  const p = beijingParts(date);
  const h = Number(p.hour ?? "24");
  const m = Number(p.minute ?? "0");
  const s = Number(p.second ?? "0");
  return 24 * 3600 - (h * 3600 + m * 60 + s);
}

function sanitizeNext(raw: string | null): string {
  // Same-origin paths only — must start with /docs/ to prevent open-redirect.
  if (raw && raw.startsWith("/docs/") && !raw.startsWith("//")) return raw;
  return "/docs/en/getting-started/introduction";
}

export async function onRequestPost(context: PagesFunctionContext): Promise<Response> {
  const { request } = context;
  const form = await request.formData();
  const code = String(form.get("code") ?? "");
  const next = sanitizeNext(form.get("next") ? String(form.get("next")) : null);

  const now = new Date();
  if (code !== expectedCodeFor(now)) {
    const url = new URL(request.url);
    const gateUrl = new URL("/docs-gate", url.origin);
    gateUrl.searchParams.set("next", next);
    gateUrl.searchParams.set("error", "1");
    return Response.redirect(gateUrl.toString(), 302);
  }

  return new Response(null, {
    status: 302,
    headers: {
      "Set-Cookie": `docs-access=ok; Path=/; Max-Age=${cookieMaxAgeSeconds(now)}; HttpOnly; Secure; SameSite=Lax`,
      Location: next,
    },
  });
}
