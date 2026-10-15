export function TaskRunningIcon({ label }: { label?: string }) {
  return (
    <span
      className="text-primary inline-flex size-4 shrink-0 items-center justify-center"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <span className="motion-safe:animate-heartbeat size-2 rounded-full bg-current" />
    </span>
  );
}
