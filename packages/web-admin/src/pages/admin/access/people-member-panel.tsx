import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowRightLeft,
  CheckCircle2,
  ChevronRight,
  CircleMinus,
  Plus,
  ShieldCheck,
  UserMinus,
  Workflow,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import type { RbacChangeSet, RbacUserRoleDetail } from "@aibuddy/common";
import { Avatar, AvatarFallback } from "@aibuddy/app/components/ui/avatar";
import { Badge } from "@aibuddy/app/components/ui/badge";
import { Button } from "@aibuddy/app/components/ui/button";
import { Input } from "@aibuddy/app/components/ui/input";
import { SaveButton } from "@aibuddy/app/components/ui/save-button";
import { Tabs, TabsList, TabsTrigger } from "@aibuddy/app/components/ui/tabs";
import { Textarea } from "@aibuddy/app/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@aibuddy/app/components/ui/tooltip";
import { useRouter } from "@aibuddy/app/context/router-context";
import { useRolePresentation } from "@aibuddy/app/hooks/use-role-presentation";

import {
  AccessDrawer,
  countDraftChanges,
  Empty,
  Field,
  SearchField,
  Segments,
  Status,
  useAccessData,
  useAccessMutation,
  useAccessText,
} from "./access-ui";
import { OrganizationImpact } from "./people-impact";
import { computeMemberPermissions, getOrganizationPath } from "./people-model";

interface OrganizationMemberPanelProps {
  userId: string;
  organizationId: string;
  initialTab?: string;
  onTabChange?: (tab: string) => void;
  onClose: () => void;
  onMembership: (mode: "transfer" | "remove") => void;
}

