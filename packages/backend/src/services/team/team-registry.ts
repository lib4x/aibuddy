/**
 * Team services registry — process-wide singleton lookup for the team feature.
 *
 * Why a registry instead of injecting instances into ZapvolContext:
 * - `coordinator` and `execution` are stateless wrappers around the DB repo and
 *   AbortController bookkeeping; one instance per server process is correct.
 * - Threading them through every per-task ZapvolContext mixes process-wide
 *   singletons with per-call identity (taskId / userId / memberId), which is
 *   the wrong cohesion.
 * - Tools that need the services look them up by name at the call site, the
 *   same way `createAgent` is imported as a module-level function.
 *
 * Lifecycle:
 * - Server: register once during startup (or lazily on first task that enables
 *   the team tool — see `apps/server/src/services/team-wiring.ts`).
 * - Desktop: never registers (no team feature on desktop today). team.tool.ts
 *   only runs if "team" is in the tier's allowed toolKeys, which desktop
 *   doesn't grant — so `teamServicesRegistry.get()` is never invoked there.
 */

import type { Logger } from "../../logger";
import type { TeamCoordinator } from "./team-coordinator";
import type { TeamEventBus } from "./team-event-bus";
import type { TeamExecutionCallback } from "./team-execution";

export interface TeamServices {
  coordinator: TeamCoordinator;
  execution: TeamExecutionCallback;
  /**
   * Event bus — exposed so out-of-band consumers (team-wake-bridge,
   * future analytics / WS forwarders) can subscribe to global team events
   * without going through the coordinator's per-team API.
   */
  bus: TeamEventBus;
  /**
   * Shared logger — tools and other consumers that don't get a logger
   * injected can log against the same channel the coordinator uses,
   * keeping team-related events on one logical stream.
   */
  log: Logger;
}

function createTeamServicesRegistry() {
  let teamServices: TeamServices | null = null;

  return {
    /**
     * Register the process-wide team services. Idempotent — safe to call from
     * lazy paths (e.g. team-wiring.ts on first task that enables the team tool).
     */
    register(services: TeamServices): void {
      teamServices = services;
    },

    /**
     * Look up the registered team services. Throws if the team feature was used
     * before registration — should never happen in practice because team-wiring
     * runs before the agent stream starts on any path that enables team tools.
     */
    get(): TeamServices {
      if (!teamServices) {
        throw new Error(
          "Team services not registered. The team feature requires teamServicesRegistry.register() to be called before any team tool runs.",
        );
      }
      return teamServices;
    },

    /** Non-throwing check — lets wiring code skip re-building the services. */
    has(): boolean {
      return teamServices !== null;
    },
  };
}

export const teamServicesRegistry = createTeamServicesRegistry();
