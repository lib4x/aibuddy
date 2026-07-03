"use client";

import type { ReactNode } from "react";

import { cn } from "@/lib/utils";
import { fileBasename, fileTypeIcon, formatFileSize } from "@/lib/file-format";

export interface FileChipProps {
  /** 文件名或路径 —— 展示时取 basename */
  name: string;
  /** 字节数;已知时在名字后展示 */
  size?: number;
  /** 图片缩略图 URL;传入即以缩略图取代类型图标(调用方只在确为图片时传) */
  thumbnailUrl?: string;
  /** hover tooltip;默认用 name(通常传完整路径) */
  title?: string;
  className?: string;
  /** 尾部动作槽 —— 下载 / 移除按钮由调用方注入,用 group-hover/chip 控制显隐 */
  children?: ReactNode;
}

/**
 * 聊天流里「绑在消息上的文件」的统一表示。
 *
 * 用户上传的入站文件与 agent 交付的出站文件共用同一形态:紧凑单行 chip —— 缩略图 / 类型
 * 图标 + 文件名 + 大小 + 尾部动作槽。取代旧的两套独立实现(uploads 走 Attachment 的
 * inline 变体 h-8/text-sm,deliverables 走 ArtifactPill),两者曾一大一小、图标词汇也不同。
 *
 * 方向(左 agent / 右 user)、动作(下载 vs 移除)、是否可点开面板全由父层决定;chip 本体
 * 只保证一致的尺寸与排版。`group/chip` 供尾部动作做 hover 显形。
 */
export const FileChip = ({ name, size, thumbnailUrl, title, className, children }: FileChipProps) => {
  const label = fileBasename(name);
  const Icon = fileTypeIcon(label);

  return (
    <div
      title={title ?? name}
      className={cn(
        "group/chip flex max-w-[16rem] min-w-0 items-center gap-1.5 rounded-md border px-2 py-1 transition-colors",
        "border-border/60 bg-muted/30 hover:bg-accent/60",
        className,
      )}
    >
      {thumbnailUrl ? (
        <img alt={label} src={thumbnailUrl} className="size-4 shrink-0 rounded object-cover" />
      ) : (
        <Icon className="text-muted-foreground size-3.5 shrink-0" />
      )}
      <span className="text-foreground truncate text-xs font-medium">{label}</span>
      {size != null && (
        <span className="text-muted-foreground text-2xs shrink-0 tabular-nums">{formatFileSize(size)}</span>
      )}
      {children}
    </div>
  );
};
