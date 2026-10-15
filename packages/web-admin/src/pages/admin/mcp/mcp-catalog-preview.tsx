import { Plus } from "lucide-react";
import { useTranslation } from "react-i18next";

import { McpIcon } from "@aibuddy/app/pages/toolkit/components/mcp-icon";

export function McpCatalogPreview({ name, description, icon }: { name: string; description: string; icon: string }) {
  const { t } = useTranslation("admin");
  return (
    <div className="card flex min-h-28 items-center gap-4 rounded-xl p-5">
      <span className="bg-background ring-border/50 flex size-12 shrink-0 items-center justify-center rounded-md ring-1">
        <McpIcon icon={icon} className="size-7 object-contain" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{name || t("mcpCatalog.namePlaceholder")}</p>
        <p className="text-muted-foreground mt-1 line-clamp-2 text-sm">
          {description || t("mcpCatalog.noDescription")}
        </p>
      </div>
      <span className="flex size-9 shrink-0 items-center justify-center rounded-md border">
        <Plus className="size-4" />
      </span>
    </div>
  );
}
