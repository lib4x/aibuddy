"use client";

import { createContext, useContext, type ComponentProps } from "react";
import { CircleDollarSign } from "lucide-react";
import { getUsage } from "tokenlens";

import { computeCost, type AggregatedUsage, type CostUsage, type ModelPricing } from "@aibuddy/common";

import { cn } from "@/lib/utils";

import { Button } from "../ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";
import { Progress } from "../ui/progress";

const PERCENT_MAX = 100;

type ModelId = string;

interface ContextSchema {
  usedTokens: number;
  maxTokens: number;
  usage?: AggregatedUsage;
  modelId?: ModelId;
  /** Our model pricing — authoritative when present; falls back to the tokenlens catalog (by modelId) otherwise. */
  pricing?: ModelPricing;
}

// Display currency lives in ONE place (no scattered "USD" literals). Amounts from computeCost are
// in the pricing's own denomination; default USD, but this is the single knob to change — future:
// a per-workspace / per-model currency setting. Locale `undefined` follows the user's locale.
const CURRENCY = "USD";
const formatMoney = (v: number) =>
  new Intl.NumberFormat(undefined, { style: "currency", currency: CURRENCY }).format(v);

/**
 * One cost path for every row/total. Prefers our own model pricing (single source of truth,
 * matches what admin configures); falls back to the tokenlens bundled catalog by modelId when
 * pricing isn't supplied. `part` carries only the categories that row cares about.
 */
function resolveCost(
  part: CostUsage,
  pricing: ModelPricing | undefined,
  modelId: string | undefined,
): number | undefined {
  // computeCost treats `inputTokens` as FRESH (no-cache) input; cache is priced separately.
  if (pricing) return computeCost(part, pricing).total;
  if (!modelId) return undefined;
  // tokenlens sums `input` + `cacheReads` additively (no subtraction), so `input` must be the
  // FRESH (non-cached) input — passing the cache-inclusive total here would bill cache-read twice.
  return getUsage({
    modelId,
    usage: { input: part.inputTokens ?? 0, output: part.outputTokens ?? 0, cacheReads: part.cacheReadTokens ?? 0 },
  }).costUSD?.totalUSD;
}

/** Total USD for a full usage record — decomposes total input into fresh + cache, then prices each. */
function usageCost(
  usage: AggregatedUsage | undefined,
  pricing: ModelPricing | undefined,
  modelId: string | undefined,
): number | undefined {
  if (!usage) return undefined;
  const cacheRead = usage.cachedInputTokens ?? 0;
  const cacheWrite = usage.cacheWriteTokens ?? 0;
  const freshInput = Math.max(0, (usage.inputTokens ?? 0) - cacheRead - cacheWrite);
  return resolveCost(
    {
      inputTokens: freshInput,
      outputTokens: usage.outputTokens,
      cacheReadTokens: cacheRead,
      cacheWriteTokens: cacheWrite,
    },
    pricing,
    modelId,
  );
}

const ContextContext = createContext<ContextSchema | null>(null);

const useContextValue = () => {
  const context = useContext(ContextContext);

  if (!context) {
    throw new Error("Context components must be used within Context");
  }

  return context;
};

export type ContextProps = ComponentProps<typeof Popover> & ContextSchema;

export const Context = ({ usedTokens, maxTokens, usage, modelId, pricing, ...props }: ContextProps) => (
  <ContextContext.Provider
    value={{
      usedTokens,
      maxTokens,
      usage,
      modelId,
      pricing,
    }}
  >
    {/* Click-driven: the breakdown is reference detail, not a hover peek —
        opening it should be a deliberate act, not a side effect of the cursor
        brushing past the header readout. */}
    <Popover {...props} />
  </ContextContext.Provider>
);

const ContextIcon = () => <CircleDollarSign className="size-4" />;

export type ContextTriggerProps = ComponentProps<typeof Button>;

const COMPACT_TOKENS = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

export const ContextTrigger = ({ children, ...props }: ContextTriggerProps) => {
  const { usedTokens, usage, pricing, modelId } = useContextValue();
  // The $ indicator shows the money figure: total cost when priceable, else the token count as a
  // fallback (older/unpriced models), else "—" when there's nothing yet. Token breakdown lives in hover.
  const cost = usageCost(usage, pricing, modelId);
  const label = cost !== undefined ? formatMoney(cost) : usedTokens > 0 ? COMPACT_TOKENS.format(usedTokens) : "—";
  return (
    <PopoverTrigger asChild>
      {children ?? (
        <Button type="button" variant="ghost" size="sm" className="h-8 cursor-pointer gap-1.5 px-2" {...props}>
          <ContextIcon />
          <span className="text-muted-foreground text-xs tabular-nums">{label}</span>
        </Button>
      )}
    </PopoverTrigger>
  );
};

export type ContextContentProps = ComponentProps<typeof PopoverContent>;

export const ContextContent = ({
  className,
  // 触发器坐落在 header 最右侧：默认 center 对齐会让弹层溢出视口右缘、被碰撞处理硬推到贴边。
  // 改为 end（右缘对齐触发器，触发器本身内缩于面板边）+ collisionPadding 兜底，留出呼吸。
  align = "end",
  sideOffset = 8,
  collisionPadding = 12,
  ...props
}: ContextContentProps) => (
  <PopoverContent
    align={align}
    sideOffset={sideOffset}
    collisionPadding={collisionPadding}
    className={cn("w-64 min-w-60 divide-y overflow-hidden p-0", className)}
    {...props}
  />
);

export type ContextContentHeaderProps = ComponentProps<"div">;

