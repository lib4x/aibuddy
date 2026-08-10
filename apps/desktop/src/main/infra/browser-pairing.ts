/**
 * Desktop pairing token — random UUID persisted to the userData directory.
 *
 * Loopback + single-user-per-machine assumption: the token exists only to
 * distinguish Aibuddy's extension from any other localhost WS client; brute
 * forcing on loopback from the same user already has stronger attack vectors.
 *
 * The token file is created on first boot. The token is shown in the desktop
 * app's Browser Extension settings page for the user to copy into the
 * extension's Options.
 */

import { promises as fs } from "node:fs";
import { dirname, join } from "node:path";

import type { Logger } from "@aibuddy/backend";

const TOKEN_FILENAME = "browser-bridge-token";

export interface BrowserPairingValidator {
  validate(pairingToken: string): Promise<{ userId: string } | null>;
}

export async function ensureDesktopPairingToken(userDataDir: string, logger: Logger): Promise<string> {
  const path = join(userDataDir, TOKEN_FILENAME);
  try {
    const existing = (await fs.readFile(path, "utf8")).trim();
    if (existing) return existing;
  } catch {
    // File missing — create fresh
  }
  const next = crypto.randomUUID();
  await fs.mkdir(dirname(path), { recursive: true });
  await fs.writeFile(path, next, "utf8");
  logger.info("browser-bridge.pairing.generated", { path });
  return next;
}

/**
 * Desktop validator — exact-match against the single local token. The userId
 * resolves to the Electron app's LOCAL_USER since desktop is single-user.
 */
export function createDesktopPairingValidator(options: {
  token: string;
  localUserId: string;
}): BrowserPairingValidator {
  return {
    async validate(candidate) {
      if (candidate !== options.token) return null;
      return { userId: options.localUserId };
    },
  };
}
