import { useWorkbenchUIStore } from "@/pages/workbench/store/workbench-store";

/** 设计稿的轻量 toast（认领、未完成档案等提示） */
export function WorkbenchToast() {
  const toast = useWorkbenchUIStore((s) => s.toast);
  if (!toast) return null;
  return (
    <div className="bg-foreground text-background pointer-events-none absolute bottom-6 left-1/2 z-40 -translate-x-1/2 rounded-full px-4 py-[9px] text-xs shadow-lg">
      {toast}
    </div>
  );
}
