import { useQuery, useQueryClient } from "@tanstack/react-query";

import type { StudioDocument } from "@aibuddy/common";
import { useAdminClient } from "@aibuddy/web-admin/context/admin-clients";
import type { AdminClient } from "@aibuddy/web-admin/contracts/admin.contract";

export function useStudioDocument(id: string) {
  const admin = useAdminClient();
  return useQuery({ queryKey: ["studio", id], queryFn: () => admin.getStudio(id) });
}

export function useStudioActions() {
  const admin = useAdminClient();
  const cache = useQueryClient();
  function remember(document: StudioDocument) {
    cache.setQueryData(["studio", document.agentId], document);
    void cache.invalidateQueries({ queryKey: ["agent"] });
    return document;
  }
  return {
    load: (id: string) => admin.getStudio(id),
    save: async (...args: Parameters<AdminClient["saveStudio"]>) => remember(await admin.saveStudio(...args)),
    preview: async (...args: Parameters<AdminClient["previewStudio"]>) => {
      const result = await admin.previewStudio(...args);
      remember(result.document);
      return result;
    },
    review: async (...args: Parameters<AdminClient["reviewStudio"]>) => remember(await admin.reviewStudio(...args)),
    publish: async (...args: Parameters<AdminClient["publishStudio"]>) => remember(await admin.publishStudio(...args)),
  };
}
