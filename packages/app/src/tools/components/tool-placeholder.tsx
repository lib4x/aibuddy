"use client";

import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/**
 * Unified missing-data placeholders for tool cards.
 *
 * One convention across every ingestion / read card so that a data-rich call and a
 * data-sparse call render as the SAME shape — sufficient fills the slot, insufficient
 * fills the same slot with one of these. The operator can always tell "empty vs
 * running vs errored" at a glance, and a sparse card never collapses into a broken
 * half-height blob. Error state stays with `ToolErrorEmpty` (tool-view.tsx); these
 * cover the other four cases.
 *
 *   <Dash/>            — a missing scalar field (keeps the slot, no reflow)
 *   <EmptyBlock/>      — a whole optional section with no data (one dashed line)
 *   <ExhaustedTag/>    — tried the public web, found nothing (DataStatus public_exhausted)
 *   <SkeletonLines/>   — output hasn't streamed in yet
 */

/** Inline em-dash for a missing scalar field — the slot stays, nothing jumps. */
export function Dash() {
  return <span className="text-muted-foreground/50">—</span>;
}

/** A whole optional section that has no data — one dashed muted line, never a blank gap. */
export function EmptyBlock({ children, icon }: { children: ReactNode; icon?: ReactNode }) {
  return (
    <div className="border-border text-muted-foreground flex items-center gap-2 rounded-md border border-dashed px-2.5 py-1.5 text-xs">
      {icon ? <span className="text-muted-foreground/60 shrink-0">{icon}</span> : null}
      <span className="min-w-0">{children}</span>
    </div>
  );
}

/** "Public web exhausted" — a warning pill mirroring the `public_exhausted` DataStatus. */
export function ExhaustedTag({ children }: { children: ReactNode }) {
  return <span className="text-warning bg-warning/10 text-2xs rounded-full px-2 py-0.5 font-medium">{children}</span>;
}

/** Streaming skeleton — bar lines while the tool output hasn't arrived. Respects reduce-motion. */
export function SkeletonLines({ lines = 2, className }: { lines?: number; className?: string }) {
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      {Array.from({ length: lines }).map((_, i) => (
        <span
          key={i}
          className="bg-muted h-2 animate-pulse rounded-full motion-reduce:animate-none"
          style={{ width: i === lines - 1 && lines > 1 ? "60%" : "100%" }}
        />
      ))}
    </div>
  );
}
