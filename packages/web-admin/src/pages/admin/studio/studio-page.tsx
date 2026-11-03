import { useMemo, useState } from "react";
import { AlertCircle, ArrowUpRight, Blocks, Cpu, EllipsisVertical, Plus, Power, Search, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { toast } from "sonner";

import { TOOL_CONFIG_METAS, type Agent } from "@aibuddy/common";
import { AgentAvatar } from "@aibuddy/app/components/agent-avatar";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@aibuddy/app/components/ui/dropdown-menu";
import { SaveButton } from "@aibuddy/app/components/ui/save-button";
import { ScrollArea } from "@aibuddy/app/components/ui/scroll-area";
import { SegmentedControl } from "@aibuddy/app/components/ui/segmented-control";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@aibuddy/app/components/ui/select";
import { Skeleton } from "@aibuddy/app/components/ui/skeleton";
import { useAllAgentList, useDeleteAgent, useUpdateAgent } from "@aibuddy/app/hooks/queries/use-agent";
import { useModelList } from "@aibuddy/app/hooks/queries/use-model";
import { cn } from "@aibuddy/app/lib/utils";
import { FilterBarSearch } from "@aibuddy/web-admin/components/filter-bar";

type StatusFilter = "all" | "active" | "inactive";
type SortOrder = "name" | "newest" | "category" | "model";

export function StudioPage() {
  const { t } = useTranslation("admin");
  const { t: ts } = useTranslation("studio");
  const { data: agents = [], isLoading, error, refetch } = useAllAgentList();
  const models = useModelList();
  const update = useUpdateAgent();
  const remove = useDeleteAgent();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [sort, setSort] = useState<SortOrder>("name");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [deleting, setDeleting] = useState<Agent | null>(null);
  const inUse = Boolean(deleting && !deleting.isBuiltin && deleting.teamCount > 0);
  const blocked = Boolean(deleting?.isBuiltin || inUse);
  const busy = update.isPending || remove.isPending;
  const active = agents.filter((agent) => agent.isActive).length;
  const filtered = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return agents
      .filter(
        (agent) =>
          (!query || `${agent.name} ${agent.slug} ${agent.description ?? ""}`.toLocaleLowerCase().includes(query)) &&
          (status === "all" || agent.isActive === (status === "active")),
      )
      .sort((a, b) =>
        sort === "newest"
          ? b.createdAt.localeCompare(a.createdAt)
          : sort === "category"
            ? (a.category ?? "general").localeCompare(b.category ?? "general") || a.name.localeCompare(b.name)
            : sort === "model"
              ? (a.modelId ?? "").localeCompare(b.modelId ?? "") || a.name.localeCompare(b.name)
              : a.name.localeCompare(b.name),
      );
  }, [agents, search, status, sort]);
  const currentPage = Math.min(page, Math.max(1, Math.ceil(filtered.length / pageSize)));
  function setActive(agent: Agent, isActive: boolean) {
    update.mutate(
      { idOrSlug: agent.id, data: { isActive } },
      {
        onSuccess: () => {
          setDeleting(null);
          toast.success(ts(isActive ? "workbench.enabled" : "workbench.disabled"));
        },
        onError: (cause) => toast.error(cause.message),
      },
    );
  }
  return (
    <div className="bg-muted/15 @container flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <PageBreadcrumb items={[{ label: t("sidebar.title"), href: "/admin/users" }, { label: ts("page.title") }]} />
        }
      />
      <ScrollArea className="min-h-0 flex-1">
        <div className="mx-auto w-full max-w-6xl px-5 py-4 sm:px-8">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h1 className="text-xl font-semibold tracking-tight">{ts("catalog.title")}</h1>
              <p className="text-muted-foreground mt-1 text-sm leading-5">{ts("catalog.description")}</p>
            </div>
            <Button asChild size="sm">
              <Link to="/admin/studio/new">
                <Plus className="size-4" />
                {ts("page.newAgent")}
              </Link>
            </Button>
          </div>
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <SegmentedControl
              value={status}
              onChange={(value) => {
                setStatus(value);
                setPage(1);
              }}
              options={(["all", "active", "inactive"] as const).map((value) => ({
                value,
                label: t(`agents.listFilter${value.charAt(0).toUpperCase()}${value.slice(1)}`),
                badge: value === "all" ? agents.length : value === "active" ? active : agents.length - active,
              }))}
            />
            <div className="flex w-full flex-wrap items-center gap-2 sm:ml-auto sm:w-auto">
              <FilterBarSearch
                value={search}
                onChange={(value) => {
                  setSearch(value);
                  setPage(1);
                }}
                placeholder={ts("catalog.search")}
                className="max-w-none flex-1 sm:w-56 sm:flex-none"
              />
              <Select
                value={sort}
                onValueChange={(value) => {
                  setSort(value as SortOrder);
                  setPage(1);
                }}
              >
                <SelectTrigger className="h-8 w-36 text-xs" aria-label={ts("catalog.sort")}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(["name", "newest", "category", "model"] as const).map((value) => (
                    <SelectItem key={value} value={value}>
                      {ts(`catalog.sortBy.${value}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          {error ? (
            <div role="alert" className="text-destructive flex flex-col items-center gap-3 py-20">
              <AlertCircle className="size-7" />
              <p className="text-sm">{error.message}</p>
              <Button variant="outline" onClick={() => void refetch()}>
                {ts("workbench.retry")}
              </Button>
            </div>
          ) : isLoading ? (
            <div className="grid gap-2 @2xl:grid-cols-2 @5xl:grid-cols-3">
              {Array.from({ length: 4 }, (_, index) => (
                <Skeleton key={index} className="h-44 rounded-xl" />
              ))}
            </div>
          ) : !filtered.length ? (
            <div className="text-muted-foreground flex flex-col items-center gap-3 py-20">
              <Search className="size-7" />
              <h2 className="text-foreground text-base font-medium">{ts("catalog.empty")}</h2>
              <p className="text-sm">{ts("catalog.emptyHint")}</p>
            </div>
          ) : (
            <div className="grid items-stretch gap-2 @2xl:grid-cols-2 @5xl:grid-cols-3">
              {filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize).map((agent) => {
                const keys = agent.tools?.filter((key) => key !== "*") ?? [];
                const defaults = !agent.tools?.length || agent.tools.includes("*");
                const names = keys.slice(0, 3).map((key) =>
                  ts(`toolPicker.names.${key}`, {
                    defaultValue: TOOL_CONFIG_METAS.find((meta) => meta.key === key)?.label ?? key,
                  }),
                );
                const model =
                  models.data?.find((item) => item.id === agent.modelId || item.slug === agent.modelId)?.name ??
                  agent.modelId ??
                  ts("editor.model.default");
                return (
                  <article
                    key={agent.id}
                    className="card group flex min-w-0 flex-col overflow-hidden rounded-xl transition-transform motion-safe:hover:-translate-y-0.5"
                  >
                    <div className="flex flex-1 flex-col p-3">
                      <div className="flex items-start gap-2.5">
                        <AgentAvatar
                          name={agent.name}
                          avatar={agent.avatar}
                          shape="square"
                          flat
                          className="size-9 shrink-0 rounded-md"
                        />
                        <div className="min-w-0 flex-1">
                          <Link
                            to={`/admin/studio/${agent.id}`}
                            className="hover:text-primary focus-visible:outline-ring rounded-sm text-sm font-semibold tracking-tight break-words focus-visible:outline-2"
                          >
                            {agent.name}
                          </Link>
                          <p className="text-muted-foreground mt-0.5 truncate font-mono text-xs" title={agent.slug}>
                            {agent.slug}
                          </p>
                        </div>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button
                              size="icon-xs"
                              variant="ghost"
                              aria-label={ts("catalog.actions", { name: agent.name })}
                            >
                              <EllipsisVertical className="text-muted-foreground size-4" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem disabled={busy} onSelect={() => setActive(agent, !agent.isActive)}>
                              <Power className="size-4" />
                              {ts(agent.isActive ? "workspace.disable" : "catalog.enable")}
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem variant="destructive" onSelect={() => setDeleting(agent)}>
                              <Trash2 className="size-4" />
                              {t("agents.delete")}
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                      <p
                        className="text-muted-foreground mt-2 line-clamp-2 text-sm leading-5 break-words"
                        title={agent.description ?? undefined}
                      >
                        {agent.description || ts("agentCard.noDescription")}
                      </p>
                      <div className="text-muted-foreground mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                        <span className="inline-flex min-w-0 items-center gap-1.5" title={model}>
                          <Cpu className="size-3.5 shrink-0" />
                          <span className="max-w-44 truncate">{model}</span>
                        </span>
                        <span
                          className="inline-flex min-w-0 items-center gap-1.5"
                          title={defaults ? ts("toolPicker.defaultTitle") : names.join(" · ")}
                        >
                          <Blocks className="size-3.5 shrink-0" />
                          {ts(defaults ? "workbench.toolsDefault" : "workbench.toolsCount", { count: keys.length })}
                        </span>
                      </div>
                      {!defaults && (
                        <p className="text-muted-foreground mt-1 truncate text-xs" title={names.join(" · ")}>
                          {names.join(" · ")}
                          {keys.length > 3 ? ` · ${ts("toolPicker.moreTools", { count: keys.length - 3 })}` : ""}
                        </p>
                      )}
                    </div>
                    <div className="bg-muted/20 flex flex-wrap items-center justify-between gap-2 border-t px-3 py-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge
                          variant="secondary"
                          className={cn(
                            "gap-1.5 text-xs font-normal",
                            agent.isActive ? "bg-primary/10 text-primary" : "text-muted-foreground",
                          )}
                        >
                          <span className="size-1 rounded-full bg-current" />
                          {ts(agent.isActive ? "workbench.active" : "workbench.inactive")}
                        </Badge>
                        <span className="text-muted-foreground text-xs">
                          {t(`agentCategory.${agent.category ?? "general"}`, {
                            ns: "common",
                            defaultValue: agent.category ?? "general",
                          })}
                        </span>
                        {agent.isBuiltin && (
                          <Badge variant="outline" className="text-xs font-normal">
                            {t("agents.builtin")}
                          </Badge>
                        )}
                      </div>
                      <Link
                        to={`/admin/studio/${agent.id}`}
                        className="hover:text-primary focus-visible:outline-ring inline-flex items-center gap-2 rounded-sm text-xs font-medium focus-visible:outline-2"
                      >
                        {ts("catalog.open")}
                        <ArrowUpRight className="size-3.5" />
                      </Link>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
          {!error && !isLoading && (
            <div className="mt-4 space-y-3">
              <p className="text-muted-foreground text-xs">{ts("catalog.footer")}</p>
              <Pagination
                page={currentPage}
                pageSize={pageSize}
                total={filtered.length}
                onPageChange={setPage}
                onPageSizeChange={(size) => {
                  setPageSize(size);
                  setPage(1);
                }}
              />
            </div>
          )}
        </div>
      </ScrollArea>
      <Dialog
        open={Boolean(deleting)}
        onOpenChange={(open) => {
          if (!open && !busy) setDeleting(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t(blocked ? "agents.deleteBlockedTitle" : "agents.deleteTitle")}</DialogTitle>
            <DialogDescription>
              {blocked
                ? t(deleting?.isBuiltin ? "agents.deleteBuiltin" : "agents.deleteInUse")
                : t("agents.deleteDescription", { name: deleting?.name })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setDeleting(null)}>
              {t(blocked ? "agents.gotIt" : "agents.cancel")}
            </Button>
            {blocked ? (
              inUse &&
              deleting?.isActive && (
                <SaveButton
                  label={t("agents.disableInstead")}
                  icon={Power}
                  pending={update.isPending}
                  disabled={busy}
                  onClick={() => deleting && setActive(deleting, false)}
                />
              )
            ) : (
              <SaveButton
                label={t("agents.delete")}
                icon={Trash2}
                variant="destructive"
                className="bg-destructive hover:bg-destructive/90 text-white"
                pending={remove.isPending}
                disabled={busy}
                onClick={() => {
                  if (deleting)
                    remove.mutate(deleting.id, {
                      onSuccess: () => {
                        toast.success(t("agents.deleteToast", { name: deleting.name }));
                        setDeleting(null);
                      },
                      onError: (cause) => toast.error(cause.message),
                    });
                }}
              />
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
