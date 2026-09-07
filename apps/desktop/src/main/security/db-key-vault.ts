import { randomBytes } from "crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "fs";
import path from "path";
import { app, safeStorage } from "electron";

// Transparent at-rest protection for the local SQLite database.
//
// A random 32-byte DB key is generated once, encrypted with the OS keychain via
// Electron `safeStorage` (DPAPI on Windows, Keychain on macOS, libsecret on
// Linux), and persisted to `vault.json`. On every later launch the OS decrypts
// it for the logged-in account, so the app opens straight into the product with
// no user prompt. This is the same mechanism the app already trusts for API
// keys (see `infra/safe-storage-key-encryption.ts`).
//
// Threat model: this protects the DB file if it is copied off the machine (the
// realistic risk). It deliberately does NOT protect against an attacker who
// already controls your unlocked OS session — that is out of scope, and adding a
// per-launch passcode to cover it was judged not worth the friction. A future
// remote-login layer (server-issued session) can gate the app above this without
// changing the on-disk contract here.

const VAULT_VERSION = 2;
const DB_KEY_BYTES = 32;

interface VaultFile {
  version: number;
  wrap: "safeStorage";
  key: string; // base64 of safeStorage.encryptString(rawKeyBase64)
}

function vaultPath(): string {
  return path.join(app.getPath("userData"), "vault.json");
}

/**
 * Load the persisted DB key, or mint one on first run. `recreated` is true when
 * an existing vault could not be read (a legacy passcode-wrapped vault, or a
 * safeStorage backend change) and a fresh key had to be minted — the caller must
 * then discard the now-unreadable database, since the old key is unrecoverable.
 */
export function loadOrCreateDbKey(): { key: Buffer; recreated: boolean } {
  const p = vaultPath();
  if (existsSync(p)) {
    const key = readVault(p);
    if (key) return { key, recreated: false };
    // Unreadable — archive it and start over. Data under the old key is lost.
    renameSync(p, `${p}.legacy.bak`);
    return { key: createVault(p), recreated: true };
  }
  return { key: createVault(p), recreated: false };
}

function readVault(p: string): Buffer | null {
  try {
    const file = JSON.parse(readFileSync(p, "utf-8")) as VaultFile;
    if (file.version !== VAULT_VERSION || file.wrap !== "safeStorage") return null;
    const rawBase64 = safeStorage.decryptString(Buffer.from(file.key, "base64"));
    return Buffer.from(rawBase64, "base64");
  } catch {
    return null;
  }
}

function createVault(p: string): Buffer {
  const dbKey = randomBytes(DB_KEY_BYTES);
  const encrypted = safeStorage.encryptString(dbKey.toString("base64"));
  const file: VaultFile = {
    version: VAULT_VERSION,
    wrap: "safeStorage",
    key: encrypted.toString("base64"),
  };
  writeFileSync(p, JSON.stringify(file, null, 2), { mode: 0o600 });
  return dbKey;
}

/** The passphrase handed to SQLCipher (base64 of the raw DB key). */
export function dbKeyToPassphrase(dbKey: Buffer): string {
  return dbKey.toString("base64");
}
