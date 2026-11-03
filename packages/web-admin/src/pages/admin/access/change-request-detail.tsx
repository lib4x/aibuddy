import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ShieldAlert, ShieldCheck, Undo2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Badge } from "@aibuddy/app/components/ui/badge";
import { Button } from "@aibuddy/app/components/ui/button";
import { SaveButton } from "@aibuddy/app/components/ui/save-button";
import { Textarea } from "@aibuddy/app/components/ui/textarea";
import { useRouter } from "@aibuddy/app/context/router-context";
import { useSession } from "@aibuddy/app/hooks/use-auth";

import { AccessSnapshot } from "./access-snapshot";
import { Empty, Field, Modal, Status, useAccessData, useAccessMutation, useAccessText } from "./access-ui";

export function ChangeRequestDetail({
  id,
  onClose,
  onViewAudit,
}: {
  id: number;
  onClose: () => void;
  onViewAudit?: (id: number) => void;
}) {
  const data = useAccessData(),
    text = useAccessText(),
    { t, i18n } = useTranslation("rbac"),
    session = useSession(),
    { navigate } = useRouter();
  const [reason, setReason] = useState(""),
    [withdraw, setWithdraw] = useState(false);
  const detail = useQuery({
    queryKey: ["rbac", "change-requests", id],
    queryFn: () => data.client.getChangeRequest(id),
  });
  const impact = useQuery({
    queryKey: ["rbac", "change-preview", id, detail.data?.updatedAt],
    queryFn: () => data.client.previewChangeRequest(id),
    enabled: !!detail.data,
  });
  const request = detail.data,
    pending = !!request && ["pending", "submitted"].includes(request.status),
    own = !!request && request.authorId === session.data?.id;
  const stale = pending && !!impact.data && (impact.data.stale || impact.data.version !== data.directory.data?.version);
  const apply = useAccessMutation((action: "approve" | "reject" | "withdraw") =>
    action === "approve"
      ? data.client.approveChangeRequest(id, {
          expectedVersion: impact.data!.version,
          reason: reason.trim() || undefined,
        })
      : action === "reject"
        ? data.client.rejectChangeRequest(id, reason.trim())
        : data.client.withdrawChangeRequest(id),
  );
  const close = () => {
    if (!apply.isPending) onClose();
  };
  const permissionName = (key: string) => t(`capability.${key.replaceAll(":", "_")}`, key);
  const date = (value: string) => new Date(value).toLocaleString(i18n.resolvedLanguage ?? i18n.language);
  return (
    <Modal
      wide
      memory={`change-request:${id}:${withdraw ? "withdraw" : "details"}`}
      className="h-[min(760px,calc(100dvh-2rem))]"
      title={request?.reason || text("changeReview.detailsTitle", { id })}
      description={
        request
          ? `#${id} · ${text("changeReview.submittedBy", { name: request.authorName ?? request.authorId, time: date(request.createdAt) })}`
          : text("changeReview.detailsTitle", { id })
      }
      onClose={close}
      footer={
        <>
          <Button
            variant="ghost"
            size="sm"
            className="sm:mr-auto"
            disabled={apply.isPending}
            onClick={() => (onViewAudit ? onViewAudit(id) : navigate(`/admin/access/audit?request=${id}`))}
          >
            {text("relatedAudit")}
          </Button>
          {pending && data.canManage ? (
            own ? (
              <>
                <Button
                  variant="outline"
                  disabled={apply.isPending}
                  onClick={() => (withdraw ? setWithdraw(false) : close())}
                >
                  {text(withdraw ? "changeReview.back" : "close")}
                </Button>
                <SaveButton
                  variant="outline"
                  className="bg-background text-destructive hover:bg-destructive/10"
                  label={text(withdraw ? "changeReview.withdrawConfirm" : "withdraw")}
                  icon={Undo2}
                  pending={apply.isPending}
                  onClick={() => (withdraw ? apply.mutate("withdraw", { onSuccess: onClose }) : setWithdraw(true))}
                />
              </>
            ) : (
              <>
                <SaveButton
                  variant="outline"
                  className="bg-background text-destructive hover:bg-destructive/10"
                  label={text("reject")}
                  pending={apply.isPending}
                  disabled={!reason.trim()}
                  onClick={() => apply.mutate("reject", { onSuccess: onClose })}
                />
                <SaveButton
                  label={text("changeReview.approve")}
                  icon={ShieldCheck}
                  pending={apply.isPending}
                  disabled={!impact.data || impact.isFetching || !!impact.error || stale || !data.directory.data}
                  onClick={() => apply.mutate("approve", { onSuccess: onClose })}
                />
              </>
            )
          ) : (
            <Button variant="outline" onClick={close}>
              {text("close")}
            </Button>
          )}
        </>
      }
    >
      {!request ? (
        <Empty loading={detail.isLoading} error={detail.error} retry={() => void detail.refetch()} />
      ) : (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Status value={request.status} />
            {request.reviewedAt && (
              <p className="text-muted-foreground text-xs">
                {text("changeReview.reviewedBy", {
                  name:
                    data.directory.data?.users.find((user) => user.id === request.reviewedBy)?.name ??
                    request.reviewedBy ??
                    "",
                  time: date(request.reviewedAt),
                })}
              </p>
            )}
          </div>
          {withdraw && (
            <p className="bg-muted/40 flex items-start gap-2 rounded-md p-4 text-xs leading-relaxed">
              <Undo2 className="size-4 shrink-0" />
              {text("changeReview.withdrawHelp")}
            </p>
          )}
          <section className="space-y-4">
            <h3 className="text-sm font-medium">{text("changeReview.impactTitle")}</h3>
            {impact.isLoading || impact.error ? (
              <Empty loading={impact.isLoading} error={impact.error} retry={() => void impact.refetch()} />
            ) : (
              impact.data && (
                <>
                  <div className="bg-muted/40 grid grid-cols-3 gap-3 rounded-md p-4">
                    {[
                      { key: "added", count: impact.data.addedPermissionIds.length },
                      { key: "removed", count: impact.data.removedPermissionIds.length },
                      { key: "members", count: impact.data.affectedUsers },
                    ].map((item) => (
                      <div key={item.key}>
                        <p className="text-muted-foreground text-[11px]">
                          {text(`changeReview.${item.key}`, { count: item.count })}
                        </p>
                        <p className="mt-2 text-2xl font-semibold tabular-nums">{item.count}</p>
                      </div>
                    ))}
                  </div>
                  <p className="text-muted-foreground text-xs leading-relaxed">
                    {text(pending ? "changeReview.sourceNote" : "changeReview.snapshot")}
                  </p>
                  {stale && (
                    <p
                      role="alert"
                      className="bg-destructive/10 text-destructive rounded-md p-3 text-xs leading-relaxed"
                    >
                      {text("changeReview.stale")}
                    </p>
                  )}
                  {impact.data.highRiskItems > 0 && (
                    <p className="flex items-center gap-2 text-xs text-[var(--token-warning-dark)] dark:text-[var(--token-warning)]">
                      <ShieldAlert className="size-4" />
                      {text("changeReview.highRisk", { count: impact.data.highRiskItems })}
                    </p>
                  )}
                  {impact.data.members.map((member) => (
                    <section key={member.userId} className="bg-muted/30 space-y-3 rounded-md p-3">
                      <h4 className="text-xs font-medium">{member.name}</h4>
                      {!member.addedPermissionIds.length && !member.removedPermissionIds.length ? (
                        <p className="text-muted-foreground flex items-center gap-2 text-xs">
                          <ShieldCheck className="size-3.5 shrink-0" />
                          {text("changeReview.unchanged")}
                        </p>
                      ) : (
                        [
                          { key: "added", ids: member.addedPermissionIds },
                          { key: "removed", ids: member.removedPermissionIds },
                        ]
                          .filter((group) => group.ids.length)
                          .map((group) => (
                            <div key={group.key} className="space-y-2">
                              <p className="text-muted-foreground text-[11px]">
                                {text(`changeReview.${group.key}`, { count: group.ids.length })}
                              </p>
                              <div className="flex flex-wrap gap-1.5">
                                {group.ids.map((key) => (
                                  <Badge
                                    key={key}
                                    variant="secondary"
                                    className={group.key === "removed" ? "bg-destructive/10 text-destructive" : ""}
                                  >
                                    {permissionName(key)}
                                  </Badge>
                                ))}
                              </div>
                            </div>
                          ))
                      )}
                    </section>
                  ))}
                </>
              )
            )}
          </section>
          <section className="space-y-3">
            <h3 className="text-sm font-medium">{text("changeReview.changeDetails")}</h3>
            {request.items.map((item) => (
              <section key={item.id} className="space-y-2">
                <h4 className="text-muted-foreground text-xs">{t(`changeItemType.${item.type}`, item.type)}</h4>
                <AccessSnapshot value={item.payload} />
              </section>
            ))}
          </section>
          {request.reviewReason && (
            <section className="space-y-2">
              <h3 className="text-xs font-medium">{text("changeReview.approvedReason")}</h3>
              <p className="text-muted-foreground text-xs leading-relaxed break-words whitespace-pre-wrap">
                {request.reviewReason}
              </p>
            </section>
          )}
          {pending && (
            <p className="bg-muted/40 flex items-start gap-2 rounded-md p-3 text-xs leading-relaxed">
              <ShieldCheck className="mt-0.5 size-4 shrink-0" />
              {text(own ? "changeReview.selfNotice" : "changeReview.reviewNotice")}
            </p>
          )}
          {pending && data.canManage && !own && (
            <Field label={text("changeReview.reason")}>
              <Textarea
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                maxLength={500}
                disabled={apply.isPending}
                className="h-20 resize-none"
              />
            </Field>
          )}
        </div>
      )}
    </Modal>
  );
}
