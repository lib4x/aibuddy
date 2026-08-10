/**
 * RedisTeamEventBus —— `TeamEventBus` 的 Redis pub/sub 实现。
 *
 * 为什么用 pub/sub（而不是 BullMQ、Streams）：
 *   - TeamEventBus 的契约是 fire-and-forget、at-most-once、1 → N 广播。
 *   - BullMQ 的基本单位是"job + 单个 worker"，形状不对 —— 广播要 N 个订阅者各拿一份。
 *   - Streams 能买到 at-least-once + replay，但代价是 consumer-groups + ACK
 *     簿记；当前两个消费者（wake-bridge / state-broadcast）扛得住丢消息，
 *     不值得多付这份复杂度。未来需要时再切。
 *
 * 频道布局：单频道 `aibuddy:team-events` 承载所有事件，per-team 订阅者在 JS 端
 * 按 `teamId` 过滤。事件频率很低（coordinator 的状态迁移，不是高吞吐数据流），
 * 过滤开销可以忽略，运维面也比"一队一频道"小一档。
 *
 * 投递保证 —— at-most-once。订阅者在 publish 那一刻掉线就会错过事件。
 * 两个生产环境消费者各自有兜底：
 *   - wake-bridge：错过一个 `message_sent` 意味着某个 member 这次没自动唤醒，
 *     下一个事件来了会恢复。Lead 节点启动时的 reconcile 可以兜剩下的 gap
 *     （独立工作，本 PR 不做）。
 *   - state-broadcast：错过一次 UI 更新 → 前端重连时全量拉一次 team 状态，自愈。
 *
 * 跨节点的 wake 正确性 **不靠这个 bus** —— pub/sub 是"广播给所有节点"，光靠它
 * 会让每个节点都起一份 agent。真正的 single-owner 由 `chatExecution.wake` 和
 * `execution.wakeMember` 用的 wake-lock（`createRedisLocker(...)`）保证 ——
 * bus 负责送达事件，锁负责选出唯一执行者。
 */

import type Redis from "ioredis";

import type { TeamChangeEvent, TeamEventBus, TeamEventListener, TeamEventUnsubscribe } from "@aibuddy/backend";

import { createLogger } from "@/lib/logger";

const log = createLogger("redis-team-event-bus");

const CHANNEL = "aibuddy:team-events";

export interface RedisTeamEventBusOptions {
  /** Publisher 连接 —— 用于 PUBLISH。 */
  publisher: Redis;
  /**
   * Subscriber 连接 —— ioredis 要求 SUBSCRIBE 走独立连接，不能复用 publisher。
   * 复用 `getRedisClients()` 已经分配好的那对。
   */
  subscriber: Redis;
}

/**
 * 校验 parse 出来的 payload 是 TeamChangeEvent 形状。
 * pub/sub 是开放频道，万一有杂消息进来，防御性解析能保证下游 listener 不被炸穿。
 */
function asTeamChangeEvent(raw: unknown): TeamChangeEvent | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.teamId !== "string" || typeof obj.type !== "string" || typeof obj.at !== "number") return null;
  return obj as unknown as TeamChangeEvent;
}

export function createRedisTeamEventBus(options: RedisTeamEventBusOptions): TeamEventBus {
  const { publisher, subscriber } = options;

  /** teamId → per-team listener 集合。 */
  const teamListeners = new Map<string, Set<TeamEventListener>>();
  /** 想要收到所有 team 事件的 listener（wake-bridge / state-broadcast 都在这里）。 */
  const globalListeners = new Set<TeamEventListener>();

  let subscribed = false;
  let subscribePromise: Promise<void> | null = null;

  function dispatch(event: TeamChangeEvent): void {
    // 先派发给 global subscriber —— wake-bridge 和 state-broadcast 都挂在这里。
    for (const listener of globalListeners) {
      try {
        listener(event);
      } catch (err) {
        log.error("global_listener_threw", {
          teamId: event.teamId,
          type: event.type,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    const perTeam = teamListeners.get(event.teamId);
    if (!perTeam) return;
    for (const listener of perTeam) {
      try {
        listener(event);
      } catch (err) {
        log.error("listener_threw", {
          teamId: event.teamId,
          type: event.type,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  // message handler 提到外面，subscribe 失败时能配对 off 掉，不留 orphan listener。
  const messageHandler = (channel: string, payload: string): void => {
    if (channel !== CHANNEL) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(payload);
    } catch (err) {
      log.warn("bad_payload_json", { error: err instanceof Error ? err.message : String(err) });
      return;
    }
    const event = asTeamChangeEvent(parsed);
    if (!event) {
      log.warn("bad_payload_shape", { payload: payload.slice(0, 200) });
      return;
    }
    dispatch(event);
  };

  /**
   * 首次注册 listener 时才 SUBSCRIBE。整个进程共用同一个 message handler ——
   * 没有 UNSUBSCRIBE 路径，因为 bus 本身就是进程生命周期，而单频道订阅成本极低。
   *
   * 失败恢复：subscribe 抛错时清空 subscribePromise + off 掉 message listener，
   * 下次调用 ensureSubscribed 能重新尝试。否则一次 Redis 启动时的抖动会让 bus
   * 永久死掉 —— 本地 listener 看着挂上了但永远收不到 Redis 事件。
   */
  async function ensureSubscribed(): Promise<void> {
    if (subscribed) return;
    if (subscribePromise) {
      await subscribePromise;
      return;
    }

    const attempt = (async () => {
      subscriber.on("message", messageHandler);
      await subscriber.subscribe(CHANNEL);
      subscribed = true;
      log.info("subscribed", { channel: CHANNEL });
    })();

    subscribePromise = attempt;
    try {
      await attempt;
    } catch (err) {
      // 回滚到"未订阅"状态，允许下次调用重新尝试 ——
      // off listener + 清 subscribePromise 必须在赋值之后做，否则同步抛错路径
      // 会让 subscribePromise 留着 rejected promise，后续调用一律 re-throw。
      subscriber.off("message", messageHandler);
      subscribePromise = null;
      throw err;
    }
  }

  return {
    async emit(event: TeamChangeEvent): Promise<void> {
      try {
        await publisher.publish(CHANNEL, JSON.stringify(event));
      } catch (err) {
        log.error("publish_failed", {
          teamId: event.teamId,
          type: event.type,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    },
    subscribe(teamId: string, listener: TeamEventListener): TeamEventUnsubscribe {
      let bucket = teamListeners.get(teamId);
      if (!bucket) {
        bucket = new Set();
        teamListeners.set(teamId, bucket);
      }
      bucket.add(listener);

      void ensureSubscribed().catch((err) => {
        log.error("subscribe_init_failed", { teamId, error: err });
      });

      return () => {
        const set = teamListeners.get(teamId);
        if (!set) return;
        set.delete(listener);
        if (set.size === 0) teamListeners.delete(teamId);
      };
    },
    subscribeGlobal(listener: TeamEventListener): TeamEventUnsubscribe {
      globalListeners.add(listener);

      void ensureSubscribed().catch((err) => {
        log.error("subscribe_global_init_failed", { error: err });
      });

      return () => {
        globalListeners.delete(listener);
      };
    },
  };
}
