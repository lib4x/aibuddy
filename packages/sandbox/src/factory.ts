/**
 * Sandbox factory — dispatches on sandbox type and returns an ISandbox.
 *
 * This is the ONLY supported construction path for a sandbox. Call sites must
 * not `new` a concrete adapter directly; going through the factory means
 * switching providers is a one-line `SANDBOX_TYPE` env change with zero code
 * edits, and "given a task id, reconnect to its sandbox" lives in one place.
 *
 * Currently only the Node adapter is implemented. Daytona / E2B are wired in
 * the config types + env but their adapters are still placeholders, so the
 * factory throws a clear error for those until they're ported.
 */

import { getDefaultSandboxType } from "./config";
import type { ISandbox, SandboxType } from "./interfaces";
import { NodeSandbox } from "./node/node-sandbox";

export interface CreateSandboxOptions {
  /**
   * Task / conversation id. Each provider derives its own workspace from it
   * (node → `getNodeWorkspace(id)`). For the Node adapter, `workspace` wins when
   * both are supplied.
   */
  id?: string;
  /**
   * Explicit workspace path override — used for the persistent per-user memory
   * sandbox (`getMemoryWorkspace(userId)`). Path semantics are provider-specific.
   */
  workspace?: string;
  /** Sandbox provider. Defaults to `getDefaultSandboxType()` (the `SANDBOX_TYPE` env). */
  type?: SandboxType;
}

export function createSandbox(options: CreateSandboxOptions = {}): ISandbox {
  const type = options.type ?? getDefaultSandboxType();
  switch (type) {
    case "node":
      return new NodeSandbox(options.id, options.workspace);
    case "daytona":
    case "e2b":
      throw new Error(`sandbox type "${type}" is not implemented yet — only "node" is available`);
    default:
      throw new Error(`unknown sandbox type: ${String(type)}`);
  }
}
