import { useQuery } from "@tanstack/react-query";

import { useAdminClient } from "@aibuddy/web-admin/context/admin-clients";

// ---------------------------------------------------------------------------
// Runtime monitoring
// ---------------------------------------------------------------------------

/**
 * Polls the runtime snapshot for the service-monitor page.
 *
 * `refetchInterval` is the page's refresh rate, not the data's freshness — the
 * server caches for ~2s, so polling faster only re-reads the same object. The
 * default is deliberately slower than that cache to keep the load floor low.
 *
 * `refetchIntervalInBackground` stays false: a forgotten open tab must not keep
 * polling forever, which is exactly how a monitoring page turns into a load source.
 */
export function useAdminMonitoring(options?: { refetchInterval?: number | false }) {
  const admin = useAdminClient();
  return useQuery({
    queryKey: ["admin", "monitoring"],
    queryFn: () => admin.getMonitoringSnapshot(),
    refetchInterval: options?.refetchInterval ?? 5_000,
    refetchIntervalInBackground: false,
    // Metrics are point-in-time; showing the previous poll while refetching keeps
    // the page from flashing empty every interval.
    placeholderData: (prev) => prev,
  });
}
