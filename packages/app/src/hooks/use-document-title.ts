import { useEffect } from "react";

/**
 * 同步 document.title 到给定值,卸载时恢复原标题。
 *
 * 仅当 `next` 为非空字符串时生效;为 undefined / null / "" 时不动 title,
 * 适合"页面 mount 但还没数据"这种过渡状态。
 */
export function useDocumentTitle(next: string | null | undefined): void {
  useEffect(() => {
    if (!next) return;
    const previous = document.title;
    document.title = next;
    return () => {
      document.title = previous;
    };
  }, [next]);
}
