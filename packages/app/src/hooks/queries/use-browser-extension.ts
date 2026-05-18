import { useQuery } from "@tanstack/react-query";

import { useBrowserExtensionClient } from "../../context/service-context";

export function useBrowserExtensionPairing() {
  const svc = useBrowserExtensionClient();
  return useQuery({
    queryKey: ["browserExtension", "pairing"],
    queryFn: () => svc.getPairingToken(),
  });
}
