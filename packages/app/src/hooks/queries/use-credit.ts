import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { useCreditClient } from "../../context/service-context";

export function useCreditBalance() {
  const credit = useCreditClient();
  return useQuery({
    queryKey: ["credit", "balance"],
    queryFn: () => credit.getBalance(),
  });
}

export function useCreditSummary() {
  const credit = useCreditClient();
  return useQuery({
    queryKey: ["credit", "summary"],
    queryFn: () => credit.getSummary(),
  });
}

/** Page-based ledger history — the complete, auditable consumption record. */
export function useCreditHistory(page: number, pageSize: number) {
  const credit = useCreditClient();
  return useQuery({
    queryKey: ["credit", "history", page, pageSize],
    queryFn: () => credit.getHistory(page, pageSize),
    // Keep the current page visible while the next one loads (no flash to skeleton).
    placeholderData: keepPreviousData,
  });
}

export function useSubscription() {
  const credit = useCreditClient();
  return useQuery({
    queryKey: ["credit", "subscription"],
    queryFn: () => credit.getSubscription(),
    staleTime: 1000 * 60 * 5,
  });
}

export function useUsageSummary() {
  const credit = useCreditClient();
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return useQuery({
    queryKey: ["usage", "summary", tz],
    queryFn: () => credit.getUsageSummary({ tz }),
    staleTime: 1000 * 60 * 5,
  });
}
