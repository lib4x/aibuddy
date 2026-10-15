import { useState } from "react";
import { Eye, Plus, Search, SquarePen } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router-dom";
import { toast } from "sonner";

import type { AdminSystemMcpServer } from "@aibuddy/common";
import { NavPanelHeader } from "@aibuddy/app/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@aibuddy/app/components/layout/page-breadcrumb";
import { Pagination } from "@aibuddy/app/components/pagination";
import { Badge } from "@aibuddy/app/components/ui/badge";
import { Button } from "@aibuddy/app/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@aibuddy/app/components/ui/dialog";
import { Input } from "@aibuddy/app/components/ui/input";
import { SaveButton } from "@aibuddy/app/components/ui/save-button";
import { Skeleton } from "@aibuddy/app/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@aibuddy/app/components/ui/table";
import { McpIcon } from "@aibuddy/app/pages/toolkit/components/mcp-icon";
import { useAdminSystemMcpServers, useAdminUpdateSystemMcpServer } from "@aibuddy/web-admin/hooks/use-admin-mcp";

import { McpCatalogPreview } from "./mcp/mcp-catalog-preview";

export function McpAdminPage() {
  const { t } = useTranslation("admin");
  const [params, setParams] = useSearchParams();
  const search = params.get("q") ?? "";
  const status = params.get("status") ?? "all";
  const auth = params.get("auth") ?? "all";
  const page = Math.max(1, Math.floor(Number(params.get("page"))) || 1);
  const requestedSize = Number(params.get("pageSize"));
  const pageSize = [10, 20, 50, 100].includes(requestedSize) ? requestedSize : 20;
  const { data = [], isLoading, error, refetch } = useAdminSystemMcpServers();
  const update = useAdminUpdateSystemMcpServer();
  const [preview, setPreview] = useState<AdminSystemMcpServer | null>(null);
  const [publication, setPublication] = useState<AdminSystemMcpServer | null>(null);
  const changeFilter = (key: string, value: string) =>
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        next.set(key, value);
        if (key !== "page") next.delete("page");
        return next;
      },
      { replace: true },
    );
  const rows = data.filter(
    (server) =>
      `${server.name} ${server.displayName} ${server.description}`
        .toLocaleLowerCase()
        .includes(search.trim().toLocaleLowerCase()) &&
      (status === "all" || server.enabled === (status === "published")) &&
      (auth === "all" || server.authType === auth),
  );
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const currentPage = Math.min(page, pages);
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <PageBreadcrumb
            items={[{ label: t("sidebar.title"), href: "/admin/users" }, { label: t("mcpCatalog.title") }]}
          />
        }
      />
      <div className="flex-1 overflow-y-auto p-4 sm:p-6">
        <div className="mx-auto max-w-7xl space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h1 className="text-xl font-semibold">{t("mcpCatalog.title")}</h1>
              <p className="text-muted-foreground mt-1 text-sm">{t("mcpCatalog.subtitle")}</p>
            </div>
            <Button asChild>
              <Link to="/admin/mcp/new">
                <Plus className="size-4" />
                {t("mcpCatalog.create")}
              </Link>
            </Button>
          </div>
          <div className="flex flex-wrap gap-3">
            <div className="relative w-full sm:w-72">
              <Search className="text-muted-foreground absolute top-1/2 left-3 size-4 -translate-y-1/2" />
              <Input
                aria-label={t("mcpCatalog.search")}
                placeholder={t("mcpCatalog.search")}
                className="pl-9"
                value={search}
                onChange={(event) => changeFilter("q", event.target.value)}
              />
            </div>
            <select
              aria-label={t("mcpCatalog.status")}
              className="bg-background h-9 rounded-md border px-3 text-sm"
              value={status}
              onChange={(event) => changeFilter("status", event.target.value)}
            >
              <option value="all">{t("mcpCatalog.allStatuses")}</option>
              <option value="published">{t("mcpCatalog.published")}</option>
              <option value="unpublished">{t("mcpCatalog.unpublished")}</option>
            </select>
            <select
              aria-label={t("mcpCatalog.auth")}
              className="bg-background h-9 rounded-md border px-3 text-sm"
              value={auth}
              onChange={(event) => changeFilter("auth", event.target.value)}
            >
              <option value="all">{t("mcpCatalog.allAuth")}</option>
              {["none", "api_key", "bearer_token", "oauth", "custom"].map((value) => (
                <option key={value} value={value}>
                  {t(`mcpCatalog.authTypes.${value}`)}
                </option>
              ))}
            </select>
          </div>
          {isLoading ? (
            <Skeleton className="h-64 w-full" />
          ) : error ? (
            <div role="alert" className="space-y-3 py-12 text-center">
              <p>{error.message}</p>
              <Button variant="outline" onClick={() => void refetch()}>
                {t("mcpCatalog.retry")}
              </Button>
            </div>
          ) : (
            <div className="card overflow-x-auto rounded-xl">
              <Table>
                <TableHeader>
                  <TableRow>
                    {["connector", "identifier", "transport", "auth", "status", "order", "actions"].map((key) => (
                      <TableHead key={key}>{t(`mcpCatalog.${key}`)}</TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.slice((currentPage - 1) * pageSize, currentPage * pageSize).map((server) => (
                    <TableRow key={server.id}>
                      <TableCell>
                        <Link to={`/admin/mcp/${server.id}`} className="flex min-w-52 items-center gap-3 py-2">
                          <span className="bg-muted flex size-10 shrink-0 items-center justify-center rounded-md">
                            <McpIcon icon={server.icon} className="size-6 object-contain" />
                          </span>
                          <span className="min-w-0">
                            <span className="block font-medium">{server.displayName}</span>
                            <span className="text-muted-foreground mt-1 line-clamp-1 max-w-72 text-xs">
                              {server.description || t("mcpCatalog.noDescription")}
                            </span>
                          </span>
                        </Link>
                      </TableCell>
                      <TableCell className="font-mono text-xs">{server.name}</TableCell>
                      <TableCell>{server.transport.type.toUpperCase()}</TableCell>
                      <TableCell className="whitespace-nowrap">
                        {t(`mcpCatalog.authTypes.${server.authType}`)}
                      </TableCell>
                      <TableCell>
                        <Badge variant={server.enabled ? "default" : "secondary"}>
                          {t(server.enabled ? "mcpCatalog.published" : "mcpCatalog.unpublished")}
                        </Badge>
                      </TableCell>
                      <TableCell>{server.sortOrder}</TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1">
                          <Button asChild variant="ghost" size="icon" aria-label={t("mcpCatalog.edit")}>
                            <Link to={`/admin/mcp/${server.id}`}>
                              <SquarePen className="size-4" />
                            </Link>
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={t("mcpCatalog.preview")}
                            onClick={() => setPreview(server)}
                          >
                            <Eye className="size-4" />
                          </Button>
                          <Button variant="outline" size="sm" onClick={() => setPublication(server)}>
                            {t(server.enabled ? "mcpCatalog.unpublish" : "mcpCatalog.publish")}
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                  {!rows.length && (
                    <TableRow>
                      <TableCell colSpan={7} className="text-muted-foreground h-40 text-center">
                        {t(data.length ? "mcpCatalog.noResults" : "mcpCatalog.empty")}
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </div>
          )}
          <Pagination
            page={currentPage}
            pageSize={pageSize}
            total={rows.length}
            disabled={isLoading}
            onPageChange={(value) => changeFilter("page", String(value))}
            onPageSizeChange={(value) => changeFilter("pageSize", String(value))}
          />
        </div>
      </div>
      <Dialog
        open={Boolean(preview)}
        onOpenChange={(open) => {
          if (!open) setPreview(null);
        }}
      >
        <DialogContent aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle>{t("mcpCatalog.preview")}</DialogTitle>
          </DialogHeader>
          {preview && (
            <McpCatalogPreview name={preview.displayName} description={preview.description} icon={preview.icon} />
          )}
        </DialogContent>
      </Dialog>
      <Dialog
        open={Boolean(publication)}
        onOpenChange={(open) => {
          if (!open && !update.isPending) setPublication(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t(publication?.enabled ? "mcpCatalog.unpublish" : "mcpCatalog.publish")}</DialogTitle>
            <DialogDescription>
              {t(publication?.enabled ? "mcpCatalog.unpublishHint" : "mcpCatalog.publishHint", {
                name: publication?.displayName,
              })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" disabled={update.isPending} onClick={() => setPublication(null)}>
              {t("mcpCatalog.cancel")}
            </Button>
            <SaveButton
              pending={update.isPending}
              label={t("mcpCatalog.confirm")}
              onClick={() => {
                if (publication)
                  update.mutate(
                    { id: publication.id, data: { enabled: !publication.enabled } },
                    {
                      onSuccess: () => {
                        setPublication(null);
                        toast.success(t("mcpCatalog.saved"));
                      },
                      onError: (err) => toast.error(err.message),
                    },
                  );
              }}
            />
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
