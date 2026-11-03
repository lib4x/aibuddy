import { useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { TurnstileWidget } from "@/components/turnstile";
import { useAuthClient } from "@/context/service-context";

export function useTurnstile() {
  const auth = useAuthClient();
  const [token, setToken] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const config = useQuery({
    queryKey: ["auth", "turnstile-config"],
    queryFn: () => auth.getTurnstileConfig!(),
    enabled: !!auth.getTurnstileConfig,
    staleTime: 0,
    retry: 1,
  });
  return {
    token,
    ready: !auth.getTurnstileConfig || (config.isSuccess && (!config.data.siteKey || !!token)),
    reset: () => {
      setToken(undefined);
      setAttempt((value) => value + 1);
    },
    widget: auth.getTurnstileConfig ? (
      <TurnstileWidget
        key={attempt}
        siteKey={config.data?.siteKey}
        configError={config.isError}
        onToken={setToken}
        onRetry={() => {
          void config.refetch();
          setAttempt((value) => value + 1);
        }}
      />
    ) : null,
  };
}
