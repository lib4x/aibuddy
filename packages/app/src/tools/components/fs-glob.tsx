"use client";

import { useMemo } from "react";
import { Search, SearchX } from "lucide-react";

import type { ToolComponentProps } from "@zapvol/common";
import type { FsGlobInput, FsGlobOutput } from "@zapvol/common/tools/filesystem.tool";

import { FileTree, FileTreeFile, FileTreeFolder } from "@/components/ai-elements/file-tree";
import {
  ToolBarHeader,
  ToolHeaderSearch,
  ToolRoot,
  ToolScrollArea,
  ToolStatusBar,
} from "@/components/ai-elements/tool-view";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";

// ===== Tree Building =====

interface TreeNode {
  name: string;
  path: string;
  type: "file" | "directory";
  children?: TreeNode[];
}

function buildTree(paths: string[]): TreeNode[] {
  const root: TreeNode[] = [];

  const addPath = (parts: string[], currentLevel: TreeNode[], fullPath: string) => {
    if (parts.length === 0) return;

    const part = parts[0];
    const isFile = parts.length === 1;

    let node = currentLevel.find((n) => n.name === part);

    if (!node) {
      node = {
        name: part,
        path: isFile ? fullPath : fullPath.split(part)[0] + part,
        type: isFile ? "file" : "directory",
        children: isFile ? undefined : [],
      };
      currentLevel.push(node);
    }

    if (!isFile && node.children) {
      addPath(parts.slice(1), node.children, fullPath);
    }
  };

  paths.forEach((path) => {
    const normalized = path.replace(/\\/g, "/");
    const parts = normalized.split("/");
    if (path.startsWith("/") || path.startsWith("\\")) {
      if (parts[0] === "") parts.shift();
    }
    addPath(parts, root, path);
  });

  return root;
}

// ===== Recursive Tree Renderer =====

function TreeRenderer({ nodes }: { nodes: TreeNode[] }) {
  const sortedNodes = [...nodes].sort((a, b) => {
    if (a.type === b.type) return a.name.localeCompare(b.name);
    return a.type === "directory" ? -1 : 1;
  });

  return (
    <>
      {sortedNodes.map((node) =>
        node.type === "directory" && node.children ? (
          <FileTreeFolder key={node.path + node.name} name={node.name} path={node.path}>
            <TreeRenderer nodes={node.children} />
          </FileTreeFolder>
        ) : (
          <FileTreeFile key={node.path} name={node.name} path={node.path} />
        ),
      )}
    </>
  );
}

// ===== Main Component =====

export default function FsGlob({ part }: ToolComponentProps<FsGlobOutput>) {
  const input = part.input as FsGlobInput;
  const data = part.output as FsGlobOutput | undefined;
  const isLoading = part.state === "input-streaming" || part.state === "input-available";

  const fileTree = useMemo(() => {
    if (!data?.matches) return [];
    return buildTree(data.matches.map((m) => m.path));
  }, [data?.matches]);

  const defaultExpanded = useMemo(() => {
    return new Set(fileTree.map((n) => n.path));
  }, [fileTree]);

  return (
    <ToolRoot>
      <ToolBarHeader state={part.state}>
        <ToolHeaderSearch query={input?.pattern} mono icon={<Search className="size-3.5" />} />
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
        ) : data && data.matches.length > 0 ? (
          <div className="p-2">
            <FileTree defaultExpanded={defaultExpanded} className="border-0">
              <TreeRenderer nodes={fileTree} />
            </FileTree>
          </div>
        ) : data ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon" className="surface-elevated-soft bg-muted/60 size-14 rounded-2xl">
                <SearchX className="text-muted-foreground/70 size-6" strokeWidth={1.5} />
              </EmptyMedia>
              <EmptyTitle>No matches found</EmptyTitle>
              <EmptyDescription>No files matched the glob pattern in the searched paths.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : part.state === "output-error" ? (
          <div className="p-4">
            <div className="bg-destructive/10 text-destructive border-destructive/20 rounded-md border p-3 text-sm">
              Search failed
            </div>
          </div>
        ) : null}
      </ToolScrollArea>

      <ToolStatusBar>
        <div className="flex items-center gap-3">
          {data ? (
            <>
              <span>{data.totalMatches} matches</span>
              {data.truncated && <span className="font-medium text-amber-500">Truncated</span>}
            </>
          ) : (
            <span>Searching...</span>
          )}
        </div>
        {input?.maxResults && <span>Max: {input.maxResults}</span>}
      </ToolStatusBar>
    </ToolRoot>
  );
}
