import { useEffect, useState } from "react";

/**
 * One shared 60s interval drives every subscriber, so a chat with N relative-
 * time labels doesn't spawn N timers. The interval only exists while at least
 * one component is mounted.
 */
const subscribers = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;

function subscribe(cb: () => void): () => void {
  subscribers.add(cb);
  if (!timer) {
    timer = setInterval(() => {
      for (const fn of subscribers) fn();
    }, 60_000);
  }
  return () => {
    subscribers.delete(cb);
    if (subscribers.size === 0 && timer) {
      clearInterval(timer);
      timer = null;
    }
  };
}

/**
 * Re-renders the caller once a minute. Use to keep relative-time labels
 * ("5 minutes ago") fresh without each label owning its own timer.
 */
export function useNow(): void {
  const [, setTick] = useState(0);
  useEffect(() => subscribe(() => setTick((t) => t + 1)), []);
}
