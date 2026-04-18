import { useQuery } from "@tanstack/react-query";

import { useBrowserExtensionService } from "../../context/service-context";

export function useBrowserExtensionPairing() {
  const svc = useBrowserExtensionService();
  return useQuery({
    queryKey: ["browserExtension", "pairing"],
    queryFn: () => svc.getPairingToken(),
  });
}
