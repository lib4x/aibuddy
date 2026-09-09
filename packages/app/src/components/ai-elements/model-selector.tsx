import type { ComponentProps } from "react";

import { getProviderLogoSlug } from "@aibuddy/common";

import { cn } from "@/lib/utils";

import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from "../ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";

export type ModelSelectorProps = ComponentProps<typeof Popover>;

export const ModelSelector = (props: ModelSelectorProps) => <Popover {...props} />;

export type ModelSelectorTriggerProps = ComponentProps<typeof PopoverTrigger>;

export const ModelSelectorTrigger = (props: ModelSelectorTriggerProps) => <PopoverTrigger {...props} />;

export type ModelSelectorContentProps = ComponentProps<typeof PopoverContent> & {
  /**
   * cmdk item value to highlight + scroll into view when the picker opens (the
   * current selection). Without it cmdk force-selects the FIRST item on mount and
   * scrolls to the top — so a mid-list selection is never revealed. Radix Popover
   * remounts its content on each open, so this uncontrolled default re-applies
   * every time; after open, cmdk manages the highlight (keyboard / hover) itself.
   */
  activeValue?: string;
};

export const ModelSelectorContent = ({ className, children, activeValue, ...props }: ModelSelectorContentProps) => (
  // 「精致浮层」质感与 ResourcePicker 对齐：large-panel 圆角（xl）+ 抬升阴影（lg）+ overflow-hidden
  // 裁角；collisionPadding 让浮层离边缘留白（不贴边），sideOffset 离触发器留空隙。
  <PopoverContent
    className={cn("w-72 overflow-hidden rounded-xl p-0 shadow-lg", className)}
    side="top"
    align="start"
    sideOffset={8}
    collisionPadding={12}
    onOpenAutoFocus={(e) => e.preventDefault()}
    {...props}
  >
    <Command defaultValue={activeValue}>{children}</Command>
  </PopoverContent>
);

export type ModelSelectorInputProps = ComponentProps<typeof CommandInput>;

export const ModelSelectorInput = ({ className, ...props }: ModelSelectorInputProps) => (
  // Filled search — matches ResourcePicker's inset field (the「精致浮层」look).
  <CommandInput variant="filled" className={className} {...props} />
);

export type ModelSelectorListProps = ComponentProps<typeof CommandList>;

export const ModelSelectorList = ({ className, ...props }: ModelSelectorListProps) => (
  // `p-1.5` insets the list so each row's `rounded-md` hover pulls cleanly off the
  // popover edge — matches ResourcePicker's airier inset.
  <CommandList className={cn("max-h-80 scrollbar-thin p-1.5", className)} {...props} />
);

export type ModelSelectorEmptyProps = ComponentProps<typeof CommandEmpty>;

export const ModelSelectorEmpty = (props: ModelSelectorEmptyProps) => <CommandEmpty {...props} />;

export type ModelSelectorGroupProps = ComponentProps<typeof CommandGroup>;

export const ModelSelectorGroup = ({ className, ...props }: ModelSelectorGroupProps) => (
  <CommandGroup className={cn("px-1 py-0.5 [&_[cmdk-group-heading]]:py-1", className)} {...props} />
);

export type ModelSelectorItemProps = ComponentProps<typeof CommandItem>;

export const ModelSelectorItem = ({ className, ...props }: ModelSelectorItemProps) => (
  // `h-9` airier row + `rounded-md` hover surface + `gap-2` between leading icon /
  // name / meta — one row rhythm across the task-input popovers. `my-0.5` gives the
  // same row-to-row gap as ResourcePicker so options don't sit flush against each other.
  <CommandItem className={cn("my-0.5 h-9 gap-2 rounded-md", className)} {...props} />
);

export type ModelSelectorShortcutProps = ComponentProps<typeof CommandShortcut>;

export const ModelSelectorShortcut = (props: ModelSelectorShortcutProps) => <CommandShortcut {...props} />;

export type ModelSelectorSeparatorProps = ComponentProps<typeof CommandSeparator>;

export const ModelSelectorSeparator = (props: ModelSelectorSeparatorProps) => <CommandSeparator {...props} />;

export type ModelSelectorLogoProps = Omit<ComponentProps<"img">, "src" | "alt"> & {
  provider:
    | "moonshotai-cn"
    | "lucidquery"
    | "moonshotai"
    | "zai-coding-plan"
    | "alibaba"
    | "xai"
    | "vultr"
    | "nvidia"
    | "upstage"
    | "groq"
    | "github-copilot"
    | "mistral"
    | "vercel"
    | "nebius"
    | "deepseek"
    | "alibaba-cn"
    | "google-vertex-anthropic"
    | "venice"
    | "chutes"
    | "cortecs"
    | "github-models"
    | "togetherai"
    | "azure"
    | "baseten"
    | "huggingface"
    | "opencode"
    | "fastrouter"
    | "google"
    | "google-vertex"
    | "cloudflare-workers-ai"
    | "inception"
    | "wandb"
    | "openai"
    | "zhipuai-coding-plan"
    | "perplexity"
    | "openrouter"
    | "zenmux"
    | "v0"
    | "iflowcn"
    | "synthetic"
    | "deepinfra"
    | "zhipuai"
    | "submodel"
    | "zai"
    | "inference"
    | "requesty"
    | "morph"
    | "lmstudio"
    | "anthropic"
    | "aihubmix"
    | "fireworks-ai"
    | "modelscope"
    | "llama"
    | "scaleway"
    | "amazon-bedrock"
    | "cerebras"
    | (string & {});
};

export const ModelSelectorLogo = ({
  provider,
  className,
  width = 12,
  height = 12,
  ...props
}: ModelSelectorLogoProps) => (
  <img
    {...props}
    alt={`${provider} logo`}
    className={cn("size-3 dark:invert", className)}
    height={height}
    src={`https://models.dev/logos/${getProviderLogoSlug(provider)}.svg`}
    width={width}
  />
);

export type ModelSelectorLogoGroupProps = ComponentProps<"div">;

export const ModelSelectorLogoGroup = ({ className, ...props }: ModelSelectorLogoGroupProps) => (
  <div
    className={cn(
      "[&>img]:bg-background dark:[&>img]:bg-foreground flex shrink-0 items-center -space-x-1 [&>img]:rounded-full [&>img]:p-px [&>img]:ring-1",
      className,
    )}
    {...props}
  />
);

export type ModelSelectorNameProps = ComponentProps<"span">;

export const ModelSelectorName = ({ className, ...props }: ModelSelectorNameProps) => (
  <span className={cn("flex-1 truncate text-left", className)} {...props} />
);
