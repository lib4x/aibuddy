// @zapvol/http — shared HTTP layer (Hono routes + h() wrapper + createApp factory)
// consumed by apps/server (standalone HTTP) and apps/desktop (in-process via protocol.handle).
//
// Populated incrementally per the migration plan:
//   Stage 2 — transport-neutral primitives (h, error-handler, request-context, types, middleware)
//   Stage 3 — route factories (createXxxRoute(deps))
//   Stage 4 — createApp(deps)
export {};
