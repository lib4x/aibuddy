import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { is } from "@electron-toolkit/utils";
import { app, BrowserWindow, ipcMain, Menu } from "electron";

import { initDatabase } from "./db";
import { registerAllHandlers } from "./handlers";
import { startLocalApiServer } from "./local-api-server";
import { dbKeyToPassphrase } from "./security/db-key-vault";
import { registerVaultHandlers } from "./security/vault-handlers";
import { initAutoUpdater } from "./updater";

// Load .env file from app root into process.env (dev only)
if (is.dev) {
  const envPath = join(__dirname, "../../.env");
  if (existsSync(envPath)) {
    for (const line of readFileSync(envPath, "utf-8").split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      const val = trimmed
        .slice(eq + 1)
        .trim()
        .replace(/^["']|["']$/g, "");
      if (key && !(key in process.env)) process.env[key] = val;
    }
  }
}

let mainWindow: BrowserWindow | null = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    frame: false,
    icon: join(__dirname, "../../resources/icon.ico"),
    webPreferences: {
      preload: join(__dirname, "../preload/index.js"),
      sandbox: false,
    },
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  if (is.dev && process.env.ELECTRON_RENDERER_URL) {
    mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL);
    mainWindow.webContents.openDevTools();
  } else {
    mainWindow.loadFile(join(__dirname, "../renderer/index.html"));
  }
}

// Window control IPC handlers
ipcMain.handle("window:minimize", () => mainWindow?.minimize());
ipcMain.handle("window:maximize", () => {
  if (mainWindow?.isMaximized()) {
    mainWindow.unmaximize();
  } else {
    mainWindow?.maximize();
  }
});
ipcMain.handle("window:close", () => mainWindow?.close());
ipcMain.handle("window:isMaximized", () => mainWindow?.isMaximized() ?? false);

Menu.setApplicationMenu(null);

// Heavy init is deferred until the vault is unlocked: the DB key only exists
// after the user supplies their passcode, so the database, IPC handlers, and
// loopback API cannot be created at boot. This runs once, synchronously, inside
// the vault:setup / vault:unlock handler — before the renderer leaves the
// unlock screen — so every downstream IPC channel is registered in time.
function initAfterUnlock(dbKey: Buffer): void {
  const db = initDatabase(dbKeyToPassphrase(dbKey));
  const services = registerAllHandlers(db, () => mainWindow);
  // In-process HTTP layer on loopback — same createApp as the server, over
  // SQLite services. Additive alongside IPC; the renderer cuts over later.
  // Guarded so a bind failure (e.g. port in use) never blocks the app booting.
  try {
    startLocalApiServer(services);
  } catch (err) {
    console.error("local-api.startup_failed", err);
  }
}

app.whenReady().then(() => {
  // The vault gate is the only IPC surface available until unlock.
  registerVaultHandlers(initAfterUnlock);
  createWindow();
  initAutoUpdater();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