export const ContextContentHeader = ({ children, className, ...props }: ContextContentHeaderProps) => {
  const { usedTokens, maxTokens } = useContextValue();
  const usedPercent = usedTokens / maxTokens;
  const displayPct = new Intl.NumberFormat("en-US", {
    style: "percent",
    maximumFractionDigits: 1,
  }).format(usedPercent);
  const used = new Intl.NumberFormat("en-US", {
    notation: "compact",
  }).format(usedTokens);
  const total = new Intl.NumberFormat("en-US", {
    notation: "compact",
  }).format(maxTokens);

  return (
    <div className={cn("w-full space-y-2 p-3", className)} {...props}>
      {children ?? (
        <>
          <div className="flex items-center justify-between gap-3 text-xs">
            <p>{displayPct}</p>
            <p className="text-muted-foreground font-mono">
              {used} / {total}
            </p>
          </div>
          <div className="space-y-2">
            <Progress className="bg-muted" value={usedPercent * PERCENT_MAX} />
          </div>
        </>
      )}
    </div>
  );
};

export type ContextContentBodyProps = ComponentProps<"div">;

export const ContextContentBody = ({ children, className, ...props }: ContextContentBodyProps) => (
  // space-y-2：用量分行（Input/Output/Reasoning/Cache）之间留出行距，避免挤成一坨
  <div className={cn("w-full space-y-2 p-3", className)} {...props}>
    {children}
  </div>
);

export type ContextContentFooterProps = ComponentProps<"div">;

export const ContextContentFooter = ({ children, className, ...props }: ContextContentFooterProps) => {
  const { modelId, usage, pricing } = useContextValue();
  const totalCost = formatMoney(usageCost(usage, pricing, modelId) ?? 0);

  return (
    <div
      className={cn("bg-secondary flex w-full items-center justify-between gap-3 p-3 text-xs", className)}
      {...props}
    >
      {children ?? (
        <>
          <span className="text-muted-foreground">Total cost</span>
          <span className="font-medium tabular-nums">{totalCost}</span>
        </>
      )}
    </div>
  );
};

export type ContextInputUsageProps = ComponentProps<"div">;

export const ContextInputUsage = ({ className, children, ...props }: ContextInputUsageProps) => {
  const { usage, modelId, pricing } = useContextValue();
  // Fresh (non-cached) input — the portion billed at the input rate; cache is its own row.
  const cacheRead = usage?.cachedInputTokens ?? 0;
  const cacheWrite = usage?.cacheWriteTokens ?? 0;
  const freshInput = Math.max(0, (usage?.inputTokens ?? 0) - cacheRead - cacheWrite);

  if (children) {
    return children;
  }

  if (!freshInput) {
    return null;
  }

  const inputCostText = formatMoney(resolveCost({ inputTokens: freshInput }, pricing, modelId) ?? 0);

  return (
    <div className={cn("flex items-center justify-between text-xs", className)} {...props}>
      <span className="text-muted-foreground">Input</span>
      <TokensWithCost costText={inputCostText} tokens={freshInput} />
    </div>
  );
};

export type ContextOutputUsageProps = ComponentProps<"div">;

export const ContextOutputUsage = ({ className, children, ...props }: ContextOutputUsageProps) => {
  const { usage, modelId, pricing } = useContextValue();
  const outputTokens = usage?.outputTokens ?? 0;

  if (children) {
    return children;
  }

  if (!outputTokens) {
    return null;
  }

  const outputCostText = formatMoney(resolveCost({ outputTokens }, pricing, modelId) ?? 0);

  return (
    <div className={cn("flex items-center justify-between text-xs", className)} {...props}>
      <span className="text-muted-foreground">Output</span>
      <TokensWithCost costText={outputCostText} tokens={outputTokens} />
    </div>
  );
};

export type ContextReasoningUsageProps = ComponentProps<"div">;

export const ContextReasoningUsage = ({ className, children, ...props }: ContextReasoningUsageProps) => {
  const { usage, modelId, pricing } = useContextValue();
  const reasoningTokens = usage?.reasoningTokens ?? 0;

  if (children) {
    return children;
  }

  if (!reasoningTokens) {
    return null;
  }

  // Reasoning tokens are output-priced (they are a subset of output).
  const reasoningCostText = formatMoney(resolveCost({ outputTokens: reasoningTokens }, pricing, modelId) ?? 0);

  return (
    <div className={cn("flex items-center justify-between text-xs", className)} {...props}>
      <span className="text-muted-foreground">Reasoning</span>
      <TokensWithCost costText={reasoningCostText} tokens={reasoningTokens} />
    </div>
  );
};

export type ContextCacheUsageProps = ComponentProps<"div">;

export const ContextCacheUsage = ({ className, children, ...props }: ContextCacheUsageProps) => {
  const { usage, modelId, pricing } = useContextValue();
  const cacheRead = usage?.cachedInputTokens ?? 0;
  const cacheWrite = usage?.cacheWriteTokens ?? 0;
  const cacheTokens = cacheRead + cacheWrite;

  if (children) {
    return children;
  }

  if (!cacheTokens) {
    return null;
  }

  const cacheCostText = formatMoney(
    resolveCost({ cacheReadTokens: cacheRead, cacheWriteTokens: cacheWrite }, pricing, modelId) ?? 0,
  );

  return (
    <div className={cn("flex items-center justify-between text-xs", className)} {...props}>
      <span className="text-muted-foreground">Cache</span>
      <TokensWithCost costText={cacheCostText} tokens={cacheTokens} />
    </div>
  );
};

const TokensWithCost = ({ tokens, costText }: { tokens?: number; costText?: string }) => (
  <span>
    {tokens === undefined
      ? "—"
      : new Intl.NumberFormat("en-US", {
          notation: "compact",
        }).format(tokens)}
    {costText ? <span className="text-muted-foreground ml-2">• {costText}</span> : null}
  </span>
);
