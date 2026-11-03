import { Hono } from "hono";

import { h } from "@/lib/h";
import { turnstileConfig } from "@/lib/turnstile";
import { auth } from "@/auth";

const app = new Hono();

app.get(
  "/turnstile-config",
  h({}, async () => ({ siteKey: turnstileConfig.siteKey })),
);

app.on(["POST", "GET"], "/*", (c) => {
  return auth.handler(c.req.raw);
});

export default app;
