// Cloudflare Pages Function — verifies the docs access code and sets the gate cookie.
// Paired with functions/docs/_middleware.ts (reads the cookie).

interface PagesFunctionContext {
  request: Request;
}

// Static access code — shared out of band, never shown on the gate page.
// Compared case-insensitively after trimming so trailing spaces / caps don't reject.
const ACCESS_CODE = "jonathan";

// Cookie lifetime once authenticated. The code no longer rotates, so this is just
// "how long before you re-enter it" — 30 days.
const COOKIE_MAX_AGE = 60 * 60 * 24 * 30;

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

  if (code.trim().toLowerCase() !== ACCESS_CODE) {
    const url = new URL(request.url);
    // Bounce back to the gate matching the target doc's language.
    const gatePath = next.startsWith("/docs/zh-cn/") ? "/zh-cn/docs-gate" : "/docs-gate";
    const gateUrl = new URL(gatePath, url.origin);
    gateUrl.searchParams.set("next", next);
    gateUrl.searchParams.set("error", "1");
    return Response.redirect(gateUrl.toString(), 302);
  }

  return new Response(null, {
    status: 302,
    headers: {
      "Set-Cookie": `docs-access=ok; Path=/; Max-Age=${COOKIE_MAX_AGE}; HttpOnly; Secure; SameSite=Lax`,
      Location: next,
    },
  });
}
