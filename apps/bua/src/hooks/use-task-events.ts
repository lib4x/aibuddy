import { useEffect, useState } from "react";

import { useBridgeService } from "../context/bridge-context";
import type { TaskEvent } from "../runtime-protocol";

export function useTaskEvents(): TaskEvent[] {
  const svc = useBridgeService();
  const [events, setEvents] = useState<TaskEvent[]>([]);

  useEffect(() => {
    let active = true;
    void svc.listTaskEvents().then((initial) => {
      if (active) setEvents(initial);
    });
    const unsub = svc.subscribeTaskEvents((evt) => {
      if (active) setEvents((prev) => [...prev, evt]);
    });
    return () => {
      active = false;
      unsub();
    };
  }, [svc]);

  return events;
}
