import { ipcMain } from "electron";

import { changePasscode, setupVault, unlockVault, vaultExists } from "./db-key-vault";

const MIN_PASSCODE_LENGTH = 6;

export type VaultStatus = "uninitialized" | "locked";

// Called once, synchronously, the first time a correct passcode is supplied
// (setup or unlock). Receives the raw DB key so the caller can open the
// encrypted database and register the rest of the IPC surface *before* the
// renderer navigates into the app.
export type OnUnlocked = (dbKey: Buffer) => void;

interface VaultResult {
  ok: boolean;
  error?: "too_short" | "wrong_passcode" | "already_unlocked";
}

export function registerVaultHandlers(onUnlocked: OnUnlocked): void {
  let unlocked = false;

  const unlockOnce = (dbKey: Buffer): void => {
    if (unlocked) return;
    unlocked = true;
    onUnlocked(dbKey);
  };

  ipcMain.handle("vault:status", (): VaultStatus => {
    return vaultExists() ? "locked" : "uninitialized";
  });

  ipcMain.handle("vault:setup", (_e, passcode: string): VaultResult => {
    if (unlocked) return { ok: false, error: "already_unlocked" };
    if (!passcode || passcode.length < MIN_PASSCODE_LENGTH) {
      return { ok: false, error: "too_short" };
    }
    const dbKey = setupVault(passcode);
    unlockOnce(dbKey);
    return { ok: true };
  });

  ipcMain.handle("vault:unlock", (_e, passcode: string): VaultResult => {
    if (unlocked) return { ok: true };
    const dbKey = unlockVault(passcode);
    if (!dbKey) return { ok: false, error: "wrong_passcode" };
    unlockOnce(dbKey);
    return { ok: true };
  });

  ipcMain.handle(
    "vault:changePasscode",
    (_e, oldPasscode: string, newPasscode: string): VaultResult => {
      if (!newPasscode || newPasscode.length < MIN_PASSCODE_LENGTH) {
        return { ok: false, error: "too_short" };
      }
      const changed = changePasscode(oldPasscode, newPasscode);
      return changed ? { ok: true } : { ok: false, error: "wrong_passcode" };
    },
  );
}
