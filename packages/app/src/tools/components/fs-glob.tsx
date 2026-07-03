"use client";

import { useMemo } from "react";
import { FileSearch, SearchX } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ToolComponentProps } from "@zapvol/common";
import type { FsGlobInput, FsGlobOutput } from "@zapvol/common/tools/filesystem.tool";

import { getToolStatus } from "@/lib/utils";
import { FileTree, FileTreeFile, FileTreeFolder } from "@/components/ai-elements/file-tree";
import { buildVerbWithTarget } from "@/components/ai-elements/tool-compact-row";
import { ToolEmptyResult, ToolErrorEmpty } from "@/components/ai-elements/tool-view";
import { CollapsibleToolLine } from "@/tools/components/collapsible-tool-line";
import { OutputCell, OutputMeta, OutputSkeleton } from "@/tools/components/notebook-code";

// glob 折叠行 = 「Glob · pattern」,secondary = 「N matches」;详情 =
// OutputCell:匹配文件树 + footer(总数 / 截断 / max)。与 read_file / write_file
// 同一条 reasoning 行轨道(CollapsibleToolLine + OutputCell)。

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
  const { t } = useTranslation("common");
  const input = part.input as FsGlobInput | undefined;
  const data = part.output as FsGlobOutput | undefined;
  const { isPending, isDone } = getToolStatus(part.state);

  const fileTree = useMemo(() => {
    if (!data?.matches) return [];
    // relativePath 是后端按 cwd 算好的相对路径,直接用 —— 比剥绝对前缀更准,零启发式。
    return buildTree(data.matches.map((m) => m.relativePath));
  }, [data?.matches]);

  const defaultExpanded = useMemo(() => {
    return new Set(fileTree.map((n) => n.path));
  }, [fileTree]);

  const globVerb = t("tools.fs.glob", { defaultValue: "Glob" });
  const primary = buildVerbWithTarget(globVerb, input?.pattern ?? "");
  const secondary =
    isDone && data
      ? t("tools.fs.globStats", {
          count: data.totalMatches ?? 0,
          truncated: data.truncated ? " (truncated)" : "",
          defaultValue: "{{count}} matches{{truncated}}",
        })
      : undefined;

  const footer = data ? (
    <OutputMeta
      left={
        <span className="flex items-center gap-3">
          {data.truncated && <span className="text-warning font-medium">Truncated</span>}
        </span>
      }
      right={input?.maxResults ? <span>Max: {input.maxResults}</span> : undefined}
    />
  ) : undefined;

  return (
    <CollapsibleToolLine
      part={part}
      icon={<FileSearch className="size-3.5" />}
      primary={primary}
      secondary={secondary}
      scrollBody={false}
    >
      {isPending ? (
        <OutputCell>
          <OutputSkeleton />
        </OutputCell>
      ) : data && data.matches.length > 0 ? (
        <OutputCell footer={footer}>
          <div className="p-2">
            <FileTree defaultExpanded={defaultExpanded} className="border-0 bg-transparent font-sans">
              <TreeRenderer nodes={fileTree} />
            </FileTree>
          </div>
        </OutputCell>
      ) : data ? (
        <ToolEmptyResult
          icon={<SearchX className="text-muted-foreground/50 size-5" strokeWidth={1.5} />}
          title={t("tools.fs.globEmptyTitle", { defaultValue: "No matches found" })}
          description={t("tools.fs.globEmptyDescription", {
            defaultValue: "No files matched the glob pattern in the searched paths.",
          })}
        />
      ) : part.state === "output-error" ? (
        <ToolErrorEmpty part={part} title={t("tools.fs.globError", { defaultValue: "Glob failed" })} />
      ) : null}
    </CollapsibleToolLine>
  );
}
