import { app } from "electron";
import electronUpdater from "electron-updater";

// electron-updater is CJS; the default export carries autoUpdater.
const { autoUpdater } = electronUpdater;

// Checks GitHub Releases (see publish block in electron-builder.yml) and, if a
// newer version is published, downloads it in the background and prompts the
// user to restart on quit. No-ops in dev / unpackaged builds where there is no
// update feed. Never throws into the boot path — failures are logged only.
export function initAutoUpdater(): void {
  if (!app.isPackaged) return;

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on("error", (err) => {
    console.error("updater.error", err);
  });

  void autoUpdater.checkForUpdatesAndNotify().catch((err) => {
    console.error("updater.check_failed", err);
  });
}
