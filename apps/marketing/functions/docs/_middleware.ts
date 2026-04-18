// Cloudflare Pages Function — gates all /docs/* requests behind an access code cookie.
// Paired with functions/api/docs-auth.ts (sets the cookie) and src/pages/docs-gate.astro (input form).

interface PagesFunctionContext {
  request: Request;
  next: () => Promise<Response>;
}

export async function onRequest(context: PagesFunctionContext): Promise<Response> {
  const { request, next } = context;
  const cookie = request.headers.get("cookie") ?? "";
  if (/(?:^|;\s*)docs-access=ok(?:;|$)/.test(cookie)) {
    return next();
  }

  const url = new URL(request.url);
  const gateUrl = new URL("/docs-gate", url.origin);
  gateUrl.searchParams.set("next", url.pathname + url.search);
  return Response.redirect(gateUrl.toString(), 302);
}
