import { randomUUID } from "crypto";
import { and, eq } from "drizzle-orm";
import { ipcMain } from "electron";

import type { SkillSource } from "@zapvol/common";
import type { SkillServiceInstance } from "@zapvol/backend";

import type { DesktopDatabase } from "../db";
import { userSkill } from "../db/schemas";

const LOCAL_USER = "local-user";

export function registerSkillHandlers(skillService: SkillServiceInstance, db: DesktopDatabase) {
  ipcMain.handle("skill:list", async () => {
    return skillService.list(LOCAL_USER);
  });

  ipcMain.handle("skill:detail", async (_event, name: string, source: SkillSource = "system") => {
    return skillService.getDetail(name, source, LOCAL_USER);
  });

  ipcMain.handle("skill:file", async (_event, name: string, source: SkillSource, filePath: string) => {
    return skillService.readFile(name, source, LOCAL_USER, filePath);
  });

  ipcMain.handle("skill:toggle", async (_event, name: string, source: SkillSource, enabled: boolean) => {
    await skillService.toggleEnabled(LOCAL_USER, name, source, enabled);
    return { name, enabled };
  });

  // Legacy stubs
  ipcMain.handle("skill:install", async (_event, name: string, source?: string) => {
    return { name, source: source ?? "user", enabled: true };
  });

  ipcMain.handle("skill:update", async (_event, name: string, data: { enabled?: boolean }) => {
    if (data.enabled !== undefined) {
      const now = Date.now();
      const existing = db
        .select()
        .from(userSkill)
        .where(and(eq(userSkill.name, name), eq(userSkill.source, "system")))
        .get();

      if (existing) {
        db.update(userSkill)
          .set({ enabled: data.enabled ? 1 : 0, updatedAt: now })
          .where(eq(userSkill.id, existing.id))
          .run();
      } else {
        db.insert(userSkill)
          .values({
            id: randomUUID(),
            name,
            source: "system",
            enabled: data.enabled ? 1 : 0,
            createdAt: now,
            updatedAt: now,
          })
          .run();
      }
    }
    return { name, enabled: data.enabled ?? true };
  });

  ipcMain.handle("skill:remove", async (_event, name: string) => {
    db.delete(userSkill).where(eq(userSkill.name, name)).run();
  });
}
