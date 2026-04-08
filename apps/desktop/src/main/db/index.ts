import type { drizzle } from "drizzle-orm/better-sqlite3";

import type * as schema from "./schemas";

export type DesktopDatabase = ReturnType<typeof drizzle<typeof schema>>;
export { initDatabase } from "./init";
