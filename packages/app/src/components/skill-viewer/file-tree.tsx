import { ChevronDown, ChevronRight, FileText, Folder, FolderOpen, Lock, Sparkle } from "lucide-react";

import type { SkillTreeNode } from "@zapvol/common";

import { cn } from "@/lib/utils";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

import { isPreviewable } from "./is-previewable";

export interface FileTreeProps {
  tree: SkillTreeNode[];
  selectedFile: string | null;
  expandedNodes: Set<string>;
  onSelectFile: (path: string) => void;
  onToggleNode: (path: string) => void;
  /** Tier-gated read-only view — only SKILL.md is interactable, others render with Lock. */
  locked?: boolean;
}

export function FileTree({ tree, selectedFile, expandedNodes, onSelectFile, onToggleNode, locked }: FileTreeProps) {
  return (
    <div className="flex h-full w-56 shrink-0 flex-col">
      <ScrollArea className="min-h-0 flex-1 [&>[data-slot=scroll-area-viewport]>div]:!block">
        <div className="flex flex-col gap-0.5 px-2 py-2">
          {tree.map((node) => (
            <FileTreeNode
              key={node.path}
              node={node}
              depth={0}
              selectedFile={selectedFile}
              expandedNodes={expandedNodes}
              onSelectFile={onSelectFile}
              onToggleNode={onToggleNode}
              locked={locked ?? false}
            />
          ))}
        </div>
      </ScrollArea>
    </div>
  );
}

interface FileTreeNodeProps {
  node: SkillTreeNode;
  depth: number;
  selectedFile: string | null;
  expandedNodes: Set<string>;
  onSelectFile: (path: string) => void;
  onToggleNode: (path: string) => void;
  locked: boolean;
}

function FileTreeNode({
  node,
  depth,
  selectedFile,
  expandedNodes,
  onSelectFile,
  onToggleNode,
  locked,
}: FileTreeNodeProps) {
  const isDir = node.type === "directory";
  const isExpanded = expandedNodes.has(node.path);
  const isActive = !isDir && selectedFile === node.path;
  const isSkillMd = node.name === "SKILL.md" && depth === 0;
  const canInteract = locked ? isSkillMd : isDir || isPreviewable(node.name);

  const handleClick = () => {
    if (!canInteract) return;
    if (isDir) onToggleNode(node.path);
    else onSelectFile(node.path);
  };

  const IconComp = isDir ? (isExpanded ? FolderOpen : Folder) : isSkillMd ? Sparkle : FileText;
  const iconClass = cn(
    "size-3.5 shrink-0",
    isDir ? "text-amber-500" : isSkillMd ? "text-amber-500" : "text-muted-foreground",
  );

  const button = (
    <button
      className={cn(
        "flex w-full items-center gap-1 rounded-md py-[3px] text-left text-[13px] transition-colors",
        !canInteract && "cursor-default opacity-30",
        isActive ? "bg-accent text-accent-foreground" : canInteract && "hover:bg-accent/50",
      )}
      style={{ paddingLeft: `${depth * 12 + 8}px`, paddingRight: 8 }}
      onClick={handleClick}
    >
      <IconComp className={iconClass} />
      <span className="min-w-0 flex-1 truncate">{node.name}</span>
      {isDir ? (
        isExpanded ? (
          <ChevronDown className="text-muted-foreground size-3.5 shrink-0" />
        ) : (
          <ChevronRight className="text-muted-foreground size-3.5 shrink-0" />
        )
      ) : locked && !isSkillMd ? (
        <Lock className="text-muted-foreground size-3 shrink-0" />
      ) : null}
    </button>
  );

  return (
    <div className="flex flex-col gap-0.5">
      <Tooltip delayDuration={400}>
        <TooltipTrigger asChild>{button}</TooltipTrigger>
        <TooltipContent side="right" sideOffset={8} className="max-w-xs font-mono text-[11px] break-all">
          {node.name}
        </TooltipContent>
      </Tooltip>
      {isDir &&
        isExpanded &&
        node.children?.map((child) => (
          <FileTreeNode
            key={child.path}
            node={child}
            depth={depth + 1}
            selectedFile={selectedFile}
            expandedNodes={expandedNodes}
            onSelectFile={onSelectFile}
            onToggleNode={onToggleNode}
            locked={locked}
          />
        ))}
    </div>
  );
}
