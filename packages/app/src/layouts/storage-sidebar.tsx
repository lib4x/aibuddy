import { Cloud, FileEdit, Folders } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import {
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarSeparator,
} from "@/components/ui/sidebar";
import { useRouter } from "@/context/router-context";
import { ModuleSidebar } from "@/layouts/module-sidebar";
import { getTaskGroups, mockFiles } from "@/pages/storage/data";

export function StorageSidebar() {
  const { t } = useTranslation("storage");
  const { navigate } = useRouter();
  const taskGroups = getTaskGroups(mockFiles);
  const totalFiles = mockFiles.length;

  return (
    <ModuleSidebar title={t("sidebar.title")}>
      <SidebarContent>
        {/* All files */}
        <SidebarGroup>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton tooltip={t("sidebar.allFiles")} onClick={() => navigate("/storage")}>
                <Folders className="size-4 shrink-0" />
                <span>{t("sidebar.allFiles")}</span>
              </SidebarMenuButton>
              <SidebarMenuBadge>
                <Badge variant="secondary" className="h-5 px-1.5 text-[10px]">
                  {totalFiles}
                </Badge>
              </SidebarMenuBadge>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarGroup>

        <SidebarSeparator />

        {/* Tasks */}
        <SidebarGroup>
          <SidebarGroupLabel>{t("sidebar.tasks")}</SidebarGroupLabel>
          <SidebarMenu>
            {taskGroups.map((group) => (
              <SidebarMenuItem key={group.taskId}>
                <SidebarMenuButton tooltip={group.taskName} onClick={() => navigate(`/storage?task=${group.taskId}`)}>
                  <FileEdit className="size-4 shrink-0" />
                  <span className="truncate">{group.taskName}</span>
                </SidebarMenuButton>
                <SidebarMenuBadge>
                  <Badge variant="secondary" className="h-5 px-1.5 text-[10px]">
                    {group.fileCount}
                  </Badge>
                </SidebarMenuBadge>
              </SidebarMenuItem>
            ))}
          </SidebarMenu>
        </SidebarGroup>
      </SidebarContent>

      <SidebarFooter className="p-0">
        {/* Expanded: text + progress bar */}
        <div className="space-y-2 px-4 py-3 group-data-[collapsible=icon]:hidden">
          <div className="flex items-center justify-between text-xs">
            <p>
              <span className="font-medium">620 GB</span> {t("sidebar.usageOf")} 1 TB
            </p>
            <button
              onClick={() => navigate("/settings/billing")}
              className="text-primary text-xs font-medium hover:underline"
            >
              {t("sidebar.upgrade")}
            </button>
          </div>
          <Progress value={62} className="h-1.5" />
        </div>
        {/* Collapsed: icon-only indicator */}
        <div className="hidden py-3 group-data-[collapsible=icon]:flex group-data-[collapsible=icon]:justify-center">
          <Cloud className="text-muted-foreground size-4" />
        </div>
      </SidebarFooter>
    </ModuleSidebar>
  );
}
