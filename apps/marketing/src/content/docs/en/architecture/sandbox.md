---
title: Sandbox
description:
  Multi-provider execution environment — ISandbox interface, Node/Daytona/E2B implementations, and capability-based tool
  filtering
lang: en
order: 4
---

## Overview

The sandbox is the agent's execution environment — it provides file operations, shell command execution, and code
running capabilities. The system supports multiple sandbox providers through a common `ISandbox` interface, enabling the
same agent logic to run on local Node.js processes, cloud Daytona workspaces, or E2B cloud sandboxes.

All sandbox interfaces reside in `@zapvol/backend/src/infra/sandbox/`.

---

## ISandbox Interface

The high-level contract that all sandbox providers implement. Tools call these methods directly — they never interact
with provider-specific APIs:

```typescript
export interface ISandbox {
  readonly id: string;
  readonly name: string;
  readonly type: SandboxType; // "node" | "daytona" | "e2b"
  readonly workspace: string; // Absolute workspace root path
  readonly capabilities: SandboxCapabilities;
  readonly summary: SandboxSummary; // { runtime, platform } — injected into L4 prompt
  readonly skillsDir?: string;

  // Lifecycle
  ensureReady(): Promise<ISandbox>;
  start?(): Promise<void>;
  stop?(): Promise<void>;
  archive?(): Promise<void>;
  destroy?(): Promise<void>;

  // File operations
  ls(options: LsOptions): Promise<LsResult>;
  readFile(options: ReadFileOptions): Promise<ReadFileResult>;
  writeFile(options: WriteFileOptions): Promise<WriteFileResult>;
  editFile(options: EditFileOptions): Promise<EditFileResult>;
  glob(options: GlobOptions): Promise<{ pattern; cwd; matches; totalMatches; truncated }>;
  grep(options: GrepOptions): Promise<GrepResult>;
  getFileInfo(path: string): Promise<FileEntry | null>;

  // Execution
  execute(options: { command; timeout?; cwd?; onStdout?; onStderr? }): Promise<ExecutionResult>;
  runCode(options: { code; language?; timeout?; onStdout?; onStderr?; onArtifact? }): Promise<RunCodeResult>;
}
```

### SandboxSummary

Injected into the agent's L4 Environment prompt layer, so the LLM knows what runtime it is operating in:

```typescript
export interface SandboxSummary {
  runtime: string; // e.g., "Node.js v20.11.0"
  platform: string; // e.g., "linux x64"
}
```

---

## Sandbox Capabilities

Each sandbox declares what operations it supports via `SandboxCapabilities`. This is a boolean flag map — tools declare
their required capabilities, and the [tool registry](/docs/en/architecture/tools) filters out tools whose requirements
aren't met:

```typescript
export interface SandboxCapabilities {
  filesystem: boolean; // ls, read, write, edit, glob, grep
  execute: boolean; // Shell command execution
  runCode: boolean; // Code execution (Jupyter-style)
}
```

The filtering is transparent to the LLM — it never sees tools it cannot use. For example:

- A **Node sandbox** exposes all capabilities
- A restricted **cloud sandbox** might expose `execute` and `runCode` but not `filesystem`
- A **read-only sandbox** might expose only `filesystem` with read operations

---

## Providers

### Node (Local)

The default provider for desktop and local development. Executes directly on the host machine's Node.js process:

- Full filesystem access to the workspace directory
- Shell execution via `child_process`
- Optional Jupyter integration via `jupyterUrl` config
- No resource isolation — shares host resources

### Daytona (Cloud Workspace)

