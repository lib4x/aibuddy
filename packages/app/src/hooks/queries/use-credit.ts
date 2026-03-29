import { useQuery } from "@tanstack/react-query";

import { useCreditService } from "../../context/service-context";

export function useCreditBalance() {
  const credit = useCreditService();
  return useQuery({
    queryKey: ["credit", "balance"],
    queryFn: () => credit.getBalance(),
  });
}

export function useCreditHistory(limit?: number) {
  const credit = useCreditService();
  return useQuery({
    queryKey: ["credit", "history", limit],
    queryFn: () => credit.getHistory(limit),
  });
}

export function useSubscription() {
  const credit = useCreditService();
  return useQuery({
    queryKey: ["credit", "subscription"],
    queryFn: () => credit.getSubscription(),
    staleTime: 1000 * 60 * 5,
  });
}
