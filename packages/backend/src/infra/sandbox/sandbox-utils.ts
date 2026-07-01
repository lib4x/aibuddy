/**
 * Sandbox utility functions.
 * Platform-aware path resolution for Node, E2B, and Daytona sandboxes.
 * Ported from myna's sandbox-utils.ts.
 */

import * as os from "os";
import * as path from "path";

import type { ISandbox, SandboxType } from "./interfaces";

const isWin = process.platform === "win32";

// ============================================================================
// Node workspace/skills resolution
// ============================================================================

const NODE_DEFAULT_WORKSPACE = "zapvol-sandbox";

/**
 * Node sandbox workspace: absolute path from env, or homedir + NODE_SANDBOX_WORKSPACE + id.
 * Aligned with myna's getNodeWorkspace(id).
 */
export function getNodeWorkspace(id?: string): string {
  const raw = process.env.NODE_SANDBOX_WORKSPACE?.trim();
  const base =
    raw && path.isAbsolute(raw) ? path.normalize(raw) : path.join(os.homedir(), raw || NODE_DEFAULT_WORKSPACE);
  return id ? path.join(base, String(id).replace(/[/\\]/g, "-")) : base;
}

export function getNodeSkillsDir(): string {
  return (
    process.env.SKILLS_DIR?.trim() || process.env.NODE_SANDBOX_SKILLS_DIR?.trim() || path.join(process.cwd(), "skills")
  );
}

/**
 * Memory dir: per-user persistent directory for cross-session memories. A plain local
 * directory read/written with `fs` (via `createMemoryStore`) — NOT a sandbox workspace;
 * it just lives under the same node-local base, sibling to uploads (see `getUploadStagingDir`).
 * Path: {node-local-base}/.memory/{sanitized-userId}/
 */
export function getMemoryDir(userId: string): string {
  return path.join(getNodeSandboxBase(), ".memory", String(userId).replace(/[/\\]/g, "-"));
}

/**
 * Upload staging dir: per-user holding area for task/chat attachments uploaded
 * BEFORE a task (and thus its sandbox) exists. Files land here at upload time
 * (`/api/upload`), then `seedUploadsIntoSandbox` copies the referenced ones into
 * the task's sandbox at run start so `read_file` can reach them. Not the sandbox
 * itself — durable across runs, keyed by uploadId; serves UI preview too.
 * Path: {sandbox-base}/.uploads/{sanitized-userId}/
 */
export function getUploadStagingDir(userId: string): string {
  return path.join(getNodeSandboxBase(), ".uploads", String(userId).replace(/[/\\]/g, "-"));
}

/** Shared base-dir resolution for node-local sandbox-adjacent dirs (memory, uploads). */
function getNodeSandboxBase(): string {
  const raw = process.env.NODE_SANDBOX_WORKSPACE?.trim();
  return raw && path.isAbsolute(raw) ? path.normalize(raw) : path.join(os.homedir(), raw || NODE_DEFAULT_WORKSPACE);
}

// ============================================================================
// E2B workspace/skills resolution
// ============================================================================

export function getE2BWorkspace(): string {
  return process.env.E2B_SANDBOX_WORKSPACE?.trim() || "/home/user";
}

export function getE2BSkillsDir(): string {
  return process.env.SKILLS_DIR?.trim() || process.env.E2B_SANDBOX_SKILLS_DIR?.trim() || "";
}

// ============================================================================
// Daytona workspace/skills resolution
// ============================================================================

export function getDaytonaWorkspace(): string {
  return process.env.DAYTONA_SANDBOX_WORKSPACE?.trim() || "/workspace/user";
}

export function getDaytonaSkillsDir(): string {
  return process.env.SKILLS_DIR?.trim() || process.env.DAYTONA_SANDBOX_SKILLS_DIR?.trim() || "";
}

// ============================================================================
// Cross-platform path resolution
// ============================================================================

function posixNormalize(p: string): string {
  const parts = p.split("/");
  const stack: string[] = [];
  for (const part of parts) {
    if (part === "..") stack.pop();
    else if (part !== "." && part !== "") stack.push(part);
  }
  return "/" + stack.join("/");
}

export function isUnderRoot(normalized: string, root: string, sep: string, caseInsensitive = false): boolean {
  const n = caseInsensitive ? normalized.toLowerCase() : normalized;
  const r = caseInsensitive ? root.toLowerCase() : root;
  return n === r || n.startsWith(r + sep);
}

/** Linux path resolution (E2B/Daytona — always posix semantics) */
function resolveLinuxPath(inputPath: string, roots: string[]): string {
  const [base, ...rest] = roots.map((r) => r.replace(/\/+$/, ""));
  const p = inputPath.trim();
  if (!p) return base;

  const absolute = p.startsWith("/") ? p : `${base}/${p}`;
  const normalized = posixNormalize(absolute);

  if ([base, ...rest].some((root) => isUnderRoot(normalized, root, "/"))) {
    return normalized;
  }
  return base;
}

/** Local path resolution (Node — follows platform conventions) */
function resolveLocalPath(inputPath: string, roots: string[]): string {
  const [base, ...rest] = roots.map((r) => r.replace(/[\\/]+$/, ""));
  const p = inputPath.trim();
  if (!p) return base;

  const absolute = path.isAbsolute(p) ? p : path.join(base, p);
  const normalized = path.normalize(absolute);

  if ([base, ...rest].some((root) => isUnderRoot(normalized, root, path.sep, isWin))) {
    return normalized;
  }
  return base;
}

/**
 * Resolve a path within sandbox boundaries.
 * Dispatches to resolveLocalPath (Node) or resolveLinuxPath (E2B/Daytona).
 * Out-of-bounds paths silently fall back to workspace root.
 */
export function resolvePath(inputPath: string, sandbox: ISandbox): string {
  const roots = [sandbox.workspace, ...(sandbox.skillsDir ? [sandbox.skillsDir] : [])];
  return sandbox.type === ("node" satisfies SandboxType)
    ? resolveLocalPath(inputPath, roots)
    : resolveLinuxPath(inputPath, roots);
}
