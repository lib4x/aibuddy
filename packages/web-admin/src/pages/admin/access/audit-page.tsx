import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ShieldCheck, SlidersHorizontal, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";

import type { RbacAuditEntry, RbacAuditQuery } from "@aibuddy/common";
import { Pagination } from "@aibuddy/app/components/pagination";
import { Button } from "@aibuddy/app/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@aibuddy/app/components/ui/popover";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@aibuddy/app/components/ui/table";
import { useRolePresentation } from "@aibuddy/app/hooks/use-role-presentation";

import { AccessSnapshot } from "./access-snapshot";
import {
  Choice,
  Empty,
  Field,
  Footer,
  linkClass,
  Modal,
  ScrollArea,
  SearchField,
  Status,
  Toolbar,
  useAccessData,
  useAccessText,
  Workspace,
} from "./access-ui";
import { computeAuditResult, getAuditRequestId } from "./audit-model";
import { ChangeRequestDetail } from "./change-request-detail";
import { RbacHeaderActions } from "./rbac-layout";

type AuditFilters = {
  search: string;
  type: string;
  result: "" | NonNullable<RbacAuditQuery["result"]>;
  actor: string;
  period: string;
  since?: string;
  page: number;
  pageSize: number;
  requestId?: number;
};
const remembered: AuditFilters = { search: "", type: "", result: "", actor: "", period: "", page: 1, pageSize: 20 };
export function AuditPage() {
  const data = useAccessData(),
    text = useAccessText(),
    { t, i18n } = useTranslation("rbac"),
    presentRole = useRolePresentation(),
    [params, setParams] = useSearchParams();
  const urlValue = Number(params.get("request")),
    urlRequest = Number.isSafeInteger(urlValue) && urlValue > 0 ? urlValue : undefined;
  const [state, setState] = useState<AuditFilters>(() => ({
    ...remembered,
    ...(urlRequest ? { requestId: urlRequest, page: 1 } : {}),
  }));
  const [selected, setSelected] = useState<RbacAuditEntry>(),
    [related, setRelated] = useState<number>();
  useEffect(() => {
    if (urlRequest)
      setState((previous) => {
        if (previous.requestId === urlRequest) return previous;
        const next = { ...previous, requestId: urlRequest, page: 1 };
        Object.assign(remembered, next);
        return next;
      });
  }, [urlRequest]);
  function patch(value: Partial<AuditFilters>) {
    const next = { ...state, ...value };
    Object.assign(remembered, next);
    setState(next);
  }
  const search = state.search.trim().replace(/^#/, "");
  const translatedEvents = t("studio.events", { returnObjects: true }) as Record<string, string>;
  const actionKeys = search
    ? Object.entries(translatedEvents)
        .filter(([, label]) => label.toLowerCase().includes(search.toLowerCase()))
        .map(([key]) => key)
    : [];
  const list = useQuery({
    queryKey: ["rbac", "audit-log", { ...state, actionKeys }],
    queryFn: () =>
      data.client.listAuditLog({
        page: state.page,
        pageSize: state.pageSize,
        search: search || undefined,
        actionKeys: actionKeys.length ? actionKeys : undefined,
        targetType: state.type || undefined,
        requestId: state.requestId,
        result: state.result || undefined,
        actorId: state.actor || undefined,
        since: state.since,
      }),
    placeholderData: (previous) => previous,
  });
  const actionName = (action: string) => t(`studio.events.${action.replaceAll(".", "_")}`, action);
  const objectType = (value: string) => t(`audit.type.${value}`, value);
  const targetName = (entry: RbacAuditEntry) => {
    if (entry.targetType === "role") {
      const role = data.roles.data?.find((role) => role.id === entry.targetId);
      return role ? presentRole(role).name : entry.targetId;
    }
    if (entry.targetType === "org")
      return data.orgs.data?.find((org) => org.id === entry.targetId)?.name ?? entry.targetId;
    if (entry.targetType === "rule")
      return data.rules.data?.find((rule) => rule.id === entry.targetId)?.name ?? entry.targetId;
    if (entry.targetType === "user" || entry.targetType === "user_role") {
      const [id, roleId] = entry.targetId.split(":");
      const name = data.directory.data?.users.find((user) => user.id === id)?.name ?? id;
      const role = data.roles.data?.find((role) => role.id === roleId);
      return role ? `${name} · ${presentRole(role).name}` : name;
    }
    return entry.targetType === "change_request"
      ? text("changeReview.detailsTitle", { id: entry.targetId })
      : entry.targetId;
  };
  const advancedCount = [state.type, state.actor, state.period].filter(Boolean).length;
  const actors = new Map([
    ...(data.directory.data?.users ?? []).map((user) => [user.id, user.name] as const),
    ...(list.data?.items ?? []).map((entry) => [entry.actorId, entry.actorName ?? entry.actorId] as const),
  ]);
  if (state.actor && !actors.has(state.actor)) actors.set(state.actor, state.actor);
  const date = (at: string) => new Date(at).toLocaleString(i18n.resolvedLanguage ?? i18n.language);
  const linked = selected ? getAuditRequestId(selected) : undefined;
  return (
    <>
      {state.requestId && (
        <RbacHeaderActions>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              patch({ requestId: undefined, page: 1 });
              const next = new URLSearchParams(params);
              next.delete("request");
              setParams(next, { replace: true });
            }}
          >
            <X className="size-3.5" />
            {text("clearRequestFilter", { id: state.requestId })}
          </Button>
        </RbacHeaderActions>
      )}
      <Workspace>
        <div className="flex min-h-0 flex-1 flex-col" data-testid="audit-workspace">
          <Toolbar className="border-0">
            <SearchField
              value={state.search}
              onChange={(search) => patch({ search: search.slice(0, 200), page: 1 })}
              placeholder={text("searchAudit")}
            />
            <Choice
              label={text("result")}
              value={state.result}
              onChange={(result) => patch({ result: result as AuditFilters["result"], page: 1 })}
              options={[
                { value: "", label: text("allResults") },
                ...["success", "conflict", "failed"].map((value) => ({
                  value,
                  label: text(value === "failed" ? "auditRecord.failed" : `status.${value}`),
                })),
              ]}
            />
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="outline" size="sm" className="h-8 shrink-0 text-xs">
                  <SlidersHorizontal className="size-3.5" />
                  {text("auditRecord.filters")}
                  {advancedCount > 0 && (
                    <span className="bg-muted rounded-sm px-1.5 tabular-nums">{advancedCount}</span>
                  )}
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-80 max-w-[calc(100vw-2rem)] space-y-4">
                <h3 className="text-sm font-medium">{text("auditRecord.filters")}</h3>
                <Field label={text("objectType")}>
                  <Choice
                    label={text("objectType")}
                    value={state.type}
                    onChange={(type) => patch({ type, page: 1 })}
                    options={[
                      { value: "", label: text("allObjects") },
                      ...["role", "org", "rule", "user", "user_role", "change_request"].map((value) => ({
                        value,
                        label: objectType(value),
                      })),
                    ]}
                  />
                </Field>
                <Field label={text("actor")}>
                  <Choice
                    label={text("actor")}
                    value={state.actor}
                    onChange={(actor) => patch({ actor, page: 1 })}
                    options={[
                      { value: "", label: text("allActors") },
                      ...[...actors].map(([value, label]) => ({ value, label })),
                    ]}
                  />
                </Field>
                <Field label={text("period")}>
                  <Choice
                    label={text("period")}
                    value={state.period}
                    onChange={(period) =>
                      patch({
                        period,
                        since: period ? new Date(Date.now() - Number(period) * 86400000).toISOString() : undefined,
                        page: 1,
                      })
                    }
                    options={[
                      { value: "", label: text("allTime") },
                      { value: "7", label: text("last7Days") },
                      { value: "30", label: text("last30Days") },
                    ]}
                  />
                </Field>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    patch({ search: "", type: "", result: "", actor: "", period: "", since: undefined, page: 1 })
                  }
                >
                  {text("auditRecord.reset")}
                </Button>
              </PopoverContent>
            </Popover>
          </Toolbar>
          <ScrollArea
            memory={`audit:${state.page}:${state.pageSize}:${state.search}:${state.type}:${state.result}:${state.actor}:${state.period}:${state.requestId ?? ""}`}
          >
            {list.isLoading || list.error ? (
              <Empty loading={list.isLoading} error={list.error} retry={() => void list.refetch()} />
            ) : (
              <>
                <Table data-dense className="min-w-[820px] table-fixed [&_td]:whitespace-normal">
                  <colgroup>
                    <col className="w-[17%]" />
                    <col className="w-[12%]" />
                    <col className="w-[22%]" />
                    <col className="w-[28%]" />
                    <col className="w-[12%]" />
                    <col className="w-[9%]" />
                  </colgroup>
                  <TableHeader className="bg-card sticky top-0 z-10 [&_th]:border-b-0">
                    <TableRow className="bg-muted/40 hover:bg-muted/40">
                      {["time", "actor", "action", "object", "result", "details"].map((key) => (
                        <TableHead key={key} className={key === "details" ? "text-right" : ""}>
                          {text(key)}
                        </TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {list.data?.items.map((entry) => (
                      <TableRow key={entry.id}>
                        <TableCell className="text-muted-foreground text-[11px] tabular-nums">
                          <span className="block">
                            {new Date(entry.at).toLocaleDateString(i18n.resolvedLanguage ?? i18n.language)}
                          </span>
                          <span className="mt-1 block">
                            {new Date(entry.at).toLocaleTimeString(i18n.resolvedLanguage ?? i18n.language)}
                          </span>
                        </TableCell>
                        <TableCell className="break-words">{entry.actorName ?? entry.actorId}</TableCell>
                        <TableCell className="break-words">{actionName(entry.action)}</TableCell>
                        <TableCell>
                          <span className="break-words">{targetName(entry)}</span>
                          <p className="text-muted-foreground mt-1.5 text-[10px] break-words">
                            {objectType(entry.targetType)} · {entry.targetId}
                          </p>
                        </TableCell>
                        <TableCell>
                          <Status
                            value={computeAuditResult(entry)}
                            label={computeAuditResult(entry) === "failed" ? text("auditRecord.failed") : undefined}
                          />
                        </TableCell>
                        <TableCell className="text-right">
                          <button className={linkClass} onClick={() => setSelected(entry)}>
                            {text("auditRecord.view")}
                          </button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                {!list.data?.items.length && <Empty />}
              </>
            )}
          </ScrollArea>
          <Footer className="h-24 max-md:h-24">
            <div className="flex h-full w-full flex-col justify-center gap-2">
              <p className="text-muted-foreground flex items-center gap-2 text-[11px]">
                <ShieldCheck className="size-3.5" />
                {text("auditRecord.readonly")}
              </p>
              <Pagination
                page={state.page}
                pageSize={state.pageSize}
                total={list.data?.total ?? 0}
                onPageChange={(page) => patch({ page })}
                onPageSizeChange={(pageSize) => patch({ pageSize, page: 1 })}
                pageSizeOptions={[10, 20, 50, 100]}
                simple
                disabled={list.isFetching}
              />
            </div>
          </Footer>
        </div>
        {selected && (
          <Modal
            wide
            memory={`audit-record:${selected.id}`}
            className="h-[min(640px,calc(100dvh-2rem))]"
            title={actionName(selected.action)}
            description={`${selected.actorName ?? selected.actorId} · ${date(selected.at)}`}
            onClose={() => setSelected(undefined)}
            footer={
              <>
                {linked && (
                  <Button variant="ghost" className="sm:mr-auto" onClick={() => setRelated(linked)}>
                    {text("relatedChange")}
                  </Button>
                )}
                <Button variant="outline" onClick={() => setSelected(undefined)}>
                  {text("close")}
                </Button>
              </>
            }
          >
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-medium">{targetName(selected)}</p>
                <Status
                  value={computeAuditResult(selected)}
                  label={computeAuditResult(selected) === "failed" ? text("auditRecord.failed") : undefined}
                />
              </div>
              <p className="text-muted-foreground text-[11px] break-words">
                {text("auditRecord.record", { id: selected.id })} · {objectType(selected.targetType)} ·{" "}
                {selected.targetId}
              </p>
              {linked && <p className="text-muted-foreground text-xs">{text("auditRecord.request", { id: linked })}</p>}
              <div className="grid gap-5 sm:grid-cols-2">
                {[
                  { key: "before", value: selected.before },
                  { key: "after", value: selected.after },
                ].map((item) => (
                  <section key={item.key} className="min-w-0 space-y-3">
                    <h3 className="text-xs font-medium">{text(item.key)}</h3>
                    {item.value === null || item.value === undefined ? (
                      <p className="bg-muted/35 text-muted-foreground rounded-md p-4 text-xs leading-relaxed">
                        {text(item.key === "before" ? "auditRecord.noBefore" : "auditRecord.noAfter")}
                      </p>
                    ) : (
                      <AccessSnapshot value={item.value} />
                    )}
                  </section>
                ))}
              </div>
              <p className="text-muted-foreground text-xs leading-relaxed">{text("auditRecord.detailHelp")}</p>
            </div>
          </Modal>
        )}
        {related && (
          <ChangeRequestDetail
            key={related}
            id={related}
            onClose={() => setRelated(undefined)}
            onViewAudit={(requestId) => {
              setRelated(undefined);
              setSelected(undefined);
              patch({ requestId, page: 1 });
              const next = new URLSearchParams(params);
              next.set("request", String(requestId));
              setParams(next);
            }}
          />
        )}
      </Workspace>
    </>
  );
}
