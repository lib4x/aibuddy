// @aibuddy/admin — the web-only admin surface (pages, admin-only hooks, i18n
// namespaces, and the ADMIN_MODULE route/nav definition).
//
// Dependency wall: this package depends on @aibuddy/app + @aibuddy/common and is
// imported ONLY by apps/web. desktop / app / core / server / bua must NEVER import
// it — that is what keeps admin physically out of the desktop bundle.
//
// Populated by the admin-extraction migration (stages 2–3). Empty for now.
export {};
