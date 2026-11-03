import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ShieldCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";

import { Pagination } from "@aibuddy/app/components/pagination";
import { Button } from "@aibuddy/app/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@aibuddy/app/components/ui/table";
import { useSession } from "@aibuddy/app/hooks/use-auth";

import { AccessSnapshot } from "./access-snapshot";
import {
  countDraftChanges,
  DraftFooter,
  Empty,
  Footer,
  Modal,
  ScrollArea,
  SearchField,
  Segments,
  Status,
  Toolbar,
  useAccessData,
  useAccessText,
  Workspace,
} from "./access-ui";
import { ChangeRequestDetail } from "./change-request-detail";
import { RbacHeaderActions } from "./rbac-layout";

const remembered = { search: "", filter: "pending", page: 1, pageSize: 20 };
export function ChangesPage() {
  const data = useAccessData(),
    text = useAccessText(),
    { i18n } = useTranslation("rbac"),
    session = useSession(),
    [params, setParams] = useSearchParams();
  const [state, setState] = useState(() => ({ ...remembered })),
    [draftOpen, setDraftOpen] = useState(false);
  const initial = Number(params.get("request"));
  const [selected, setSelected] = useState<number | undefined>(
    Number.isSafeInteger(initial) && initial > 0 ? initial : undefined,
  );
  function patch(value: Partial<typeof state>) {
    Object.assign(remembered, state, value);
    setState({ ...remembered });
  }
  const list = useQuery({
    queryKey: ["rbac", "change-requests", { ...state, user: session.data?.id }],
    queryFn: () =>
      data.client.listChangeRequests({
        page: state.page,
        pageSize: state.pageSize,
        search: state.search.trim() || undefined,
        status: state.filter === "pending" ? "submitted" : undefined,
        authorId: state.filter === "mine" ? session.data?.id : undefined,
      }),
    enabled: !!session.data?.id,
    placeholderData: (previous) => previous,
  });
  const count = countDraftChanges(data.draft.data?.draft);
  const close = () => {
    setSelected(undefined);
    if (params.has("request")) {
      const next = new URLSearchParams(params);
      next.delete("request");
      setParams(next, { replace: true });
    }
  };
  return (
    <>
      {data.canManage && count > 0 && (
        <RbacHeaderActions>
          <Button size="sm" variant="outline" onClick={() => setDraftOpen(true)}>
            {text("changeReview.draft", { count })}
          </Button>
        </RbacHeaderActions>
      )}
      <Workspace>
        <div className="flex min-h-0 flex-1 flex-col" data-testid="changes-workspace">
          <Toolbar className="border-0">
            <SearchField
              value={state.search}
              onChange={(search) => patch({ search, page: 1 })}
              placeholder={text("searchChanges")}
            />
            <Segments
              value={state.filter}
              onChange={(filter) => patch({ filter, page: 1 })}
              items={[
                { value: "pending", label: text("changeReview.pending") },
                { value: "mine", label: text("mine") },
                { value: "all", label: text("all") },
              ]}
            />
          </Toolbar>
          <ScrollArea memory={`changes:${state.page}:${state.pageSize}:${state.search}:${state.filter}`}>
            {list.isLoading || list.error ? (
              <Empty loading={list.isLoading} error={list.error} retry={() => void list.refetch()} />
            ) : (
              <>
                <Table data-dense className="min-w-[750px] table-fixed [&_td]:whitespace-normal">
                  <colgroup>
                    <col className="w-[44%]" />
                    <col className="w-[26%]" />
                    <col className="w-[20%]" />
                    <col className="w-[10%]" />
                  </colgroup>
                  <TableHeader className="bg-card sticky top-0 z-10 [&_th]:border-b-0">
                    <TableRow className="bg-muted/40 hover:bg-muted/40">
                      {["change", "changeReview.impact", "author", "actions"].map((key) => (
                        <TableHead key={key} className={key === "actions" ? "text-right" : ""}>
                          {text(key)}
                        </TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {list.data?.items.map((request) => (
                      <TableRow key={request.id}>
                        <TableCell>
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              className="text-left font-medium break-words hover:underline"
                              onClick={() => setSelected(request.id)}
                            >
                              {request.reason || text("changeReview.noReason")}
                            </button>
                            <Status value={request.status} />
                          </div>
                          <p className="text-muted-foreground mt-2 text-[11px]">
                            #{request.id} ·{" "}
                            {new Date(request.createdAt).toLocaleString(i18n.resolvedLanguage ?? i18n.language)}
                            {request.authorId === session.data?.id && ` · ${text("changeReview.own")}`}
                          </p>
                        </TableCell>
                        <TableCell>
                          {request.impact ? (
                            <>
                              <div className="flex flex-wrap items-center gap-2 text-xs">
                                <span className="text-[var(--token-success-dark)] dark:text-[var(--token-success)]">
                                  +{request.impact.addedPermissionIds.length}
                                </span>
                                <span className="text-destructive">−{request.impact.removedPermissionIds.length}</span>
                                <span className="text-muted-foreground">{text("capability")}</span>
                              </div>
                              <p className="text-muted-foreground mt-2 text-[11px]">
                                {text("changeReview.members", { count: request.impact.affectedUsers })}
                              </p>
                            </>
                          ) : (
                            <span className="text-muted-foreground text-xs">
                              {text("changeReview.snapshotMissing")}
                            </span>
                          )}
                        </TableCell>
                        <TableCell className="text-muted-foreground">
                          {request.authorName ?? request.authorId}
                        </TableCell>
                        <TableCell className="text-right">
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 text-xs"
                            onClick={() => setSelected(request.id)}
                          >
                            {text(
                              ["pending", "submitted"].includes(request.status) ? "changeReview.review" : "details",
                            )}
                          </Button>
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
                {text("changeReview.selfHelp")}
              </p>
              <Pagination
                page={state.page}
                pageSize={state.pageSize}
                total={list.data?.total ?? 0}
                onPageChange={(page) => patch({ page })}
                onPageSizeChange={(pageSize) => patch({ pageSize, page: 1 })}
                pageSizeOptions={[10, 20, 50]}
                simple
                disabled={list.isFetching}
              />
            </div>
          </Footer>
        </div>
        {selected !== undefined && <ChangeRequestDetail key={selected} id={selected} onClose={close} />}
        {draftOpen && (
          <Modal
            title={text("changeReview.draft", { count })}
            memory="change-draft"
            className="h-[min(600px,calc(100dvh-2rem))]"
            onClose={() => setDraftOpen(false)}
            footer={
              <div className="w-full">
                <DraftFooter draft={data.draft.data?.draft} client={data.client} canManage={data.canManage} />
              </div>
            }
          >
            <AccessSnapshot value={data.draft.data?.draft} />
          </Modal>
        )}
      </Workspace>
    </>
  );
}
