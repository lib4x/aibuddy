"use client";

import * as React from "react";
import * as SheetPrimitive from "@radix-ui/react-dialog";
import { XCircle } from "lucide-react";

import { cn } from "@/lib/utils";

function Sheet({ ...props }: React.ComponentProps<typeof SheetPrimitive.Root>) {
  return <SheetPrimitive.Root data-slot="sheet" {...props} />;
}

function SheetTrigger({ ...props }: React.ComponentProps<typeof SheetPrimitive.Trigger>) {
  return <SheetPrimitive.Trigger data-slot="sheet-trigger" {...props} />;
}

function SheetClose({ ...props }: React.ComponentProps<typeof SheetPrimitive.Close>) {
  return <SheetPrimitive.Close data-slot="sheet-close" {...props} />;
}

function SheetPortal({ ...props }: React.ComponentProps<typeof SheetPrimitive.Portal>) {
  return <SheetPrimitive.Portal data-slot="sheet-portal" {...props} />;
}

function SheetOverlay({ className, ...props }: React.ComponentProps<typeof SheetPrimitive.Overlay>) {
  return (
    <SheetPrimitive.Overlay
      data-slot="sheet-overlay"
      className={cn(
        "data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed inset-0 z-50 bg-black/50",
        className,
      )}
      {...props}
    />
  );
}

function SheetContent({
  className,
  children,
  side = "right",
  variant = "default",
  hideOverlay = false,
  onOpenAutoFocus,
  onCloseAutoFocus,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Content> & {
  side?: "top" | "right" | "bottom" | "left";
  /** Detached, inset detail surface. Navigation drawers keep the default edge-aligned variant. */
  variant?: "default" | "island";
  /**
   * When true, skip the dark `SheetOverlay` backdrop. Pair with
   * `<Sheet modal={false}>` to get a non-blocking floating panel where the
   * page underneath stays visible and interactive (clicking outside still
   * closes via Radix's `onPointerDownOutside`).
   */
  hideOverlay?: boolean;
}) {
  const returnFocus = React.useRef<HTMLElement | null>(null);
  return (
    <SheetPortal>
      {!hideOverlay && <SheetOverlay className={variant === "island" ? "bg-black/25 dark:bg-black/40" : undefined} />}
      <SheetPrimitive.Content
        data-slot="sheet-content"
        data-variant={variant}
        onOpenAutoFocus={(event) => {
          if (variant === "island")
            returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
          onOpenAutoFocus?.(event);
        }}
        onCloseAutoFocus={(event) => {
          onCloseAutoFocus?.(event);
          if (variant === "island" && !event.defaultPrevented && returnFocus.current?.isConnected) {
            event.preventDefault();
            returnFocus.current.focus({ preventScroll: true });
          }
        }}
        className={cn(
          "bg-popover text-popover-foreground data-[state=open]:animate-in data-[state=closed]:animate-out fixed z-50 flex flex-col gap-4 shadow-lg transition ease-in-out data-[state=closed]:duration-300 data-[state=open]:duration-500",
          variant === "island" &&
            "border-border/70 gap-0 overflow-hidden rounded-xl border shadow-xl data-[state=closed]:duration-150 data-[state=open]:duration-200 motion-reduce:animate-none motion-reduce:transition-none",
          (side === "right" || side === "left") &&
            (variant === "island"
              ? "inset-y-2 h-auto max-h-[calc(100dvh-1rem)] w-[calc(100%-1rem)] sm:inset-y-3 sm:max-h-[calc(100dvh-1.5rem)] sm:w-[calc(100%-1.5rem)] sm:max-w-xl"
              : "inset-y-0 h-full w-3/4 sm:max-w-sm"),
          side === "right" && "data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right",
          side === "right" && (variant === "island" ? "right-2 sm:right-3" : "right-0 border-l"),
          side === "left" && "data-[state=closed]:slide-out-to-left data-[state=open]:slide-in-from-left",
          side === "left" && (variant === "island" ? "left-2 sm:left-3" : "left-0 border-r"),
          (side === "top" || side === "bottom") &&
            (variant === "island"
              ? "inset-x-2 h-auto max-h-[calc(100dvh-1rem)] sm:inset-x-3 sm:max-h-[calc(100dvh-1.5rem)]"
              : "inset-x-0 h-auto"),
          side === "top" && "data-[state=closed]:slide-out-to-top data-[state=open]:slide-in-from-top",
          side === "top" && (variant === "island" ? "top-2 sm:top-3" : "top-0 border-b"),
          side === "bottom" && "data-[state=closed]:slide-out-to-bottom data-[state=open]:slide-in-from-bottom",
          side === "bottom" && (variant === "island" ? "bottom-2 sm:bottom-3" : "bottom-0 border-t"),
          className,
        )}
        {...props}
      >
        {children}
        <SheetPrimitive.Close
          className={cn(
            "ring-offset-background focus:ring-ring data-[state=open]:bg-secondary absolute top-4 right-4 rounded-xs opacity-70 transition-opacity hover:opacity-100 focus:ring-2 focus:ring-offset-2 focus:outline-hidden disabled:pointer-events-none",
            variant === "island" && "hover:bg-muted top-3 right-3 flex size-8 items-center justify-center rounded-md",
          )}
        >
          <XCircle className="size-4" />
          <span className="sr-only">Close</span>
        </SheetPrimitive.Close>
      </SheetPrimitive.Content>
    </SheetPortal>
  );
}

function SheetHeader({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="sheet-header" className={cn("flex shrink-0 flex-col gap-1.5 p-4", className)} {...props} />;
}

function SheetFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div data-slot="sheet-footer" className={cn("mt-auto flex shrink-0 flex-col gap-2 p-4", className)} {...props} />
  );
}

function SheetTitle({ className, ...props }: React.ComponentProps<typeof SheetPrimitive.Title>) {
  return (
    <SheetPrimitive.Title
      data-slot="sheet-title"
      className={cn("text-foreground font-semibold", className)}
      {...props}
    />
  );
}

function SheetDescription({ className, ...props }: React.ComponentProps<typeof SheetPrimitive.Description>) {
  return (
    <SheetPrimitive.Description
      data-slot="sheet-description"
      className={cn("text-muted-foreground text-sm", className)}
      {...props}
    />
  );
}

export { Sheet, SheetTrigger, SheetClose, SheetContent, SheetHeader, SheetFooter, SheetTitle, SheetDescription };