export function OrganizationMemberPanel({
  userId,
  organizationId,
  initialTab = "access",
  onTabChange,
  onClose,
  onMembership,
}: OrganizationMemberPanelProps) {
  const presentRole = useRolePresentation();
  const data = useAccessData(),
    text = useAccessText(),
    { t } = useTranslation("rbac"),
    { navigate } = useRouter();
  const [tab, setLocalTab] = useState(initialTab),
    [permission, setPermission] = useState(""),
    [search, setSearch] = useState(""),
    [filter, setFilter] = useState("all");
  const [flow, setFlow] = useState<"grant" | "remove" | "retain">(),
    [review, setReview] = useState(false);
  const [chosen, setChosen] = useState(""),
    [expires, setExpires] = useState(""),
    [reason, setReason] = useState("");
  const [ruleScope, setRuleScope] = useState<string>();
  const selectedRule = data.rules.data?.find((rule) => rule.id === ruleScope);
  const [previewVersion, setPreviewVersion] = useState<number>(),
    [completed, setCompleted] = useState(false);
  const setTab = (value: string) => {
    setLocalTab(value);
    onTabChange?.(value);
  };
  const access = useQuery({
    queryKey: ["rbac", "user-access", userId],
    queryFn: () => data.client.getUserAccess(userId),
  });
  const check = useQuery({
    enabled: !!permission && !flow,
    queryKey: ["rbac", "check", userId, permission],
    queryFn: () => data.client.checkPermission(userId, permission),
  });
  const activity = useQuery({
    enabled: tab === "activity" && !flow && !permission,
    queryKey: ["rbac", "member-audit", userId],
    queryFn: () => data.client.listAuditLog({ memberId: userId, page: 1, pageSize: 20 }),
  });
  const user = data.directory.data?.users.find((user) => user.id === userId),
    orgs = data.orgs.data ?? [],
    roles = data.roles.data ?? [];
  const roleName = (id: string, fallback: string) =>
    presentRole(roles.find((role) => role.id === id) ?? { id, name: fallback }).name;
  const catalog = (data.catalog.data ?? []).flatMap((group) => group.permissions),
    held = (access.data?.roles ?? []).filter((grant) =>
      data.directory.data?.grants.some((active) => active.id === grant.id),
    );
  const permissions = access.data?.permissions ?? [],
    allowed = (key: string) => permissions.includes("*:*") || permissions.includes(key);
  const permissionName = (key: string) =>
    t(`capability.${key.replaceAll(":", "_")}`, catalog.find((item) => item.key === key)?.name ?? key);
  const selectedGrant = held.find((grant) => String(grant.id) === chosen);
  const availableRoles = roles.filter(
    (role) =>
      role.id !== "admin" &&
      role.status === "active" &&
      !held.some((grant) => grant.roleId === role.id && grant.source === "manual"),
  );
  const nextGrants =
    flow === "grant"
      ? [...held, { roleId: chosen }]
      : flow === "remove"
        ? held.filter((grant) => String(grant.id) !== chosen)
        : held;
  const after = computeMemberPermissions(nextGrants, roles),
    before = permissions.includes("*:*") ? catalog.map((item) => item.key) : permissions;
  const impact = user
    ? [
        {
          user,
          added: after.filter((key) => !before.includes(key)),
          removed: before.filter((key) => !after.includes(key)),
          retained: before.filter((key) => after.includes(key)),
          manual: nextGrants.filter((grant) => "source" in grant && grant.source === "manual").length,
        },
      ]
    : [];
  function openFlow(kind: "grant" | "remove" | "retain", grant?: RbacUserRoleDetail) {
    setFlow(kind);
    setChosen(grant ? String(grant.id) : "");
    setReason("");
    setExpires("");
    setReview(false);
    setPreviewVersion(undefined);
  }
  const save = useAccessMutation(async () => {
    if (!data.canManage || previewVersion === undefined || previewVersion !== data.directory.data?.version)
      throw new Error(text("draftStale"));
    if (flow === "retain" && selectedGrant) {
      await data.client.confirmGrantReview(userId, selectedGrant.roleId, previewVersion);
      return;
    }
    const current = await data.client.getDraft();
    if (countDraftChanges(current?.draft)) throw new Error(text("people.existingDraft"));
    const draft: RbacChangeSet = {
      baseVersion: previewVersion,
      reason: reason.trim(),
      manualGrants: {
        assign:
          flow === "grant"
            ? [{ userId, roleId: chosen, expiresAt: expires ? new Date(expires).toISOString() : null }]
            : [],
        unassign: flow === "remove" && selectedGrant ? [{ userId, roleId: selectedGrant.roleId }] : [],
      },
    };
    await data.client.saveDraft(draft, previewVersion);
    await data.client.submitDraft(reason.trim());
  });
  function submit() {
    save.mutate(undefined, {
      onSuccess: () => {
        setCompleted(flow !== "retain");
        setFlow(undefined);
        setReview(false);
        setTab("sources");
      },
      onError: () => setReview(false),
    });
  }
  const stale = review && previewVersion !== data.directory.data?.version;
  const valid =
    flow === "retain" ||
    (!!chosen && !!reason.trim() && (flow !== "grant" || !expires || Date.parse(expires) > Date.now()));
  const back = () => {
    if (ruleScope) {
      setRuleScope(undefined);
      return;
    }
    setFlow(undefined);
    setPermission("");
    setReview(false);
  };
  const backButton = (
    <Button variant="ghost" size="sm" className="mr-auto text-xs" onClick={back}>
      <ArrowLeft className="size-3.5" />
      {text("back")}
    </Button>
  );
  const loading = access.isLoading || data.catalog.isLoading;
  const error = access.error ?? data.catalog.error;
  return (
    <AccessDrawer
      title={
        flow ? (
          text(
            flow === "grant" ? "people.adjustAccess" : flow === "retain" ? "people.retainGrant" : "people.removeGrant",
          )
        ) : ruleScope ? (
          text("people.applicableRules")
        ) : permission ? (
          text("people.explainAccess")
        ) : (
          <span className="flex min-w-0 items-center gap-2.5" data-testid="member-identity">
            <Avatar className="size-8">
              <AvatarFallback className="bg-primary/10 text-primary text-xs">{user?.name.slice(0, 2)}</AvatarFallback>
            </Avatar>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold">{user?.name ?? userId}</span>
              <span
                className="text-muted-foreground mt-0.5 block truncate text-[11px] font-normal"
                title={user?.email ?? userId}
              >
                {user?.email ?? userId}
              </span>
            </span>
            {!!user?.orgIds.length && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    className="text-muted-foreground hover:text-foreground shrink-0 rounded-md text-[11px] font-normal"
                    aria-label={text("people.organizationCount", { count: user.orgIds.length })}
                  >
                    {text("people.organizationCount", { count: user.orgIds.length })}
                  </button>
                </TooltipTrigger>
                <TooltipContent>
                  <span className="flex flex-col gap-1">
                    {user.orgIds.map((id) => (
                      <span key={id}>{getOrganizationPath(orgs, id)}</span>
                    ))}
                  </span>
                </TooltipContent>
              </Tooltip>
            )}
          </span>
        )
      }
      description={
        flow || ruleScope || permission
          ? `${getOrganizationPath(orgs, organizationId)} / ${user?.name ?? userId}`
          : getOrganizationPath(orgs, organizationId)
      }
      onClose={onClose}
      memory={`member:${userId}:${flow ?? (ruleScope ? "rule:" + ruleScope : permission ? "explain:" + permission : tab)}:${filter}:${search}`}
      footer={
        flow ? (
          <>
            {backButton}
            {review ? (
              <SaveButton
                pending={save.isPending}
                label={text(flow === "retain" ? "confirmSave" : "submit")}
                disabled={stale || !valid || !data.canManage}
                onClick={submit}
              />
            ) : (
              <Button
                size="sm"
                disabled={!valid || !data.directory.data}
                onClick={() => {
                  setPreviewVersion(data.directory.data!.version);
                  setReview(true);
                }}
              >
                {text("previewImpact")}
              </Button>
            )}
          </>
        ) : ruleScope || permission ? (
          backButton
        ) : (
          <>
            <span className="text-muted-foreground mr-auto hidden text-[10px] sm:block">
              {text("people.sourceUnion")}
            </span>
            {data.canManage && (
              <>
                <Button variant="ghost" size="sm" onClick={() => onMembership("transfer")}>
                  <ArrowRightLeft className="size-3.5" />
                  {text("transferMember")}
                </Button>
                <Button
                  size="sm"
                  disabled={user?.status !== "active" || loading || !!error}
                  onClick={() => openFlow("grant")}
                >
                  <Plus className="size-3.5" />
                  {text("people.adjustAccess")}
                </Button>
              </>
            )}
          </>
        )
      }
    >
      {loading || error ? (
        <Empty loading={loading} error={error} retry={() => void access.refetch()} />
      ) : flow ? (
        <div className="space-y-5">
          <div className="bg-muted/40 rounded-md p-3">
            <h3 className="text-sm font-medium">{user?.name}</h3>
            <p className="text-muted-foreground mt-1 text-xs">
              {text("people.currentAccess", { count: before.length })}
            </p>
          </div>
          {review ? (
            <>
              <p className="text-sm font-medium">{text("people.confirmActualImpact")}</p>
              <OrganizationImpact items={impact} />
              <p className="text-muted-foreground text-xs">
                {text(flow === "retain" ? "people.retainHelp" : "people.approvalHelp")}
              </p>
              {stale && (
                <p role="alert" className="text-destructive text-xs">
                  {text("draftStale")}
                </p>
              )}
            </>
          ) : flow === "grant" ? (
            <>
              <Field label={text("roles")}>
                <div className="space-y-2">
                  {availableRoles.map((role) => (
                    <label
                      key={role.id}
                      className={`flex cursor-pointer items-start gap-3 rounded-md p-3 ${chosen === role.id ? "bg-primary/10" : "bg-muted/40"}`}
                    >
                      <input
                        type="radio"
                        name="member-role"
                        value={role.id}
                        checked={chosen === role.id}
                        onChange={() => setChosen(role.id)}
                        className="mt-0.5"
                      />
                      <span className="min-w-0">
                        <span className="text-xs font-medium">{roleName(role.id, role.name)}</span>
                        <span className="text-muted-foreground mt-1 block text-xs">
                          {presentRole(role).description}
                        </span>
                      </span>
                    </label>
                  ))}
                  {!availableRoles.length && (
                    <p className="text-muted-foreground text-xs">{text("people.noAssignableRoles")}</p>
                  )}
                </div>
              </Field>
              <Field label={text("people.expiryOptional")}>
                <Input type="datetime-local" value={expires} onChange={(event) => setExpires(event.target.value)} />
              </Field>
            </>
          ) : (
            <div className="bg-muted/40 rounded-md p-3">
              <h3 className="text-sm">{selectedGrant ? roleName(selectedGrant.roleId, selectedGrant.roleName) : ""}</h3>
              <p className="text-muted-foreground mt-2 text-xs">
                {text(flow === "retain" ? "people.retainHelp" : "people.removeHelp")}
              </p>
            </div>
          )}
          {!review && flow !== "retain" && (
            <Field label={text("reason")}>
              <Textarea value={reason} maxLength={500} onChange={(event) => setReason(event.target.value)} />
            </Field>
          )}
          {!review && countDraftChanges(data.draft.data?.draft) > 0 && (
            <p className="text-destructive text-xs">{text("people.existingDraft")}</p>
          )}
          {save.error && (
            <p role="alert" className="text-destructive text-xs">
              {save.error.message}
            </p>
          )}
        </div>
      ) : ruleScope ? (
        <div className="space-y-5">
          <Button variant="ghost" size="sm" className="px-0" onClick={() => setRuleScope(undefined)}>
            <ArrowLeft className="size-3.5" />
            {text("back")}
          </Button>
          {selectedRule ? (
            <>
              <h2 className="text-base font-semibold">{selectedRule.name}</h2>
              <Status value={selectedRule.enabled ? "enabled" : "disabled"} />
              <div className="bg-muted/40 space-y-3 rounded-md p-4 text-xs">
                <p>{getOrganizationPath(orgs, selectedRule.orgId)}</p>
                <p className="text-muted-foreground">
                  {text(selectedRule.includeChildren ? "subtreeMembers" : "directMembers")}
                </p>
                <p>{roleName(selectedRule.roleId, selectedRule.roleName)}</p>
                <p className="text-muted-foreground">
                  {text("people.excludedCount", { count: selectedRule.excludedUserIds.length })}
                </p>
              </div>
              <p className="text-muted-foreground text-xs">{text("people.sourceUnion")}</p>
              <Button variant="outline" size="sm" onClick={() => navigate("/admin/access/rules")}>
                {text("people.manageRules")}
              </Button>
            </>
          ) : (
            <Empty />
          )}
        </div>
      ) : permission ? (
        <div className="space-y-5">
          <div>
            <Button variant="ghost" size="sm" className="mb-4 px-0" onClick={() => setPermission("")}>
              <ArrowLeft className="size-3.5" />
              {text("back")}
            </Button>
            <h2 className="text-base font-semibold">{permissionName(permission)}</h2>
            <p className="text-muted-foreground mt-2 text-xs">
              {catalog.find((item) => item.key === permission)?.description}
            </p>
          </div>
          {check.isLoading || check.error ? (
            <Empty loading={check.isLoading} error={check.error} retry={() => void check.refetch()} />
          ) : (
            <>
              <Badge
                variant="secondary"
                className={
                  check.data?.allowed
                    ? "bg-[var(--token-success)]/10 text-[var(--token-success-dark)] dark:text-[var(--token-success)]"
                    : "text-muted-foreground"
                }
              >
                {check.data?.allowed ? <CheckCircle2 className="size-3" /> : <CircleMinus className="size-3" />}
                {text(check.data?.allowed ? "people.allowed" : "people.denied")}
              </Badge>
              <h3 className="text-xs font-medium">{text("grantSources")}</h3>
              {check.data?.paths.map((path, index) => (
                <div className="bg-muted/40 rounded-md p-4" key={index}>
                  <p className="text-sm font-medium">{roleName(path.roleId, path.roleName)}</p>
                  <p className="text-muted-foreground mt-2 text-xs">{path.ruleName ?? text("manual")}</p>
                </div>
              ))}
              {!check.data?.paths.length && (
                <>
                  <p className="text-muted-foreground text-xs">{text("noGrantPath")}</p>
                  <div className="flex flex-wrap gap-2">
                    {check.data?.candidateRoles.map((role) => (
                      <Badge variant="secondary" key={role.id}>
                        {roleName(role.id, role.name)}
                      </Badge>
                    ))}
                  </div>
                </>
              )}
            </>
          )}
        </div>
      ) : (
        <>
          {completed && (
            <div className="bg-primary/5 mb-4 rounded-md p-3 text-xs">
              <p>{text("people.pendingNotice")}</p>
              <Button
                variant="link"
                size="sm"
                className="h-7 px-0 text-xs"
                onClick={() => navigate("/admin/access/changes")}
              >
                {text("people.viewChanges")}
              </Button>
            </div>
          )}
          <Tabs value={tab} onValueChange={setTab} className="mb-4">
            <TabsList variant="line">
              <TabsTrigger value="access" className="text-xs">
                {text("people.accessCapabilities")}
              </TabsTrigger>
              <TabsTrigger value="sources" className="text-xs">
                {text("grantSources")}
              </TabsTrigger>
              <TabsTrigger value="activity" className="text-xs">
                {text("people.accessActivity")}
              </TabsTrigger>
            </TabsList>
          </Tabs>
          {tab === "access" ? (
            <>
              <SearchField value={search} onChange={setSearch} placeholder={text("people.searchCapabilities")} />
              <div className="mt-3">
                <Segments
                  value={filter}
                  onChange={setFilter}
                  items={[
                    { value: "all", label: text("all") },
                    { value: "allowed", label: text("people.allowed") },
                    { value: "denied", label: text("people.denied") },
                  ]}
                />
              </div>
              <div className="mt-2">
                {catalog
                  .filter(
                    (item) =>
                      `${item.name} ${item.key}`.toLowerCase().includes(search.toLowerCase()) &&
                      (filter === "all" || allowed(item.key) === (filter === "allowed")),
                  )
                  .map((item) => (
                    <div
                      key={item.key}
                      className="border-border/50 flex items-center gap-3 border-b py-4 last:border-0"
                    >
                      <div className="min-w-0 flex-1">
                        <h3 className="text-xs font-medium">{permissionName(item.key)}</h3>
                        <p className="text-muted-foreground mt-1 text-[10px] leading-relaxed">
                          {t(`capabilityDescription.${item.key.replaceAll(":", "_")}`, item.description ?? "")}
                        </p>
                      </div>
                      <Badge
                        variant="secondary"
                        className={`shrink-0 text-[10px] ${allowed(item.key) ? "bg-[var(--token-success)]/10 text-[var(--token-success-dark)] dark:text-[var(--token-success)]" : "text-muted-foreground"}`}
                      >
                        {allowed(item.key) ? <CheckCircle2 className="size-3" /> : <CircleMinus className="size-3" />}
                        {text(allowed(item.key) ? "people.allowed" : "people.denied")}
                      </Badge>
                      <Button
                        variant="link"
                        size="sm"
                        className="h-7 shrink-0 px-0 text-[10px]"
                        onClick={() => setPermission(item.key)}
                      >
                        {text("people.viewReason")}
                        <ChevronRight className="size-3" />
                      </Button>
                    </div>
                  ))}
              </div>
            </>
          ) : tab === "sources" ? (
            <div className="space-y-3">
              {held.map((grant) => (
                <div key={grant.id} className="bg-muted/35 rounded-md p-4">
                  <div className="flex items-center gap-2">
                    {grant.source === "rule" ? <Workflow className="size-4" /> : <ShieldCheck className="size-4" />}
                    <h3 className="flex-1 text-xs font-medium">{roleName(grant.roleId, grant.roleName)}</h3>
                    <Status value={grant.reviewStatus === "needs_review" ? "needs_review" : "active"} />
                  </div>
                  <p className="text-muted-foreground mt-2 text-xs">
                    {grant.ruleId ? (
                      <button className="text-primary hover:underline" onClick={() => setRuleScope(grant.ruleId!)}>
                        {grant.ruleName ?? text("rule")}
                      </button>
                    ) : (
                      text("manual")
                    )}{" "}
                    · {grant.expiresAt ? new Date(grant.expiresAt).toLocaleString() : text("permanent")}
                  </p>
                  {grant.reason && <p className="text-muted-foreground mt-2 text-xs">{grant.reason}</p>}
                  {data.canManage && grant.source === "manual" && grant.roleId !== "admin" && (
                    <div className="mt-3 flex gap-2">
                      {grant.reviewStatus === "needs_review" && (
                        <Button
                          variant="outline"
                          size="sm"
                          className="text-xs"
                          onClick={() => openFlow("retain", grant)}
                        >
                          {text("people.retainGrant")}
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-destructive text-xs"
                        onClick={() => openFlow("remove", grant)}
                      >
                        {text("people.removeGrant")}
                      </Button>
                    </div>
                  )}
                </div>
              ))}
              {!held.length && <Empty />}
              {data.canManage && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-destructive text-xs"
                  onClick={() => onMembership("remove")}
                >
                  <UserMinus className="size-3.5" />
                  {text("removeMember")}
                </Button>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              {activity.isLoading || activity.error ? (
                <Empty loading={activity.isLoading} error={activity.error} retry={() => void activity.refetch()} />
              ) : activity.data?.items.length ? (
                activity.data.items.map((entry) => (
                  <div key={entry.id} className="bg-muted/35 rounded-md p-3">
                    <h3 className="text-xs font-medium">{t(`auditAction.${entry.action}`, entry.action)}</h3>
                    <p className="text-muted-foreground mt-1 text-[10px]">
                      {entry.actorName ?? entry.actorId} · {new Date(entry.at).toLocaleString()}
                    </p>
                  </div>
                ))
              ) : (
                <Empty />
              )}
            </div>
          )}
        </>
      )}
    </AccessDrawer>
  );
}
