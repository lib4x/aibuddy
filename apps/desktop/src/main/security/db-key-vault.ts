import { randomBytes, scryptSync, createCipheriv, createDecipheriv } from "crypto";
import { existsSync, readFileSync, writeFileSync } from "fs";
import path from "path";
import { app } from "electron";

// Local-first at-rest protection for the SQLite database.
//
// The DB is encrypted with a random 32-byte key (never derived from the
// passcode directly — so the passcode can change without re-encrypting the DB).
// That DB key is wrapped with AES-256-GCM under a key derived from the user's
// passcode via scrypt, and the wrapped blob lives in `vault.json`. Nothing on
// disk (DB file or vault) is usable without the passcode: the machine being
// logged-in is not enough, which is the whole point of the "local is safer"
// posture.
//
// Design notes:
//  - The passcode is the gate. There is deliberately no safeStorage "remember
//    me" layer here — that would tie unlock to the OS account and defeat the
//    at-rest guarantee. A future opt-in device layer can be added as a second
//    wrapped copy without changing this file's contract.
//  - GCM auth tag doubles as the passcode check: a wrong passcode fails the
//    tag verification and `unlock` returns null.

const VAULT_VERSION = 1;
const SCRYPT_N = 1 << 15; // 32768
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_MAXMEM = 64 * 1024 * 1024; // > 128*N*r, else scrypt throws
const DB_KEY_BYTES = 32;
const SALT_BYTES = 16;
const IV_BYTES = 12;

interface VaultFile {
  version: number;
  kdf: "scrypt";
  n: number;
  r: number;
  p: number;
  salt: string; // base64
  iv: string; // base64
  authTag: string; // base64
  wrapped: string; // base64 — AES-256-GCM(dbKey)
}

function vaultPath(): string {
  return path.join(app.getPath("userData"), "vault.json");
}

function deriveWrapKey(passcode: string, salt: Buffer, n: number, r: number, p: number): Buffer {
  return scryptSync(passcode.normalize("NFKC"), salt, DB_KEY_BYTES, {
    N: n,
    r,
    p,
    maxmem: SCRYPT_MAXMEM,
  });
}

export function vaultExists(): boolean {
  return existsSync(vaultPath());
}

/**
 * First run: generate a fresh DB key, wrap it under `passcode`, persist the
 * vault, and return the raw DB key for opening the database.
 */
export function setupVault(passcode: string): Buffer {
  const dbKey = randomBytes(DB_KEY_BYTES);
  const salt = randomBytes(SALT_BYTES);
  const iv = randomBytes(IV_BYTES);
  const wrapKey = deriveWrapKey(passcode, salt, SCRYPT_N, SCRYPT_R, SCRYPT_P);

  const cipher = createCipheriv("aes-256-gcm", wrapKey, iv);
  const wrapped = Buffer.concat([cipher.update(dbKey), cipher.final()]);
  const authTag = cipher.getAuthTag();

  const file: VaultFile = {
    version: VAULT_VERSION,
    kdf: "scrypt",
    n: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    salt: salt.toString("base64"),
    iv: iv.toString("base64"),
    authTag: authTag.toString("base64"),
    wrapped: wrapped.toString("base64"),
  };
  writeFileSync(vaultPath(), JSON.stringify(file, null, 2), { mode: 0o600 });
  return dbKey;
}

/**
 * Returns the raw DB key if `passcode` is correct, or null if it is wrong or
 * the vault is unreadable. Never throws for a wrong passcode — GCM tag
 * verification failure is the signal.
 */
export function unlockVault(passcode: string): Buffer | null {
  let file: VaultFile;
  try {
    file = JSON.parse(readFileSync(vaultPath(), "utf-8")) as VaultFile;
  } catch {
    return null;
  }
  try {
    const salt = Buffer.from(file.salt, "base64");
    const iv = Buffer.from(file.iv, "base64");
    const authTag = Buffer.from(file.authTag, "base64");
    const wrapped = Buffer.from(file.wrapped, "base64");
    const wrapKey = deriveWrapKey(passcode, salt, file.n, file.r, file.p);

    const decipher = createDecipheriv("aes-256-gcm", wrapKey, iv);
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(wrapped), decipher.final()]);
  } catch {
    // Wrong passcode (auth tag mismatch) or corrupt vault.
    return null;
  }
}

/**
 * Re-wrap the existing DB key under a new passcode. Returns false if the old
 * passcode is wrong. The DB key itself is unchanged, so the database does not
 * need re-encrypting.
 */
export function changePasscode(oldPasscode: string, newPasscode: string): boolean {
  const dbKey = unlockVault(oldPasscode);
  if (!dbKey) return false;

  const salt = randomBytes(SALT_BYTES);
  const iv = randomBytes(IV_BYTES);
  const wrapKey = deriveWrapKey(newPasscode, salt, SCRYPT_N, SCRYPT_R, SCRYPT_P);
  const cipher = createCipheriv("aes-256-gcm", wrapKey, iv);
  const wrapped = Buffer.concat([cipher.update(dbKey), cipher.final()]);
  const authTag = cipher.getAuthTag();

  const file: VaultFile = {
    version: VAULT_VERSION,
    kdf: "scrypt",
    n: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    salt: salt.toString("base64"),
    iv: iv.toString("base64"),
    authTag: authTag.toString("base64"),
    wrapped: wrapped.toString("base64"),
  };
  writeFileSync(vaultPath(), JSON.stringify(file, null, 2), { mode: 0o600 });
  return true;
}

/** The passphrase handed to SQLCipher (base64 of the raw DB key). */
export function dbKeyToPassphrase(dbKey: Buffer): string {
  return dbKey.toString("base64");
}
