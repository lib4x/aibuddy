"use client";

import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

/* -------------------------------- Context -------------------------------- */

type TimelineContextValue = {
  variant: "filled" | "outlined";
};

const TimelineContext = React.createContext<TimelineContextValue>({
  variant: "filled",
});

function useTimelineContext() {
  return React.useContext(TimelineContext);
}

/* -------------------------------- Timeline ------------------------------- */

function Timeline({
  className,
  variant = "filled",
  children,
  ...props
}: React.ComponentProps<"ol"> & {
  variant?: "filled" | "outlined";
}) {
  return (
    <TimelineContext value={{ variant }}>
      <ol data-slot="timeline" className={cn("flex flex-col", className)} {...props}>
        {children}
      </ol>
    </TimelineContext>
  );
}

/* ----------------------------- TimelineItem ------------------------------ */

function TimelineItem({ className, children, ...props }: React.ComponentProps<"li">) {
  return (
    <li
      data-slot="timeline-item"
      className={cn("group/timeline-item relative flex gap-3 pb-6 last:pb-0", className)}
      {...props}
    >
      {children}
    </li>
  );
}

/* ----------------------------- TimelineConnector ------------------------- */

function TimelineConnector({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="timeline-connector"
      className={cn(
        "bg-border -translate-x-px/2 absolute top-(--timeline-dot-size,0.75rem) bottom-0 left-[calc(var(--timeline-dot-size,0.75rem)/2)] w-px",
        "group-last/timeline-item:hidden",
        className,
      )}
      {...props}
    />
  );
}

/* ----------------------------- TimelineDot ------------------------------- */

const timelineDotVariants = cva(
  "relative z-10 flex shrink-0 items-center justify-center rounded-full size-(--timeline-dot-size,0.75rem)",
  {
    variants: {
      variant: {
        filled: "bg-primary",
        outlined: "border-2 border-primary bg-background",
      },
      color: {
        default: "",
        destructive: "",
        success: "",
        warning: "",
        muted: "",
      },
    },
    compoundVariants: [
      // filled colors
      { variant: "filled", color: "default", className: "bg-primary" },
      { variant: "filled", color: "destructive", className: "bg-destructive" },
      { variant: "filled", color: "success", className: "bg-emerald-500 dark:bg-emerald-400" },
      { variant: "filled", color: "warning", className: "bg-amber-500 dark:bg-amber-400" },
      { variant: "filled", color: "muted", className: "bg-muted-foreground/40" },
      // outlined colors
      { variant: "outlined", color: "default", className: "border-primary" },
      { variant: "outlined", color: "destructive", className: "border-destructive" },
      { variant: "outlined", color: "success", className: "border-emerald-500 dark:border-emerald-400" },
      { variant: "outlined", color: "warning", className: "border-amber-500 dark:border-amber-400" },
      { variant: "outlined", color: "muted", className: "border-muted-foreground/40" },
    ],
    defaultVariants: {
      variant: "filled",
      color: "default",
    },
  },
);

type TimelineDotProps = React.ComponentProps<"div"> &
  VariantProps<typeof timelineDotVariants> & {
    ping?: boolean;
  };

function TimelineDot({ className, variant, color = "default", ping, children, ...props }: TimelineDotProps) {
  const ctx = useTimelineContext();
  const resolvedVariant = variant ?? ctx.variant;

  return (
    <div
      data-slot="timeline-dot"
      className={cn(timelineDotVariants({ variant: resolvedVariant, color }), className)}
      {...props}
    >
      {ping && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-inherit opacity-75" />}
      {children}
    </div>
  );
}

/* ----------------------------- TimelineContent --------------------------- */

function TimelineContent({ className, children, ...props }: React.ComponentProps<"div">) {
  return (
    <div data-slot="timeline-content" className={cn("flex-1 pt-px pb-1", className)} {...props}>
      {children}
    </div>
  );
}

/* ----------------------------- TimelineTitle ----------------------------- */

function TimelineTitle({ className, children, ...props }: React.ComponentProps<"h3">) {
  return (
    <h3
      data-slot="timeline-title"
      className={cn("text-foreground text-sm leading-none font-medium", className)}
      {...props}
    >
      {children}
    </h3>
  );
}

/* ----------------------------- TimelineDescription ----------------------- */

function TimelineDescription({ className, children, ...props }: React.ComponentProps<"p">) {
  return (
    <p data-slot="timeline-description" className={cn("text-muted-foreground mt-1 text-xs", className)} {...props}>
      {children}
    </p>
  );
}

/* ----------------------------- TimelineHeader ---------------------------- */

function TimelineHeader({ className, children, ...props }: React.ComponentProps<"div">) {
  return (
    <div data-slot="timeline-header" className={cn("flex items-center gap-2", className)} {...props}>
      {children}
    </div>
  );
}

/* -------------------------------- Exports -------------------------------- */

export {
  Timeline,
  TimelineItem,
  TimelineConnector,
  TimelineDot,
  timelineDotVariants,
  TimelineContent,
  TimelineTitle,
  TimelineDescription,
  TimelineHeader,
};
