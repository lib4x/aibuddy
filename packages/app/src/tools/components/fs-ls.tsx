"use client";

import { FolderOpen, Link } from "lucide-react";

import type { ToolComponentProps } from "@zapvol/common";
import type { FsLsInput, FsLsOutput } from "@zapvol/common/tools/filesystem.tool";

import { formatBytes } from "@/lib/utils";
import { FileTree, FileTreeFile, FileTreeFolder } from "@/components/ai-elements/file-tree";
import {
  ToolBarHeader,
  ToolHeaderPath,
  ToolRoot,
  ToolScrollArea,
  ToolStatusBar,
} from "@/components/ai-elements/tool-view";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";

// ===== 树结构构建 =====

interface TreeNode {
  name: string;
  path: string;
  type: "file" | "directory" | "symlink";
  size?: number;
  children: Map<string, TreeNode>;
}

function buildTree(rootPath: string, entries: FsLsOutput["entries"]): Map<string, TreeNode> {
  const root = new Map<string, TreeNode>();
  const sep = rootPath.includes("\\") ? "\\" : "/";

  for (const entry of entries) {
    let rel = entry.path;
    if (rel.startsWith(rootPath)) rel = rel.slice(rootPath.length);
    rel = rel.replace(/^[/\\]+/, "");
    if (!rel) continue;

    const parts = rel.split(/[/\\]/);
    let current = root;

    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const isLast = i === parts.length - 1;

      if (!current.has(part)) {
        const nodePath = rootPath + sep + parts.slice(0, i + 1).join(sep);
        current.set(part, {
          name: part,
          path: nodePath,
          type: isLast ? entry.type : "directory",
          size: isLast ? entry.size : undefined,
          children: new Map(),
        });
      }
      const node = current.get(part)!;
      if (!isLast) current = node.children;
    }
  }

  return root;
}

// ===== 递归渲染树节点 =====

function renderTree(nodes: Map<string, TreeNode>): React.ReactNode {
  const sorted = [...nodes.values()].sort((a, b) => {
    if (a.type === "directory" && b.type !== "directory") return -1;
    if (a.type !== "directory" && b.type === "directory") return 1;
    return a.name.localeCompare(b.name);
  });

  return sorted.map((node) => {
    if (node.type === "directory") {
      return (
        <FileTreeFolder key={node.path} name={node.name} path={node.path}>
          {node.children.size > 0 && renderTree(node.children)}
        </FileTreeFolder>
      );
    }

    return (
      <div key={node.path} className="group flex items-center justify-between">
        <div className="min-w-0 flex-1">
          <FileTreeFile
            name={node.name}
            path={node.path}
            icon={node.type === "symlink" ? <Link className="text-muted-foreground h-4 w-4" /> : undefined}
          />
        </div>
        <span className="text-muted-foreground mr-2 ml-4 flex-shrink-0 font-mono text-xs opacity-40 transition-opacity group-hover:opacity-100">
          {formatBytes(node.size || 0)}
        </span>
      </div>
    );
  });
}

// ===== 组件 =====

export const FsLsComponent = ({ part }: ToolComponentProps<FsLsOutput>) => {
  const input = part.input as FsLsInput | undefined;
  const isSuccess = part.state === "output-available";
  const isLoading = part.state === "input-streaming" || part.state === "input-available";
  const data = isSuccess ? (part.output as FsLsOutput) : undefined;

  const isRecursive = input?.recursive;
  const filesCount = data?.entries.filter((e) => e.type === "file").length || 0;
  const dirsCount = data?.entries.filter((e) => e.type === "directory").length || 0;
  const displayPath = data?.path || input?.path || "/";

  const tree = data && isRecursive ? buildTree(data.path, data.entries) : null;

  return (
    <ToolRoot>
      <ToolBarHeader state={part.state}>
        <ToolHeaderPath path={displayPath} />
      </ToolBarHeader>

      <ToolScrollArea>
        {isLoading ? (
          <div className="space-y-1 p-3">
            {Array.from({ length: 8 }, (_, i) => (
              <div key={i} className="flex items-center gap-2">
                <Skeleton className="size-4 shrink-0 rounded" />
                <Skeleton className="h-4 flex-1" style={{ width: `${40 + ((i * 17) % 40)}%` }} />
              </div>
            ))}
          </div>
        ) : data && data.entries.length > 0 ? (
          <div className="p-2">
            {!isRecursive && (
              <div className="text-muted-foreground mb-1 flex justify-between px-3 py-1 text-[11px] font-medium tracking-wider uppercase">
                <span>Name</span>
                <span>Size</span>
              </div>
            )}
            <FileTree className="border-0">
              {tree
                ? renderTree(tree)
                : data.entries
                    .slice()
                    .sort((a, b) => {
                      if (a.type === "directory" && b.type !== "directory") return -1;
                      if (a.type !== "directory" && b.type === "directory") return 1;
                      return a.name.localeCompare(b.name);
                    })
                    .map((entry) => (
                      <div key={entry.path} className="group flex items-center justify-between">
                        <div className="min-w-0 flex-1">
                          <FileTreeFile
                            name={entry.name}
                            path={entry.path}
                            icon={
                              entry.type === "directory" ? (
                                <FolderOpen className="text-muted-foreground h-4 w-4" />
                              ) : entry.type === "symlink" ? (
                                <Link className="text-muted-foreground h-4 w-4" />
                              ) : undefined
                            }
                          />
                        </div>
                        <span className="text-muted-foreground mr-2 ml-4 flex-shrink-0 font-mono text-xs opacity-40 transition-opacity group-hover:opacity-100">
                          {entry.type === "directory" ? "-" : formatBytes(entry.size || 0)}
                        </span>
                      </div>
                    ))}
            </FileTree>
          </div>
        ) : data ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon" className="surface-elevated-soft bg-muted/60 size-14 rounded-2xl">
                <FolderOpen className="text-muted-foreground/70 size-6" strokeWidth={1.5} />
              </EmptyMedia>
              <EmptyTitle>Directory is empty</EmptyTitle>
              <EmptyDescription>This folder contains no files or subdirectories.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : part.state === "output-error" ? (
          <div className="p-4">
            <div className="bg-destructive/10 text-destructive border-destructive/20 rounded-md border p-3 text-sm">
              Failed to list directory
            </div>
          </div>
        ) : null}
      </ToolScrollArea>

      <ToolStatusBar>
        <div className="flex items-center gap-3">
          {data ? (
            <>
              <span>{data.entries.length} items</span>
              <span>{filesCount} files</span>
              <span>{dirsCount} dirs</span>
            </>
          ) : (
            <span>Loading...</span>
          )}
        </div>
        {isRecursive && <span>Recursive</span>}
      </ToolStatusBar>
    </ToolRoot>
  );
};
