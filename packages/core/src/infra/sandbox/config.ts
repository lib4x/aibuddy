/**
 * Sandbox configuration defaults.
 * Ported from myna's config.ts.
 */

import type { SandboxType } from "./interfaces";

export const DEFAULT_BASE_CONFIG = {
  resources: {
    cpu: process.env.SANDBOX_CPU ? parseInt(process.env.SANDBOX_CPU, 10) : 2,
    memory: process.env.SANDBOX_MEMORY ? parseInt(process.env.SANDBOX_MEMORY, 10) : 2,
    disk: process.env.SANDBOX_DISK ? parseInt(process.env.SANDBOX_DISK, 10) : 4,
  },
  autoStopInterval: process.env.SANDBOX_AUTO_STOP_INTERVAL ? parseInt(process.env.SANDBOX_AUTO_STOP_INTERVAL, 10) : 30,
  ephemeral: process.env.SANDBOX_EPHEMERAL === "true",
};

export function getDefaultSandboxType(): SandboxType {
  return (process.env.SANDBOX_TYPE as SandboxType) || "node";
}
