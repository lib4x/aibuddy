import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { is } from "@electron-toolkit/utils";
import { app, BrowserWindow, ipcMain, Menu } from "electron";

import { initDatabase } from "./db";
import { registerAllHandlers } from "./handlers";
import { LOCAL_API_TOKEN, startLocalApiServer } from "./local-api-server";
import { dbKeyToPassphrase, loadOrCreateDbKey } from "./security/db-key-vault";
import { initAutoUpdater } from "./updater";

// Pin the app name BEFORE anything reads a userData path. Electron derives
// userData from app.getName(), which defaults to package.json "name"
// ("@aibuddy/desktop") — that would put the DB + encrypted keys under an ugly
// %APPDATA%\@aibuddy\desktop\. Force the clean, stable "Aibuddy" so data lives in
// %APPDATA%\Aibuddy\. Must run before the single-instance lock and initBackend.
// NB: changing this later would orphan existing users' data — keep it stable.
app.setName("Aibuddy");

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

// The renderer's credential for the loopback API (see LOCAL_API_TOKEN). Synchronous so
// the preload can expose it before any renderer code issues a request.
ipcMain.on("local-api:token", (event) => {
  event.returnValue = LOCAL_API_TOKEN;
});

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

// The DB key is loaded (or minted on first run) transparently via the OS
// keychain — no user prompt — so the database, IPC handlers, and loopback API
// can all be brought up at boot before the window opens.
function initBackend(): void {
  const { key, recreated } = loadOrCreateDbKey();
  const db = initDatabase(dbKeyToPassphrase(key), { discardExisting: recreated });
  const services = registerAllHandlers(db);
  // In-process HTTP layer on loopback — same createApp as the server, over
  // SQLite services. Additive alongside IPC; the renderer cuts over later.
  // Guarded so a bind failure (e.g. port in use) never blocks the app booting.
  try {
    startLocalApiServer(services);
  } catch (err) {
    console.error("local-api.startup_failed", err);
  }
}

// Single-instance guard. A second launch must not spawn another set of
// Aibuddy.exe processes — it should focus the window already open. This keeps the
// app to one running instance (cleaner UX, and it stops installers/updaters from
// seeing a stray extra instance in their "app is running" check). Must be
// requested before `whenReady`; the loser quits immediately.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    } else {
      createWindow();
    }
  });

  app.whenReady().then(() => {
    // safeStorage requires app-ready on Linux; loadOrCreateDbKey uses it.
    initBackend();
    createWindow();
    initAutoUpdater();
  });
}

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
