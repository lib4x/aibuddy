import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";

import { useTeamClient } from "../../context/service-context";
import { useTeamActions } from "../../stores/team-store";
import { applyTeamSnapshotToStore } from "../use-team-hydration";

// A team's history is immutable once settled; even active teams are re-driven live via WS, so the
// snapshot only needs a cold-open pull. 5 min keeps re-opens instant without staleness that matters.
const SNAPSHOT_STALE_MS = 5 * 60 * 1000;

/**
 * Row-driven team snapshot (cold-open). React Query fetches `getSnapshot(teamId)` — cached +
 * deduped by teamId, so N member rows of the same team share ONE request — and applies the result
 * into the store so the workspace panel resolves too. Callers also read the returned `data`
 * directly (via `resolveMemberFromSnapshot`) to render immediately, independent of store timing.
 *
 * `enabled` gates the fetch: pass false for members already resolvable from the live store, so an
 * actively-streaming team is never re-pulled over its live WS feed.
 */
export function useTeamSnapshot(teamId: string | undefined, enabled: boolean) {
  const teamClient = useTeamClient();
  const { updateTeam, addTask, replaceMemberParts } = useTeamActions();

  const query = useQuery({
    queryKey: ["team", "snapshot", teamId],
    queryFn: () => teamClient.getSnapshot(teamId as string),
    enabled: Boolean(teamId) && enabled,
    staleTime: SNAPSHOT_STALE_MS,
  });

  useEffect(() => {
    if (teamId && query.data) {
      applyTeamSnapshotToStore(teamId, query.data, { updateTeam, addTask, replaceMemberParts });
    }
  }, [teamId, query.data, updateTeam, addTask, replaceMemberParts]);

  return query;
}
