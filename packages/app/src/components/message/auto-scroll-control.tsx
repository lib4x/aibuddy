"use client";

import { createContext, useContext } from "react";

/**
 * 把聊天滚动宿主(useStickToBottom 实例)的「释放贴底锁」能力下发给深层可展开块。
 *
 * 背景:聊天流用 `useStickToBottom({ resize: "smooth" })`,它的 ResizeObserver 在
 * **任何** positive resize 且用户贴底时自动吸底——流式新增内容和用户手动展开
 * collapsible 在库眼里都是 resize,无法区分。于是展开搜索/推理这类块会把主体拽到
 * 底部,而「下滚动应仅受流的影响」。
 *
 * 修复:用户主动展开前调一次 `stopScroll()`(同步置 escapedFromLock=true +
 * isAtBottom=false),随后那次展开 resize 因 isAtBottom=false 被 preserveScrollPosition
 * 分支跳过。流式吸底不受影响(走 stream-start 的显式 scrollToBottom + 后续 resize)。
 *
 * 默认值是 no-op:非聊天面(dev 预览 / 独立渲染工具卡)没有 Provider 时安全降级,
 * 不抛错。聊天宿主(agent-conversation / message-list)用各自的 stopScroll 注入。
 */
const ReleaseAutoScrollContext = createContext<() => void>(() => {});

export const ReleaseAutoScrollProvider = ReleaseAutoScrollContext.Provider;

/**
 * 返回「释放贴底锁」函数。在用户主动改变布局(展开/折叠)时调用,使这次 resize
 * 不被当成流式增长而自动滚动。无 Provider 时返回 no-op。
 */
export function useReleaseAutoScroll(): () => void {
  return useContext(ReleaseAutoScrollContext);
}
