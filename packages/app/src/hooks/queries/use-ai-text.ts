import { useMutation } from "@tanstack/react-query";

import type { AITextRequest } from "@aibuddy/common";

import { useAITextClient } from "../../context/service-context";

export function useAIText() {
  const svc = useAITextClient();
  return useMutation({
    mutationFn: (data: AITextRequest) => svc.textAction(data),
  });
}
