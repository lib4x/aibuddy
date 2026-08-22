import type { DeliverablesClient } from "@aibuddy/app";

/**
 * Desktop deliverables client — delegates the 3 JSON methods to the loopback
 * HTTP module (`api.deliverables`), whose `/api/deliverables/*` route is mounted
 * over the local file storage. `rawObjectUrl` stays on IPC because the api module
 * fetches `/api/deliverables/:id/raw` with a RELATIVE URL (it bypasses the
 * baseURL-aware `request()` helper), which wouldn't reach the loopback — the IPC
 * path returns base64 and rebuilds the blob object URL here.
 */
export function createDeliverablesClient(api: DeliverablesClient): DeliverablesClient {
  return {
    list: api.list,
    listDeliveries: api.listDeliveries,
    readContent: api.readContent,

    // Main process returns base64 (IPC-safe); rebuild a blob object URL here.
    rawObjectUrl: async (id: string): Promise<string> => {
      const { base64, mediaType } = await window.electron.invoke("deliverables:raw", id);
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const blob = new Blob([bytes], { type: mediaType ?? "application/octet-stream" });
      return URL.createObjectURL(blob);
    },
  };
}
