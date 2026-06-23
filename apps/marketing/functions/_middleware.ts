// Cloudflare Pages Function — root edge middleware.
//
// Auto-routes the BARE root "/" to "/zh-cn/" when the visitor's top-ranked
// Accept-Language is Chinese. Every other path (assets, /zh-cn/*, deep links
// like /pricing, /docs/*) passes through untouched, so:
//   - shared deep links keep the language they were authored in (no surprise switch)
//   - there are no redirect loops (/zh-cn/* is never matched)
//
// Explicit user choice wins: the Nav language switcher writes a `pref-lang`
// cookie (see Nav.astro). Once present, we stop auto-detecting and respect it.
//
// SEO: 302 (temporary) + `Vary: Accept-Language` so both locales stay
// indexable and CDNs don't serve one language to everyone. Googlebot crawls
// from an en locale, so it sees the English root — the intended canonical.
//
// Paired with:
//   - src/components/Nav.astro      (sets pref-lang on switcher click)
//   - src/layouts/Layout.astro      (emits the hreflang alternate link)

interface PagesFunctionContext {
  request: Request;
  next: () => Promise<Response>;
}

// True when the visitor's HIGHEST-weighted Accept-Language tag is a Chinese
// variant (zh, zh-CN, zh-Hans, zh-TW, …). Anything else — including an
// English-first list or a missing header — falls through to the English root.
function prefersChinese(header: string): boolean {
  const top = header
    .split(",")
    .map((part) => {
      const [tag, ...params] = part.trim().split(";");
      const q = params.find((p) => p.trim().startsWith("q="));
      const weight = q ? Number.parseFloat(q.split("=")[1]) : 1;
      return { tag: tag.trim().toLowerCase(), weight: Number.isNaN(weight) ? 1 : weight };
    })
    .filter((l) => l.tag)
    .sort((a, b) => b.weight - a.weight)[0];
  return top?.tag.startsWith("zh") ?? false;
}

export async function onRequest(context: PagesFunctionContext): Promise<Response> {
  const { request, next } = context;
  const url = new URL(request.url);

  // Only the bare English root is a candidate. Everything else passes through.
  if (url.pathname !== "/") return next();

  // Respect an explicit language choice once the user has made one.
  const cookie = request.headers.get("cookie") ?? "";
  if (/(?:^|;\s*)pref-lang=/.test(cookie)) return next();

  if (prefersChinese(request.headers.get("accept-language") ?? "")) {
    const target = new URL("/zh-cn/", url.origin).toString();
    return new Response(null, {
      status: 302,
      headers: { Location: target, Vary: "Accept-Language" },
    });
  }

  return next();
}
