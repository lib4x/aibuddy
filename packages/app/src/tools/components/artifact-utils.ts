/**
 * complete 交付物在 inline chip(complete.tsx)与 workspace 预览面板(complete-panel.tsx)
 * 之间复用的**带鉴权 / 网络**逻辑:artifact blob 拉取、下载触发、图片预览 object URL。
 *
 * 纯展示辅助(文件名 / 大小格式化、类型图标、预览分类)已抽到 @/lib/file-format,供更底层的
 * ai-elements/FileChip 与本处共用;这里按 artifact 语域的旧名转出,调用方无需改动。
 */

import {
  fileBasename as artifactBasename,
  fileExt as artifactExt,
  fileTypeIcon,
  formatFileSize as formatArtifactSize,
  previewKind,
  type FilePreviewKind as ArtifactPreviewKind,
} from "@/lib/file-format";
import { getAuthToken } from "@/api/auth-token";

export { artifactBasename, artifactExt, fileTypeIcon, formatArtifactSize, previewKind };
export type { ArtifactPreviewKind };

/**
 * 去掉沙箱工作区根前缀。complete 产物按约定是 workspace-absolute —— 云沙箱固定挂在
 * `/workspace`(见 complete.tool.ts 的路径约定),该根目录对用户是纯噪声,剥掉后路径
 * 回到相对视角,把展示焦点交还给文件名。本地 Node 沙箱的根是真实临时目录(无 `/workspace`
 * 标记),不命中此处,由 header 的祖先折叠(… › 末级目录 › 文件名)兜底。
 */
export function stripSandboxRoot(path: string): string {
  return path.replace(/^[/\\]*workspace[/\\]+/i, "");
}

/**
 * 拉取 artifact 二进制 blob。失败抛 Error。走裸 HTTP(getAuthToken),目前仅 web 生效;
 * desktop 二进制读取是独立的待办缺口(文本预览已通过 task:readArtifact IPC 双端打通)。
 * download / 图片预览共用这一处 fetch,不各自重复。
 */
async function fetchArtifactBlob(taskId: string, path: string): Promise<Blob> {
  // Prod (web): absolute API origin so the artifact blob is fetched from the API domain,
  // not the Pages origin. Empty in dev → relative + Vite proxy.
  const apiBase = import.meta.env.AIBUDDY_API_URL ?? "";
  const url = `${apiBase}/api/tasks/${taskId}/artifact?path=${encodeURIComponent(path)}`;
  const token = getAuthToken();
  const headers: Record<string, string> = {};
  if (token) headers["Authorization"] = `Bearer ${token}`;

  const response = await fetch(url, { headers });
  if (!response.ok) {
    throw new Error(`artifact fetch failed: ${response.status}`);
  }
  return response.blob();
}

/**
 * 从沙箱路径下载文件:拉取 artifact blob 并触发浏览器下载。失败抛 Error,
 * 由调用方 toast 一条已翻译的提示(本函数不产出 user-facing 文案)。
 */
export async function downloadArtifact(taskId: string, path: string, filename: string): Promise<void> {
  const blob = await fetchArtifactBlob(taskId, path);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

/**
 * 拉取 artifact 并生成 object URL,供图片预览用作 <img src>。调用方负责在卸载 / 切换时
 * URL.revokeObjectURL 释放。失败抛 Error。同 download,web-only。
 */
export async function fetchArtifactObjectUrl(taskId: string, path: string): Promise<string> {
  const blob = await fetchArtifactBlob(taskId, path);
  return URL.createObjectURL(blob);
}
