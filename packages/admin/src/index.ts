// @aibuddy/admin — the web-only admin surface. Imported ONLY by apps/web, which
// registers ADMIN_MODULE via registerModules() at bootstrap. desktop / app / core /
// server / bua must never import this package — that wall keeps admin out of desktop.
export { ADMIN_MODULE } from "./admin-module";
