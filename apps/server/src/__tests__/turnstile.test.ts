import assert from "node:assert/strict";
import { test } from "node:test";
import { betterAuth } from "better-auth";
import { captcha } from "better-auth/plugins";

import { getTurnstileConfig } from "../lib/turnstile";

test("Turnstile defaults off and requires both keys only when enabled", () => {
  assert.equal(getTurnstileConfig({}).siteKey, null);
  assert.equal(getTurnstileConfig({ TURNSTILE_ENABLED: "false" }).enabled, false);
  assert.throws(() => getTurnstileConfig({ TURNSTILE_ENABLED: "true" }));
  assert.throws(() => getTurnstileConfig({ TURNSTILE_ENABLED: "true", TURNSTILE_SITE_KEY: "public" }));
  assert.deepEqual(
    getTurnstileConfig({ TURNSTILE_ENABLED: "true", TURNSTILE_SITE_KEY: "public", TURNSTILE_SECRET_KEY: "private" }),
    { enabled: true, siteKey: "public", secretKey: "private" },
  );
});

test("password login and signup reject missing/invalid tokens before authentication", async (context) => {
  context.mock.method(
    globalThis,
    "fetch",
    async () => new Response(JSON.stringify({ success: false }), { headers: { "Content-Type": "application/json" } }),
  );
  const auth = betterAuth({
    baseURL: "http://localhost:8001",
    secret: "turnstile-test-secret-at-least-32-characters",
    emailAndPassword: { enabled: true },
    plugins: [
      captcha({
        provider: "cloudflare-turnstile",
        secretKey: "test-secret",
        endpoints: ["/sign-up/email", "/sign-in/email"],
        siteVerifyURLOverride: "https://turnstile.test/siteverify",
      }),
    ],
  });
  for (const endpoint of ["sign-in/email", "sign-up/email"]) {
    for (const token of [undefined, "invalid-token"]) {
      const response = await auth.handler(
        new Request(`http://localhost:8001/api/auth/${endpoint}`, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...(token ? { "x-captcha-response": token } : {}) },
          body: JSON.stringify({ email: "test@example.com", password: "password123", name: "Test" }),
        }),
      );
      assert.equal(response.status, token ? 403 : 400);
      assert.equal((await response.json()).code, token ? "VERIFICATION_FAILED" : "MISSING_RESPONSE");
    }
  }
});
