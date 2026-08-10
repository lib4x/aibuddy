/**
 * Agent picker primitives — used inside Radix Select to render a consistent
 * "avatar + name / description" row across the project.
 *
 * Trigger vs dropdown split — Radix Select renders ItemText content in BOTH
 * the trigger (when selected) and the dropdown item. Anything OUTSIDE ItemText
 * renders only in the dropdown. To keep triggers compact (single-line name,
 * no avatar) while dropdowns are rich (avatar + name / description), we:
 *   - put just the name inside ItemText
 *   - put avatar + description outside ItemText
 *
 * Pair with a normal-height `<SelectTrigger>` (no `h-auto`) — the trigger
 * only needs to fit the name.
 */

import * as SelectPrimitive from "@radix-ui/react-select";
import { CheckCheck } from "lucide-react";

import type { Agent } from "@aibuddy/common";

import { cn } from "@/lib/utils";

import { AgentAvatar } from "./agent-avatar";

const SELECT_ITEM_BASE_CLASS =
  "focus:bg-accent focus:text-accent-foreground relative flex w-full cursor-default items-center gap-2 overflow-hidden rounded-sm py-1.5 pr-8 pl-2 text-sm outline-hidden select-none data-[disabled]:pointer-events-none data-[disabled]:opacity-50";

export interface AgentSelectItemProps {
  agent: Pick<Agent, "id" | "name" | "description" | "avatar">;
  className?: string;
}

export function AgentSelectItem({ agent, className }: AgentSelectItemProps) {
  return (
    <SelectPrimitive.Item value={agent.id} data-slot="select-item" className={cn(SELECT_ITEM_BASE_CLASS, className)}>
      <AgentAvatar size="sm" name={agent.name} avatar={agent.avatar} className="shrink-0" />
      <span className="flex min-w-0 flex-1 flex-col">
        <SelectPrimitive.ItemText>
          <span className="text-foreground truncate text-sm leading-tight">{agent.name}</span>
        </SelectPrimitive.ItemText>
        {agent.description ? (
          <span className="text-muted-foreground truncate text-xs leading-tight">{agent.description}</span>
        ) : null}
      </span>
      <span data-slot="select-item-indicator" className="absolute right-2 flex size-3.5 items-center justify-center">
        <SelectPrimitive.ItemIndicator>
          <CheckCheck className="size-4" />
        </SelectPrimitive.ItemIndicator>
      </span>
    </SelectPrimitive.Item>
  );
}

export interface NoAgentSelectItemProps {
  value: string;
  label: string;
  className?: string;
}

export function NoAgentSelectItem({ value, label, className }: NoAgentSelectItemProps) {
  return (
    <SelectPrimitive.Item value={value} data-slot="select-item" className={cn(SELECT_ITEM_BASE_CLASS, className)}>
      <span className="bg-muted text-muted-foreground flex size-6 shrink-0 items-center justify-center rounded-md text-xs font-medium">
        —
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <SelectPrimitive.ItemText>
          <span className="text-muted-foreground truncate text-sm leading-tight">{label}</span>
        </SelectPrimitive.ItemText>
      </span>
      <span data-slot="select-item-indicator" className="absolute right-2 flex size-3.5 items-center justify-center">
        <SelectPrimitive.ItemIndicator>
          <CheckCheck className="size-4" />
        </SelectPrimitive.ItemIndicator>
      </span>
    </SelectPrimitive.Item>
  );
}
