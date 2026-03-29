/**
 * Jupyter Kernel client
 *
 * Connects to Jupyter Kernel Gateway or Jupyter Server for stateful Python execution.
 * Ported from myna's jupyter-client.ts.
 */

import { KernelManager, ServerConnection, type Kernel } from "@jupyterlab/services";

import type { ExecutionResult } from "@zapvol/common";

import { createLogger } from "@/lib/logger";

const log = createLogger("jupyter");

export interface JupyterExecuteOptions {
  onStdout?: (line: string) => void;
  onStderr?: (line: string) => void;
  onResult?: (result: unknown) => void;
  timeout?: number;
}

function createServerSettings(baseUrl: string, token?: string): ServerConnection.ISettings {
  const normalized = baseUrl.replace(/\/$/, "");
  const wsUrl = normalized.startsWith("https") ? "wss" + normalized.slice(5) : "ws" + normalized.slice(4);
  return ServerConnection.makeSettings({
    baseUrl: normalized + "/",
    wsUrl: wsUrl + "/",
    token: token || "",
    appendToken: !!token,
  });
}

export class JupyterKernelClient {
  private kernel: Kernel.IKernelConnection | null = null;
  private kernelManager: KernelManager;
  private baseUrl: string;

  constructor(baseUrl: string, token?: string) {
    this.baseUrl = baseUrl;
    const settings = createServerSettings(baseUrl, token);
    this.kernelManager = new KernelManager({ serverSettings: settings });
  }

  async getOrCreateKernel(): Promise<Kernel.IKernelConnection> {
    if (this.kernel && !this.kernel.isDisposed) {
      return this.kernel;
    }
    log.info("kernel.creating", { baseUrl: this.baseUrl });
    this.kernel = await this.kernelManager.startNew();
    return this.kernel;
  }

  private disposeKernel(): void {
    if (this.kernel) {
      try {
        this.kernel.dispose();
      } catch {
        /* ignore */
      }
      this.kernel = null;
    }
  }

  private isKernelGoneError(err: unknown): boolean {
    const msg = err instanceof Error ? err.message : String(err);
    return /does not exist|404|Kernel does not exist|not found/i.test(msg);
  }

  async executeCode(code: string, opts?: JupyterExecuteOptions, retried = false): Promise<ExecutionResult> {
    const kernel = await this.getOrCreateKernel();
    const stdoutLines: string[] = [];
    const stderrLines: string[] = [];
    const artifacts: unknown[] = [];

    return new Promise((resolve, reject) => {
      const timeoutMs = opts?.timeout ? opts.timeout * 1000 : 60000;
      const timeoutId = setTimeout(() => {
        reject(new Error(`Jupyter execute timeout after ${opts?.timeout}s`));
      }, timeoutMs);

      const iopubSlot = (_: unknown, msg: unknown) => {
        const m = msg as { header?: { msg_type?: string }; content?: unknown };
        const msgType = m?.header?.msg_type;
        const content = (m?.content || {}) as Record<string, unknown>;

        if (msgType === "stream") {
          const text = (content.text as string) || "";
          const name = (content.name as string) || "stdout";
          const lines = text.split("\n").filter(Boolean);
          for (const line of lines) {
            if (name === "stderr") {
              stderrLines.push(line);
              opts?.onStderr?.(line);
            } else {
              stdoutLines.push(line);
              opts?.onStdout?.(line);
            }
          }
        } else if (msgType === "execute_result" || msgType === "display_data") {
          const data = content.data as Record<string, unknown> | undefined;
          if (data) {
            const artifact: Record<string, unknown> = {};
            if (data["image/png"]) artifact.png = data["image/png"];
            if (data["image/svg+xml"]) artifact.svg = data["image/svg+xml"];
            if (data["text/html"]) artifact.html = data["text/html"];
            if (data["application/json"]) artifact.json = data["application/json"];
            if (data["text/plain"]) artifact.text = data["text/plain"];
            if (Object.keys(artifact).length > 0) {
              artifacts.push(artifact);
              opts?.onResult?.(artifact);
            }
          }
        }
      };

      kernel.iopubMessage.connect(iopubSlot as (sender: Kernel.IKernelConnection, args: unknown) => void);

      const cleanup = () => {
        clearTimeout(timeoutId);
        kernel.iopubMessage.disconnect(iopubSlot as (sender: Kernel.IKernelConnection, args: unknown) => void);
      };

      const future = kernel.requestExecute({ code, allow_stdin: false, store_history: true }, true);

      future.done
        .then((reply) => {
          cleanup();
          const status = (reply.content as { status?: string }).status;
          const exitCode = status === "ok" ? 0 : 1;
          const textOutput = [...stdoutLines, ...stderrLines].join("\n");
          resolve({
            exitCode,
            result: textOutput,
            artifacts: artifacts.length > 0 ? artifacts : undefined,
          });
        })
        .catch(async (err) => {
          cleanup();
          if (this.isKernelGoneError(err) && !retried) {
            log.warn("kernel.gone", { error: err }, "Kernel gone (Gateway restarted?), retrying with new kernel");
            this.disposeKernel();
            try {
              const result = await this.executeCode(code, opts, true);
              resolve(result);
            } catch (retryErr) {
              stderrLines.push(retryErr instanceof Error ? retryErr.message : String(retryErr));
              resolve({
                exitCode: 1,
                result: [...stdoutLines, ...stderrLines].join("\n"),
                artifacts: artifacts.length > 0 ? artifacts : undefined,
              });
            }
          } else {
            stderrLines.push(err instanceof Error ? err.message : String(err));
            resolve({
              exitCode: 1,
              result: [...stdoutLines, ...stderrLines].join("\n"),
              artifacts: artifacts.length > 0 ? artifacts : undefined,
            });
          }
        });
    });
  }

  async shutdown(): Promise<void> {
    if (this.kernel) {
      try {
        await this.kernel.shutdown();
      } catch (e) {
        log.warn("kernel.shutdown.error", { error: e });
      }
      try {
        this.kernel.dispose();
      } catch {
        /* ignore */
      }
      this.kernel = null;
    }
  }
}
