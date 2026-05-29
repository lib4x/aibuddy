/**
 * TeamEventBus —— team 协调事件的 pub/sub 原语。
 *
 * 把"谁发事件"和"谁收事件"解耦，可以独立替换传输层，coordinator 逻辑不动。
 * 沿用 JobQueue 的双实现模式（`infra/job-queue.ts`）：
 *
 *   In-process     —— 本文件的 `createInMemoryTeamEventBus()`
 *                     单节点部署、desktop、tests。
 *   Cross-process  —— `apps/server/src/infra/redis-team-event-bus.ts` 的
 *                     `createRedisTeamEventBus()`。
 *                     Redis pub/sub、单频道、at-most-once 投递。
 *
 * 跨节点 wake 的正确性 **不靠 bus 单独保证** —— pub/sub 是广播给所有订阅节点，
 * 朴素的 wake handler 会让每个节点都起一份 agent。两条 wake 路径
 * （`chatExecution.wake`、`team-execution.wakeMember`）都通过
 * `apps/server/src/lib/wake-lock.ts` 抢分布式锁，每个事件只选出一个节点真正执行，
 * 其他节点 silent skip。
 *
 * ⚠️ **当前覆盖面有缺口（follow-up）**：wake-lock 只裹住了 `wake` / `wakeMember`
 * 这两个 entry point，**没裹住** `chatExecution.execute()` / `submitToolOutput()`
 * 和 `team-execution.launchMember()`。这意味着多节点真上线后，下面这条 race
 * 仍然成立：
 *
 *   节点 A：用户 POST → `execute()` 跑 agent，活在本地 activeStreams
 *   bus 事件 fan-out → 节点 B
 *   节点 B：wake() 看到本地 activeStreams 空 → 抢 wakeLocker（空的）→ 拿到
 *           → 重复跑同一个 conv 的 agent
 *
 * 修法是把锁下沉到 `runAgentRoundForChat` / `runMemberStream` 入口，让所有
 * caller（execute / submitToolOutput / wake / launchMember）都走同一把锁。
 * 当前 PR 只做"准备"阶段，没改 execute / launchMember 的契约（UX 与抛错语义
 * 都会变），单独 follow-up PR 完成。**单节点部署本身不受影响**，因为没有跨进程 race。
 *
 * 这个抽象的范围：
 *   ✓ coordinator 的 task / member / message 状态迁移
 *   ✗ Team UI 更新流向 Lead 的 SSE writer
 *     （`team-execution.ts` 仍然直接调 `parentContext.writeTransient` —— 在 member
 *     还跑在 Lead 节点的前提下，这条路径就是设计成进程内的）
 *
 * 当 member 执行本身要跨进程（如 BullMQ workers）时，UI 更新路径需要自己的
 * forwarder（member emit → bus → Lead 侧 subscriber → writer）—— 那是另一个
 * 重构的事，本文件只是地基。
 */

import { EventEmitter } from "node:events";

import type { TeamChangeType } from "@zapvol/common";

export type { TeamChangeType };

export interface TeamChangeEvent {
  teamId: string;
  type: TeamChangeType;
  at: number;
  /**
   * Optional payload — populated only for event types that need routing
   * info downstream. Today's only consumer is team-wake-bridge, which uses
   * messageFrom/messageTo to decide whether a message_sent event wakes the
   * Lead, a specific member, or all members (for broadcasts). Future event
   * types can add their own fields here without breaking existing subscribers.
   */
  messageFrom?: string;
  /** memberId or "broadcast" */
  messageTo?: string;
  /** team_task.id (for task_* events) */
  taskId?: string;
  /** team_member.id (for member-targeted events) */
  memberId?: string;
}

export type TeamEventListener = (event: TeamChangeEvent) => void;

/** Unsubscribe callback returned by `subscribe` — call once to detach. */
export type TeamEventUnsubscribe = () => void;

export interface TeamEventBus {
  /** Publish a team event. Fire-and-forget — implementations may be sync or async. */
  emit(event: TeamChangeEvent): void | Promise<void>;
  /** Listen for events on a specific team. Returns an unsubscribe callback. */
  subscribe(teamId: string, listener: TeamEventListener): TeamEventUnsubscribe;
  /**
   * Listen for events on ALL teams. Used by team-wake-bridge to translate
   * team events into chat-execution wake calls without knowing team IDs
   * upfront. Returns an unsubscribe callback.
   *
   * Implementation note: receives the SAME event objects as `subscribe`,
   * just multiplexed across teams.
   */
  subscribeGlobal(listener: TeamEventListener): TeamEventUnsubscribe;
}

/** 内部用的 all-teams 多路复用频道名。 */
const GLOBAL_CHANNEL = "change:*";

/**
 * 基于 Node EventEmitter 的进程内 bus。
 * 适用于单节点部署：Lead 流 + member 流 + coordinator 都在同一个 V8 isolate 里
 * （目前 zapvol 的架构 —— 见 `team-execution.ts` 里 fire-and-forget 的
 * `void runMemberStream(...)`）。
 */
export function createInMemoryTeamEventBus(): TeamEventBus {
  const emitter = new EventEmitter();
  // 默认 10 个 listener 在 team 有几个订阅者后就会触发告警（waitForChange 在测试里
  // 可能挂一个 Lead listener + 若干诊断订阅者）。global subscriber（team-wake-bridge）
  // 也会再加一个，给所有 team 共享。统一调到 50，留足余量。
  emitter.setMaxListeners(50);

  return {
    emit(event) {
      emitter.emit(`change:${event.teamId}`, event);
      emitter.emit(GLOBAL_CHANNEL, event);
    },
    subscribe(teamId, listener) {
      const key = `change:${teamId}`;
      emitter.on(key, listener);
      return () => emitter.off(key, listener);
    },
    subscribeGlobal(listener) {
      emitter.on(GLOBAL_CHANNEL, listener);
      return () => emitter.off(GLOBAL_CHANNEL, listener);
    },
  };
}
