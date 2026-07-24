// Re-export the transport-neutral HTTP types from @zapvol/http so existing
// `@/lib/types` imports keep working unchanged.
export type { AuthUser, AppEnv, App } from "@zapvol/http";
