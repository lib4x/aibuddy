import { useState } from "react";
import { Search } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Input } from "@aibuddy/app/components/ui/input";
import { cn } from "@aibuddy/app/lib/utils";
import { useAdminTasks } from "@aibuddy/web-admin/hooks/use-admin";

interface RunTaskPickerProps {
  selectedTaskId: string | null;
  onSelect: (taskId: string) => void;
}

export function RunTaskPicker({ selectedTaskId, onSelect }: RunTaskPickerProps) {
  const { t } = useTranslation("evaluation");
  const [search, setSearch] = useState("");

  const tasks = useAdminTasks({
    page: 1,
    pageSize: 8,
    search: search.trim() || undefined,
  });

  const items = tasks.data?.items ?? [];

  return (
    <div className="flex flex-col gap-2">
      <div className="relative">
        <Search className="text-muted-foreground absolute top-1/2 left-3 size-3.5 -translate-y-1/2" />
        <Input
          className="pl-8 text-sm"
          placeholder={t("run.picker.placeholder")}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>
      <div className="flex flex-col overflow-hidden rounded-lg border">
        {tasks.isLoading ? (
          <div className="text-muted-foreground px-4 py-3 text-xs">{t("run.picker.searching")}</div>
        ) : items.length === 0 ? (
          <div className="text-muted-foreground px-4 py-3 text-xs">{t("run.picker.empty")}</div>
        ) : (
          items.map((task, i) => (
            <button
              key={task.id}
              type="button"
              onClick={() => onSelect(task.id)}
              className={cn(
                "hover:bg-muted flex items-center gap-3 px-4 py-2.5 text-left transition-colors",
                i > 0 && "border-t",
                task.id === selectedTaskId && "bg-muted",
              )}
            >
              <span
                className={cn(
                  "size-1.5 shrink-0 rounded-full",
                  task.status === "running" ? "bg-primary" : "bg-muted-foreground/40",
                )}
              />
              <span className="min-w-0 flex-1 truncate text-sm">
                {task.title ?? <span className="text-muted-foreground italic">Untitled</span>}
              </span>
              <span className="text-muted-foreground text-xs tabular-nums">
                {new Date(task.createdAt).toLocaleDateString()}
              </span>
            </button>
          ))
        )}
      </div>
    </div>
  );
}
