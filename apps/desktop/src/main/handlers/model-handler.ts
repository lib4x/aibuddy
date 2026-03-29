import { asc, eq } from "drizzle-orm";
import { ipcMain } from "electron";

import type { Model } from "@zapvol/common";

import type { DesktopDatabase } from "../db";
import { model } from "../db/schema";

function toModel(row: typeof model.$inferSelect): Model {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    provider: row.provider,
    providers: JSON.parse(row.providers) as string[],
    contextWindow: row.contextWindow,
    maxOutput: row.maxOutput,
    inputPrice: row.inputPrice,
    outputPrice: row.outputPrice,
    threshold: row.threshold,
    minTier: row.minTier as Model["minTier"],
    capabilities: JSON.parse(row.capabilities) as Record<string, boolean>,
  };
}

export function registerModelHandlers(db: DesktopDatabase) {
  ipcMain.handle("model:list", async () => {
    const rows = db.select().from(model).where(eq(model.enabled, 1)).orderBy(asc(model.sortOrder)).all();

    return rows.map(toModel);
  });

  ipcMain.handle("model:get", async (_event, slug: string) => {
    const row = db.select().from(model).where(eq(model.slug, slug)).get();
    if (!row) return null;
    return toModel(row);
  });
}
