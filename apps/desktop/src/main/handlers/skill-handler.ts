import { ipcMain } from "electron";

import type { SkillSource } from "@zapvol/common";
import type { SkillServiceInstance } from "@zapvol/backend";

const LOCAL_USER = "local-user";

/**
 * Desktop IPC glue → shared `skillService`. Method signatures mirror the web
 * client's `SkillService` contract, with `LOCAL_USER` baked in (desktop is
 * single-user). Upload is deliberately not wired yet — desktop file-pick UI
 * comes in a follow-up; the underlying service supports it via the same
 * `uploadSkill(userId, name, files)` call.
 */
export function registerSkillHandlers(skillService: SkillServiceInstance) {
  ipcMain.handle("skill:list", async () => {
    return skillService.list(LOCAL_USER);
  });

  ipcMain.handle("skill:detail", async (_event, name: string, source: SkillSource = "system") => {
    return skillService.getDetail(LOCAL_USER, name, source);
  });

  ipcMain.handle("skill:file", async (_event, name: string, source: SkillSource, filePath: string) => {
    return skillService.readFile(LOCAL_USER, name, source, filePath);
  });

  ipcMain.handle("skill:toggle", async (_event, name: string, source: SkillSource, enabled: boolean) => {
    await skillService.toggleEnabled(LOCAL_USER, name, source, enabled);
    return { name, enabled };
  });

  // Legacy stub kept for renderer back-compat — the new path is "upload"
  // (zip-based), which desktop doesn't yet expose. `install` becomes a no-op
  // toggle-on, matching the prior behaviour for any renderer code still
  // calling it.
  ipcMain.handle("skill:install", async (_event, name: string, source?: string) => {
    await skillService.toggleEnabled(LOCAL_USER, name, (source ?? "user") as SkillSource, true);
    return { name, source: source ?? "user", enabled: true };
  });

  ipcMain.handle("skill:update", async (_event, name: string, data: { enabled?: boolean }) => {
    if (data.enabled !== undefined) {
      // The legacy renderer call doesn't carry source; default to "system"
      // because pre-upload-era desktops only had system skills toggled.
      await skillService.toggleEnabled(LOCAL_USER, name, "system", data.enabled);
    }
    return { name, enabled: data.enabled ?? true };
  });

  ipcMain.handle("skill:remove", async (_event, name: string, source: SkillSource = "user") => {
    if (source === "user") {
      await skillService.deleteSkill(LOCAL_USER, name, source);
    } else {
      await skillService.toggleEnabled(LOCAL_USER, name, source, false);
    }
  });
}
