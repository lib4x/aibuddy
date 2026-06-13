"use client";

import { FolderOpen, Folders, Link } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ToolComponentProps } from "@zapvol/common";
import type { FsLsInput, FsLsOutput } from "@zapvol/common/tools/filesystem.tool";

import { formatBytes, getToolStatus, toDisplayPath } from "@/lib/utils";
import { buildVerbWithTarget } from "@/components/ai-elements/tool-compact-row";
import { FileTree, FileTreeFile, FileTreeFolder } from "@/components/ai-elements/file-tree";
import { ToolEmptyResult, ToolErrorEmpty } from "@/components/ai-elements/tool-view";
import { CollapsibleToolLine } from "@/tools/components/collapsible-tool-line";
import { OutputCell, OutputCellHeader, OutputMeta, OutputSkeleton } from "@/tools/components/notebook-code";

// ls 折叠行 = 「List files · path」(verb · 目录,mono),secondary = 「N entries」;
// 详情 = OutputCell:header(目录路径)+ 文件树(递归)/平铺列表 + footer(items/files/dirs)。
// 走 read_file / write_file 同一条 reasoning 行轨道(CollapsibleToolLine + OutputCell),
// 而非旧 T2 bg-sidebar chip。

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
  const { t } = useTranslation("common");
  const input = part.input as FsLsInput | undefined;
  const data = part.output as FsLsOutput | undefined;
  const { isPending } = getToolStatus(part.state);

  const isRecursive = input?.recursive;
  const filesCount = data?.entries.filter((e) => e.type === "file").length || 0;
  const dirsCount = data?.entries.filter((e) => e.type === "directory").length || 0;
  const displayPath = data?.path || input?.path || "/";

  const tree = data && isRecursive ? buildTree(data.path, data.entries) : null;

  const primary = buildVerbWithTarget(t("tools.fs.list", { defaultValue: "List files" }), toDisplayPath(displayPath), {
    mono: true,
  });
  const secondary =
    data != null
      ? t("tools.fs.entries", { count: data.entries.length, defaultValue: "{{count}} entries" })
      : undefined;

  const header = data ? <OutputCellHeader title={toDisplayPath(displayPath)} /> : undefined;
  const footer = data ? (
    <OutputMeta
      left={
        <span className="flex items-center gap-3">
          <span>{t("tools.fs.ls.files", { count: filesCount })}</span>
          <span>{t("tools.fs.ls.dirs", { count: dirsCount })}</span>
        </span>
      }
      right={isRecursive ? <span>{t("tools.fs.ls.recursive")}</span> : undefined}
    />
  ) : undefined;

  return (
    <CollapsibleToolLine
      part={part}
      icon={<Folders className="size-3.5" />}
      primary={primary}
      secondary={secondary}
      scrollBody={false}
    >
      {isPending ? (
        <OutputCell>
          <OutputSkeleton />
        </OutputCell>
      ) : data && data.entries.length > 0 ? (
        <OutputCell header={header} footer={footer}>
          <div className="p-2">
            {!isRecursive && (
              <div className="text-muted-foreground text-2xs mb-1 flex justify-between px-3 py-1 font-medium tracking-wider uppercase">
                <span>{t("tools.fs.ls.colName")}</span>
                <span>{t("tools.fs.ls.colSize")}</span>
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
        </OutputCell>
      ) : data ? (
        <ToolEmptyResult
          icon={<FolderOpen className="text-muted-foreground/50 size-5" strokeWidth={1.5} />}
          title={t("tools.fs.ls.emptyTitle")}
          description={t("tools.fs.ls.emptyDescription")}
        />
      ) : part.state === "output-error" ? (
        <ToolErrorEmpty part={part} title={t("tools.fs.ls.errorTitle")} />
      ) : null}
    </CollapsibleToolLine>
  );
};
