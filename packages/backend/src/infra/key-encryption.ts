/**
 * Key encryption adapter — abstracts how API keys are stored.
 *
 * Server: plaintext (or future server-side encryption)
 * Desktop: Electron safeStorage (OS-level encryption)
 */

export interface KeyEncryption {
  encrypt(raw: string): string;
  decrypt(encrypted: string): string;
}

/** No-op adapter — stores keys as-is (used by server where DB handles security) */
export function createPlaintextKeyEncryption(): KeyEncryption {
  return {
    encrypt: (raw) => raw,
    decrypt: (encrypted) => encrypted,
  };
}
