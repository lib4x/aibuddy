---
title: Sandbox 沙箱
description: 多提供商执行环境 — ISandbox 接口、Node/Daytona/E2B 实现，以及基于能力的工具过滤
lang: zh-cn
order: 3
---

## 概述

Sandbox 是 Agent 的执行环境 — 它提供文件操作、Shell 命令执行和代码运行能力。系统通过统一的 `ISandbox`
接口支持多种 sandbox 提供商，使相同的 Agent 逻辑可以运行在本地 Node.js 进程、云端 Daytona 工作区或 E2B 云端沙箱中。

所有 sandbox 接口位于 `@zapvol/backend/src/infra/sandbox/`。

---

## ISandbox 接口

所有 sandbox 提供商都需要实现的顶层契约。工具直接调用这些方法 — 它们不会与特定提供商的 API 交互：

```typescript
export interface ISandbox {
  readonly id: string;
  readonly name: string;
  readonly type: SandboxType; // "node" | "daytona" | "e2b"
  readonly workspace: string; // 工作区根目录的绝对路径
  readonly capabilities: SandboxCapabilities;
  readonly summary: SandboxSummary; // { runtime, platform } — 注入到 L4 提示词中
  readonly skillsDir?: string;

  // 生命周期
  ensureReady(): Promise<ISandbox>;
  start?(): Promise<void>;
  stop?(): Promise<void>;
  archive?(): Promise<void>;
  destroy?(): Promise<void>;

  // 文件操作
  ls(options: LsOptions): Promise<LsResult>;
  readFile(options: ReadFileOptions): Promise<ReadFileResult>;
  writeFile(options: WriteFileOptions): Promise<WriteFileResult>;
  editFile(options: EditFileOptions): Promise<EditFileResult>;
  glob(options: GlobOptions): Promise<{ pattern; cwd; matches; totalMatches; truncated }>;
  grep(options: GrepOptions): Promise<GrepResult>;
  getFileInfo(path: string): Promise<FileEntry | null>;

  // 执行
  execute(options: { command; timeout?; cwd?; onStdout?; onStderr? }): Promise<ExecutionResult>;
  runCode(options: { code; language?; timeout?; onStdout?; onStderr?; onArtifact? }): Promise<RunCodeResult>;
}
```

### SandboxSummary

注入到 Agent 的 L4 环境提示层中，使 LLM 了解其运行时环境：

```typescript
export interface SandboxSummary {
  runtime: string; // 例如 "Node.js v20.11.0"
  platform: string; // 例如 "linux x64"
}
```

---

## Sandbox 能力

每个 sandbox 通过 `SandboxCapabilities`
声明其支持的操作。这是一个布尔标志映射 — 工具声明其所需的能力，[工具注册表](/docs/zh-cn/architecture/tools)会过滤掉不满足要求的工具：

```typescript
export interface SandboxCapabilities {
  filesystem: boolean; // ls、read、write、edit、glob、grep
  execute: boolean; // Shell 命令执行
  runCode: boolean; // 代码执行（Jupyter 风格）
}
```

过滤对 LLM 是透明的 — 它不会看到无法使用的工具。例如：

- **Node sandbox** 暴露所有能力
- 受限的**云端 sandbox** 可能暴露 `execute` 和 `runCode` 但不暴露 `filesystem`
- **只读 sandbox** 可能仅暴露 `filesystem` 的读操作

---

## 提供商

### Node（本地）

桌面端和本地开发的默认提供商。直接在宿主机的 Node.js 进程上执行：

- 对工作区目录拥有完整的文件系统访问权限
- 通过 `child_process` 执行 Shell 命令
- 可选的 Jupyter 集成（通过 `jupyterUrl` 配置）
- 无资源隔离 — 共享宿主机资源

### Daytona（云端工作区）

通过 [Daytona](https://daytona.io/) 提供的云端工作区：

- 隔离的 Linux 容器，可配置资源（CPU、内存、磁盘）
- 支持自定义 Docker 镜像和快照
- 特定语言环境（Python、JavaScript）
- 自动停止间隔以控制成本
- 完整的生命周期管理（启动、停止、归档、销毁）

### E2B（云端 Sandbox）

通过 [E2B](https://e2b.dev/) 提供的轻量级云端沙箱：

- 基于模板的临时沙箱实例
- 快速启动，适合短期任务
- 可配置资源
- 自动清理

---

## 配置

Sandbox 配置使用**可辨识联合**模式 — `type` 字段决定实例化哪个提供商：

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

默认配置从环境变量加载：

| 变量                         | 默认值   | 用途                |
| ---------------------------- | -------- | ------------------- |
| `SANDBOX_TYPE`               | `"node"` | 默认 sandbox 提供商 |
| `SANDBOX_CPU`                | `2`      | CPU 核心数          |
| `SANDBOX_MEMORY`             | `2`      | 内存（GB）          |
| `SANDBOX_DISK`               | `4`      | 磁盘空间（GB）      |
| `SANDBOX_AUTO_STOP_INTERVAL` | `30`     | 自动停止前的分钟数  |
| `SANDBOX_EPHEMERAL`          | `false`  | 清理时是否销毁      |

---

## 与 Agent 的集成

Sandbox 在 Agent 启动时通过 `zapvolContextSchema.parse()` 注入到 `ZapvolContext` 中。从这里开始，它在系统中流转：

- **Agent 工厂** — 读取 `context.sandbox.capabilities` 进行工具过滤
- **提示词注册表** — 读取 `context.sandbox.summary` 用于 L4 环境部分
- **工具** — 直接调用 `context.sandbox.readFile()`、`context.sandbox.execute()` 等方法
