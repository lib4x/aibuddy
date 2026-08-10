import { useMemo } from "react";

import { useTaskEvents } from "../../hooks/use-task-events";
import type { TaskEvent } from "../../runtime-protocol";

export default function App() {
  const events = useTaskEvents();
  const currentTaskId = useMemo(() => {
    for (let i = events.length - 1; i >= 0; i--) {
      if (events[i].type === "task_started") return events[i].taskId;
    }
    return null;
  }, [events]);

  const currentEvents = useMemo(() => {
    if (!currentTaskId) return [];
    return events.filter((e) => e.taskId === currentTaskId);
  }, [events, currentTaskId]);

  const status = useMemo(() => deriveStatus(currentEvents), [currentEvents]);

  return (
    <div className="flex min-h-screen flex-col bg-white font-sans text-sm">
      <Header />
      {!currentTaskId ? <EmptyState /> : <TaskTimeline events={currentEvents} status={status} taskId={currentTaskId} />}
    </div>
  );
}

function Header() {
  return (
    <header className="flex items-center gap-3 border-b border-gray-100 bg-white px-4 py-3">
      <img src="/aibuddy.svg" alt="" aria-hidden className="size-6 shrink-0" />
      <div className="flex flex-col">
        <span className="text-sm font-semibold">Aibuddy Task</span>
        <span className="text-[10px] text-gray-500">live summary — main app has the full execution</span>
      </div>
    </header>
  );
}

function EmptyState() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-xs text-gray-500">
      <p>No task in flight.</p>
      <p>Click the Aibuddy ball on a trusted page, or press ⌘/Ctrl+K, to start one.</p>
    </div>
  );
}

function TaskTimeline({ events, status, taskId }: { events: TaskEvent[]; status: TaskStatus; taskId: string }) {
  return (
    <div className="flex flex-1 flex-col gap-3 p-4">
      <div className="flex items-center gap-2">
        <StatusPill status={status} />
        <span className="truncate font-mono text-[10px] text-gray-400" title={taskId}>
          {taskId.slice(0, 8)}
        </span>
      </div>
      <ol className="flex flex-col gap-2">
        {events.map((event, i) => (
          <li key={i} className="rounded border border-gray-200 bg-white p-2 text-xs">
            <TimelineRow event={event} />
          </li>
        ))}
      </ol>
    </div>
  );
}

type TaskStatus = "running" | "completed" | "failed";

function deriveStatus(events: TaskEvent[]): TaskStatus {
  for (let i = events.length - 1; i >= 0; i--) {
    if (events[i].type === "task_completed") return "completed";
    if (events[i].type === "task_failed") return "failed";
  }
  return "running";
}

function StatusPill({ status }: { status: TaskStatus }) {
  const color =
    status === "running"
      ? "bg-amber-100 text-amber-800"
      : status === "completed"
        ? "bg-emerald-100 text-emerald-800"
        : "bg-red-100 text-red-800";
  const label = status === "running" ? "Running" : status === "completed" ? "Completed" : "Failed";
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${color}`}>
      <span className="inline-block size-1.5 rounded-full bg-current" aria-hidden />
      {label}
    </span>
  );
}

function TimelineRow({ event }: { event: TaskEvent }) {
  switch (event.type) {
    case "task_started":
      return <span className="text-gray-700">Task started</span>;
    case "task_milestone":
      return (
        <div className="flex flex-col gap-0.5">
          <div className="flex items-center gap-2">
            <span className={`font-mono ${event.ok ? "text-emerald-700" : "text-red-700"}`}>{event.actionType}</span>
            {event.domain ? <span className="text-gray-500">· {event.domain}</span> : null}
          </div>
          {event.message ? <div className="text-[11px] text-gray-600">{event.message}</div> : null}
        </div>
      );
    case "task_completed":
      return (
        <div className="flex flex-col gap-0.5">
          <span className="font-medium text-emerald-800">Completed</span>
          {event.summary ? <span className="text-[11px] text-gray-600">{event.summary}</span> : null}
        </div>
      );
    case "task_failed":
      return (
        <div className="flex flex-col gap-0.5">
          <span className="font-medium text-red-800">Failed ({event.error.code})</span>
          <span className="text-[11px] text-gray-600">{event.error.message}</span>
        </div>
      );
  }
}
