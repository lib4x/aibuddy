import { safeStorage } from "electron";

import type { KeyEncryption } from "@aibuddy/backend";

export function createSafeStorageKeyEncryption(): KeyEncryption {
  return {
    encrypt(raw) {
      return safeStorage.encryptString(raw).toString("base64");
    },
    decrypt(encrypted) {
      return safeStorage.decryptString(Buffer.from(encrypted, "base64"));
    },
  };
}
