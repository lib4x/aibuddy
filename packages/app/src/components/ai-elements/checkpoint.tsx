"use client";

import type { ComponentProps, HTMLAttributes } from "react";
import { Bookmark } from "lucide-react";

import { cn } from "@/lib/utils";

import { Button } from "../ui/button";
import { Separator } from "../ui/separator";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";

export type CheckpointProps = HTMLAttributes<HTMLDivElement>;

export const Checkpoint = ({ className, children, ...props }: CheckpointProps) => (
  <div className={cn("text-muted-foreground flex items-center gap-0.5 overflow-hidden", className)} {...props}>
    {children}
    <Separator />
  </div>
);

export type CheckpointIconProps = ComponentProps<"svg"> & { icon?: string };

export const CheckpointIcon = ({ className, children, icon: _icon, ...props }: CheckpointIconProps) =>
  children ?? <Bookmark className={cn("size-4 shrink-0", className)} {...props} />;

export type CheckpointTriggerProps = ComponentProps<typeof Button> & {
  tooltip?: string;
};

export const CheckpointTrigger = ({
  children,
  className,
  variant = "ghost",
  size = "sm",
  tooltip,
  ...props
}: CheckpointTriggerProps) =>
  tooltip ? (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button size={size} type="button" variant={variant} {...props}>
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent align="start" side="bottom">
        {tooltip}
      </TooltipContent>
    </Tooltip>
  ) : (
    <Button size={size} type="button" variant={variant} {...props}>
      {children}
    </Button>
  );