Cloud-based workspace provider via [Daytona](https://daytona.io/):

- Isolated Linux container with configurable resources (CPU, memory, disk)
- Supports custom Docker images and snapshots
- Language-specific environments (Python, JavaScript)
- Auto-stop interval for cost management
- Full lifecycle management (start, stop, archive, destroy)

### E2B (Cloud Sandbox)

Lightweight cloud sandbox via [E2B](https://e2b.dev/):

- Ephemeral sandbox instances from templates
- Fast startup for short-lived tasks
- Configurable resources
- Automatic cleanup

---

## Configuration

Sandbox configuration uses a **discriminated union** pattern — the `type` field determines which provider is
instantiated:

```typescript
export type SandboxConfig = DaytonaSandboxConfig | E2BSandboxConfig | NodeSandboxConfig;

interface BaseSandboxConfig {
  name?: string;
  resources?: { cpu?: number; memory?: number; disk?: number };
  autoStopInterval?: number;
  ephemeral?: boolean;
  environment?: Record<string, string>;
  workspace?: string;
  skillsDir?: string;
}

interface DaytonaSandboxConfig extends BaseSandboxConfig {
  type: "daytona";
  language?: "python" | "javascript";
  snapshot?: string;
  image?: string;
}

interface E2BSandboxConfig extends BaseSandboxConfig {
  type: "e2b";
  template?: string;
}

interface NodeSandboxConfig extends BaseSandboxConfig {
  type: "node";
  jupyterUrl?: string;
}
```

Default configuration is loaded from environment variables:

| Variable                     | Default  | Purpose                       |
| ---------------------------- | -------- | ----------------------------- |
| `SANDBOX_TYPE`               | `"node"` | Default sandbox provider      |
| `SANDBOX_CPU`                | `2`      | CPU cores                     |
| `SANDBOX_MEMORY`             | `2`      | Memory in GB                  |
| `SANDBOX_DISK`               | `4`      | Disk in GB                    |
| `SANDBOX_AUTO_STOP_INTERVAL` | `30`     | Minutes before auto-stop      |
| `SANDBOX_EPHEMERAL`          | `false`  | Whether to destroy on cleanup |

---

## Integration with Agent

The sandbox is injected into `ZapvolContext` at agent startup via `zapvolContextSchema.parse()`. From there, it flows
through the system:

- **Agent factory** — Reads `context.sandbox.capabilities` for tool filtering
- **Prompt registry** — Reads `context.sandbox.summary` for L4 environment section
- **Tools** — Call `context.sandbox.readFile()`, `context.sandbox.execute()`, etc. directly

---

## Scoped Sandbox (Subagent Chroot)

`createScopedSandbox(parent, prefix)` wraps any `ISandbox` so the consumer operates as if a subdirectory were the
workspace root. It is used by the [task tool](/docs/en/architecture/task) to give each subagent an isolated
`.tasks/{toolCallId}/` scope while sharing the parent sandbox's underlying provider.

### Behavior

The scoped sandbox is a transparent wrapper:

- **Input paths** (consumer → parent): joined onto `scopeRoot = path.join(parent.workspace, prefix)`. Absolute paths
  from the consumer are stripped of their leading slash and rejoined onto `scopeRoot` (chroot semantics).
- **Output paths** (parent → consumer): stripped of the `scopeRoot` prefix and returned as POSIX-style paths starting
  with `/`. The consumer never sees the real disk path.
- **`workspace` getter**: returns `/`. The consumer's prompt-injected workspace is the virtual root.

This means a subagent calling `write_file("/result.md")` actually writes to `parent.workspace/.tasks/{id}/result.md`,
but every tool result it sees (`ls`, `glob`, `readFile`, etc.) shows paths relative to its `/` view.

### Path-Translation Boundary

The translation is **bidirectional inside the scoped sandbox** but is **not exposed** outside it. Code that needs to
bridge the two views (e.g. the `task` tool, when surfacing artifact paths back to the parent agent) must perform the
translation explicitly — there is a `makePathTranslator(parentWorkspace, prefix)` helper inside `task.tool.ts` for
exactly that case.

### Why a Wrapper, Not a Prompt Convention

Restricting subagent writes by prompt alone is unreliable — an LLM will eventually escape the convention. The wrapper
makes the restriction **physically enforced**: a subagent cannot reach paths outside its scope because the underlying
sandbox call simply never receives those paths. This is the same defense-in-depth idea as `NodeSandbox`'s existing
`isUnderRoot` check, applied at a higher level.
