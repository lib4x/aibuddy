import { useMutation } from "@tanstack/react-query";

import type { AITextRequest } from "@zapvol/common";

import { useAITextService } from "../../context/service-context";

export function useAIText() {
  const svc = useAITextService();
  return useMutation({
    mutationFn: (data: AITextRequest) => svc.textAction(data),
  });
}
