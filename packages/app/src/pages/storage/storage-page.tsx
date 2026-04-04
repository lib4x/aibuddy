import { useMemo, useState } from "react";
import { LayoutGrid, List, Search } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { Island } from "@/components/layout/island";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";

import { FileCategory, mockFiles, StorageFile } from "./data";
import { FileGrid } from "./file-grid";
import { FileList } from "./file-list";
import { FilePreviewPanel } from "./file-preview-panel";

type ViewMode = "grid" | "list";

export function StoragePage() {
  const { t } = useTranslation("storage");
  const [viewMode, setViewMode] = useState<ViewMode>("grid");
  const [selectedFile, setSelectedFile] = useState<StorageFile | null>(null);
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [activeCategory, setActiveCategory] = useState<FileCategory | "all">("all");
  const [search, setSearch] = useState("");

  // Filter files
  const filteredFiles = useMemo(() => {
    let result = mockFiles;
    if (activeTaskId) result = result.filter((f) => f.taskId === activeTaskId);
    if (activeCategory !== "all") result = result.filter((f) => f.category === activeCategory);
    if (search) {
      const q = search.toLowerCase();
      result = result.filter((f) => f.name.toLowerCase().includes(q));
    }
    return result;
  }, [activeTaskId, activeCategory, search]);

  const activeTaskName = activeTaskId ? mockFiles.find((f) => f.taskId === activeTaskId)?.taskName : null;

  const handleSelectFile = (file: StorageFile) => {
    setSelectedFile((prev) => (prev?.id === file.id ? null : file));
  };

  return (
    <Island className="flex min-w-0 flex-1 flex-row overflow-hidden">
      {/* Main column: header + content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <NavPanelHeader
          left={
            <Breadcrumb>
              <BreadcrumbList>
                <BreadcrumbItem>
                  {activeTaskName ? (
                    <BreadcrumbLink
                      href="/storage"
                      onClick={(e) => {
                        e.preventDefault();
                        setActiveTaskId(null);
                      }}
                    >
                      {t("page.breadcrumbStorage")}
                    </BreadcrumbLink>
                  ) : (
                    <BreadcrumbPage>{t("page.breadcrumbStorage")}</BreadcrumbPage>
                  )}
                </BreadcrumbItem>
                {activeTaskName && (
                  <>
                    <BreadcrumbSeparator />
                    <BreadcrumbItem>
                      <BreadcrumbPage>{activeTaskName}</BreadcrumbPage>
                    </BreadcrumbItem>
                  </>
                )}
              </BreadcrumbList>
            </Breadcrumb>
          }
          right={
            <div className="flex items-center gap-1">
              <Button
                variant="ghost"
                size="icon-sm"
                className={cn(viewMode === "grid" && "bg-muted")}
                onClick={() => setViewMode("grid")}
                title={t("page.gridView")}
              >
                <LayoutGrid className="size-4" />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                className={cn(viewMode === "list" && "bg-muted")}
                onClick={() => setViewMode("list")}
                title={t("page.listView")}
              >
                <List className="size-4" />
              </Button>
            </div>
          }
        />

        <ScrollArea className="h-full w-full">
          <div className="space-y-4 p-6">
            {/* Toolbar: category tabs + search */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Tabs value={activeCategory} onValueChange={(v) => setActiveCategory(v as FileCategory | "all")}>
                <TabsList className="gap-1 px-1">
                  <TabsTrigger value="all" className="px-4">
                    {t("page.all")}
                  </TabsTrigger>
                  <TabsTrigger value="input" className="px-4">
                    {t("page.inputs")}
                  </TabsTrigger>
                  <TabsTrigger value="output" className="px-4">
                    {t("page.outputs")}
                  </TabsTrigger>
                </TabsList>
              </Tabs>

              <InputGroup className="h-8 w-auto max-w-56">
                <InputGroupAddon>
                  <Search className="size-4" />
                </InputGroupAddon>
                <InputGroupInput
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={t("page.filterPlaceholder")}
                  className="h-8 text-xs"
                />
              </InputGroup>
            </div>

            {/* Files */}
            {viewMode === "grid" ? (
              <FileGrid
                files={filteredFiles}
                selectedFileId={selectedFile?.id ?? null}
                onSelectFile={handleSelectFile}
              />
            ) : (
              <FileList
                files={filteredFiles}
                selectedFileId={selectedFile?.id ?? null}
                onSelectFile={handleSelectFile}
              />
            )}
          </div>
        </ScrollArea>
      </div>

      {/* Preview panel -- internal, like chat detail */}
      {selectedFile && <FilePreviewPanel file={selectedFile} onClose={() => setSelectedFile(null)} />}
    </Island>
  );
}
