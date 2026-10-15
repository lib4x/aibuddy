// Admin query/mutation hooks — barrel.
//
// Implementations are split by resource into the sibling use-admin-*.ts files.
// Consumers import from this stable path (`@aibuddy/web-admin/hooks/use-admin`); the
// split is an internal organization detail, not an API change.
export * from "./use-admin-analytics";
export * from "./use-admin-users";
export * from "./use-admin-models";
export * from "./use-admin-plans";
export * from "./use-admin-mcp";
export * from "./use-admin-schedules";
export * from "./use-admin-tasks";
export * from "./use-admin-skills";
export * from "./use-admin-monitoring";
export * from "./use-admin-settings";
export * from "./use-admin-evaluations";
export * from "./use-admin-studio";
