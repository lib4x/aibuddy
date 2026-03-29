import type { ReactNode } from "react";
import { CheckCheck, CheckCircle, ChevronRight, Clock, RefreshCcw, ShieldAlert, XCircle } from "lucide-react";

import type { ZapvolToolPart } from "@zapvol/common";

import { cn } from "@/lib/utils";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ToolStateColor {
  container: string;
  border: string;
  iconFg: string;
  text: string;
}

// ---------------------------------------------------------------------------
// Labels
// ---------------------------------------------------------------------------

export const TOOL_STATE_LABELS: Record<ZapvolToolPart["state"], string> = {
  "input-streaming": "Running",
  "input-available": "Pending",
  "approval-requested": "Awaiting Approval",
  "approval-responded": "Responded",
  "output-available": "Completed",
  "output-error": "Error",
  "output-denied": "Denied",
};

export const TOOL_STATE_LABELS_ZH: Record<ZapvolToolPart["state"], string> = {
  "input-streaming": "输入中",
  "input-available": "等待执行",
  "approval-requested": "等待审批",
  "approval-responded": "已审批",
  "output-available": "已完成",
  "output-error": "执行失败",
  "output-denied": "已拒绝",
};

// ---------------------------------------------------------------------------
// Colors (for ToolInline)
// ---------------------------------------------------------------------------

export const TOOL_STATE_COLORS: Record<ZapvolToolPart["state"], ToolStateColor> = {
  "input-streaming": {
    container: "bg-primary/[0.03] animate-pulse",
    border: "!border-primary/40",
    iconFg: "text-primary/60",
    text: "text-primary/60",
  },
  "input-available": {
    container: "bg-primary/[0.03]",
    border: "!border-primary/30",
    iconFg: "text-primary/60",
    text: "text-primary/60",
  },
  "approval-requested": {
    container: "bg-warning/5",
    border: "!border-warning/50",
    iconFg: "text-warning",
    text: "text-warning",
  },
  "approval-responded": {
    container: "bg-primary/[0.03]",
    border: "!border-primary/30",
    iconFg: "text-primary",
    text: "text-primary",
  },
  "output-available": {
    container: "bg-muted/40",
    border: "!border-border",
    iconFg: "text-muted-foreground",
    text: "text-muted-foreground",
  },
  "output-error": {
    container: "bg-destructive/10",
    border: "!border-destructive/40",
    iconFg: "text-destructive",
    text: "text-destructive",
  },
  "output-denied": {
    container: "bg-warning/5",
    border: "!border-warning/40",
    iconFg: "text-warning",
    text: "text-warning",
  },
};

// ---------------------------------------------------------------------------
// Icons (for ToolView badge)
// ---------------------------------------------------------------------------

export const TOOL_STATE_ICONS: Record<ZapvolToolPart["state"], ReactNode> = {
  "input-streaming": null,
  "input-available": <Clock className="text-muted-foreground size-4" />,
  "approval-requested": <ShieldAlert className="text-warning size-4" />,
  "approval-responded": <CheckCircle className="text-primary size-4" />,
  "output-available": <CheckCircle className="text-success size-4" />,
  "output-error": <XCircle className="text-destructive size-4" />,
  "output-denied": <XCircle className="text-warning size-4" />,
};

// ---------------------------------------------------------------------------
// Pill indicators (for ToolPill right side, depends on isSelected)
// ---------------------------------------------------------------------------

const DefaultIndicator = ({ isSelected }: { isSelected?: boolean }) => (
  <ChevronRight
    className={cn(
      "size-3 shrink-0 transition-transform",
      isSelected ? "text-primary" : "text-muted-foreground/40",
      isSelected && "translate-x-0.5",
    )}
  />
);

//
export const TOOL_STATE_INLINE_INDICATORS: Record<
  ZapvolToolPart["state"],
  (props: { isSelected?: boolean }) => ReactNode
> = {
  "input-streaming": () => <RefreshCcw className="text-muted-foreground size-3 shrink-0 animate-spin" />,
  "input-available": DefaultIndicator,
  "approval-requested": () => (
    <div className="bg-warning/10 text-warning flex size-4 shrink-0 items-center justify-center rounded-full">
      <ShieldAlert className="size-2.5" />
    </div>
  ),
  "approval-responded": () => (
    <div className="bg-primary/10 text-primary flex size-4 shrink-0 items-center justify-center rounded-full">
      <CheckCheck className="size-2.5" />
    </div>
  ),
  "output-available": DefaultIndicator,
  "output-error": () => (
    <div className="bg-destructive/15 text-destructive flex size-4 shrink-0 items-center justify-center rounded-full">
      <XCircle className="size-2.5" />
    </div>
  ),
  "output-denied": () => (
    <div className="bg-warning/10 text-warning flex size-4 shrink-0 items-center justify-center rounded-full">
      <XCircle className="size-2.5" />
    </div>
  ),
};
