// Cloudflare Pages Function — gates ONLY the "zapvol" tab (getting-started +
// architecture sections) behind an access code cookie. Public tabs — harness,
// skills, bua, patterns — bypass the gate.
//
// Paired with:
//   - functions/api/docs-auth.ts (sets the cookie on successful auth)
//   - src/pages/docs-gate.astro   (the access-code input form)
//
// Section → tab mapping lives in src/lib/docs-sections.ts. Keep GATED_SECTIONS
// below in sync with any section whose `tab === "zapvol"` there.

interface PagesFunctionContext {
  request: Request;
  next: () => Promise<Response>;
}

// Sections in the "zapvol" tab — internal Zapvol docs.
const GATED_SECTIONS = new Set<string>(["getting-started", "architecture"]);

export async function onRequest(context: PagesFunctionContext): Promise<Response> {
  const { request, next } = context;
  const url = new URL(request.url);

  // Extract the section slug from /docs/{lang}/{section}/...
  // Root hub (/docs/{lang}/) and malformed paths fall through ungated.
  const match = url.pathname.match(/^\/docs\/(?:en|zh-cn)\/([^\/]+)/);
  const section = match?.[1];
  if (!section || !GATED_SECTIONS.has(section)) {
    return next();
  }

  // Gated section — require the access cookie.
  const cookie = request.headers.get("cookie") ?? "";
  if (/(?:^|;\s*)docs-access=ok(?:;|$)/.test(cookie)) {
    return next();
  }

  // Send zh docs to the Chinese gate, en docs to the English gate — the gate is a
  // static page and can't pick its own language from the `next` param at runtime.
  const gatePath = url.pathname.startsWith("/docs/zh-cn/") ? "/zh-cn/docs-gate" : "/docs-gate";
  const gateUrl = new URL(gatePath, url.origin);
  gateUrl.searchParams.set("next", url.pathname + url.search);
  return Response.redirect(gateUrl.toString(), 302);
}
