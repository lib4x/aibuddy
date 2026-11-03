import type { ChatWakeAction, ChatWakeActionRepository } from "../../../repositories/chat-wake-action-repository";

export type ChatWakeResult = { kind: "busy" } | { kind: "finished"; status: "completed" | "cancelled" | "error" };

export interface ChatWakeExecutor {
  /** Uses the shared conversation gate, calls repo.start before effects and returns the real final status. */
  executeWake(action: ChatWakeAction, token: string, signal: AbortSignal): Promise<ChatWakeResult>;
}

export interface ChatWakeActionService {
  processDue(signal?: AbortSignal): Promise<void>;
}

export interface ChatWakeActionServiceDeps {
  repo: ChatWakeActionRepository;
  executor: ChatWakeExecutor;
}

export function createChatWakeActionService(deps: ChatWakeActionServiceDeps): ChatWakeActionService {
  return {
    async processDue(signal): Promise<void> {
      await deps.repo.reconcileExpired(Date.now());
      for (let i = 0; i < 20 && !signal?.aborted; i++) {
        const lease = await deps.repo.claimDue(Date.now());
        if (!lease) return;
        const { action, token } = lease;
        const controller = new AbortController();
        const executionSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
        let renewing: Promise<void> | undefined;
        const heartbeat = setInterval(() => {
          if (renewing) return;
          renewing = deps.repo
            .renew(action.id, token)
            .then((owned) => {
              if (!owned) controller.abort();
            })
            .catch(() => controller.abort())
            .finally(() => {
              renewing = undefined;
            });
        }, 30_000);
        try {
          executionSignal.throwIfAborted();
          const result = await deps.executor.executeWake(action, token, executionSignal);
          executionSignal.throwIfAborted();
          if (result.kind === "busy") await deps.repo.defer(action.id, token);
          else await deps.repo.finish(action.id, token, result.status);
        } catch (error) {
          await deps.repo.fail(action.id, token, error instanceof Error ? error.message : String(error));
        } finally {
          clearInterval(heartbeat);
          await renewing;
        }
      }
    },
  };
}
