export function getTurnstileConfig(env: NodeJS.ProcessEnv = process.env) {
  const enabled = env.TURNSTILE_ENABLED === "true";
  const siteKey = env.TURNSTILE_SITE_KEY?.trim() ?? "";
  const secretKey = env.TURNSTILE_SECRET_KEY?.trim() ?? "";
  if (enabled && (!siteKey || !secretKey)) {
    throw new Error("Turnstile requires TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY when enabled");
  }
  return { enabled, siteKey: enabled ? siteKey : null, secretKey };
}

export const turnstileConfig = getTurnstileConfig();
