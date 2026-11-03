import { useEffect, useRef, useState } from "react";
import { CircleCheck, CirclePause, FolderTree, Plus, RefreshCw, SquarePen, Workflow } from "lucide-react";
import { useSearchParams } from "react-router-dom";

import type { RbacRulePreview, RbacRuleView } from "@aibuddy/common";
import { Badge } from "@aibuddy/app/components/ui/badge";
import { Button } from "@aibuddy/app/components/ui/button";
import { SaveButton } from "@aibuddy/app/components/ui/save-button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@aibuddy/app/components/ui/table";
import { useRolePresentation } from "@aibuddy/app/hooks/use-role-presentation";

import { MemberDetail } from "./access-member";
import {
  Choice,
  Empty,
  Footer,
  linkClass,
  Modal,
  MoreMenu,
  ScrollArea,
  SearchField,
  Status,
  Toolbar,
  useAccessData,
  useAccessMutation,
  useAccessText,
  Workspace,
} from "./access-ui";
import { getOrganizationPath, matchesOrganizationRule } from "./people-model";
import { RbacHeaderActions } from "./rbac-layout";
import { RuleEditor, RuleImpact, type RuleForm } from "./rule-editor";

const rememberedFilters = { search: "", status: "" };
export function RulesPage() {
  const presentRole = useRolePresentation(),
    data = useAccessData(),
    text = useAccessText();
  const [params, setParams] = useSearchParams();
  const requestedOrg = params.get("org");
  const openRequested = params.get("create") === "1";
  const openedRequest = useRef<string | undefined>(undefined);
  const [filters, setFilters] = useState(() => ({ ...rememberedFilters }));
  const [form, setForm] = useState<RuleForm>();
  const formRef = useRef(form);
  formRef.current = form;
  const [step, setStep] = useState<"edit" | "preview">("edit");
  const [impact, setImpact] = useState<RbacRulePreview>();
  const [memberRuleId, setMemberRuleId] = useState<string>();
  const [memberSearch, setMemberSearch] = useState("");
  const [member, setMember] = useState<string>();
  const orgs = data.orgs.data ?? [],
    allRoles = data.roles.data ?? [],
    users = data.directory.data?.users ?? [],
    rules = data.rules.data ?? [];
  const roles = allRoles.filter((role) => role.id !== "admin" && role.status === "active");
  const roleName = (id: string, fallback = id) =>
    presentRole(allRoles.find((role) => role.id === id) ?? { id, name: fallback }).name;
  const rows = rules.filter(
    (rule) =>
      (!filters.status || rule.enabled === (filters.status === "enabled")) &&
      `${rule.name} ${getOrganizationPath(orgs, rule.orgId)} ${roleName(rule.roleId, rule.roleName)}`
        .toLowerCase()
        .includes(filters.search.trim().toLowerCase()),
  );
  const loadError = data.rules.error ?? data.orgs.error ?? data.roles.error ?? data.directory.error;
  const loading = data.rules.isLoading || data.orgs.isLoading || data.roles.isLoading || data.directory.isLoading;
  const memberRule = rules.find((rule) => rule.id === memberRuleId);
  const members = users.filter((user) =>
    data.directory.data?.grants.some(
      (grant) => grant.source === "rule" && grant.ruleId === memberRuleId && grant.userId === user.id,
    ),
  );
  const filteredMembers = members.filter((user) =>
    `${user.name} ${user.email ?? ""} ${user.id}`.toLowerCase().includes(memberSearch.trim().toLowerCase()),
  );
  const preview = useAccessMutation<RuleForm>(async (submitted) => {
    const result = await data.client.previewRule({ ...submitted, ruleId: submitted.id });
    if (formRef.current === submitted) setImpact(result);
  }, true);
  const save = useAccessMutation(async () => {
    if (!form || !impact || impact.version !== data.directory.data?.version) return;
    const { id, ...fields } = form;
    const input = { ...fields, name: fields.name.trim(), expectedVersion: impact.version };
    return id ? data.client.updateRule(id, input) : data.client.createRule(input);
  });
  function updateFilters(patch: Partial<typeof filters>) {
    Object.assign(rememberedFilters, filters, patch);
    setFilters({ ...rememberedFilters });
  }
  function edit(rule?: RbacRuleView, enabled?: boolean) {
    const next: RuleForm = rule
      ? {
          id: rule.id,
          name: rule.name,
          orgId: rule.orgId,
          roleId: rule.roleId,
          includeChildren: rule.includeChildren,
          enabled: enabled ?? rule.enabled,
          excludedUserIds: [...rule.excludedUserIds],
        }
      : {
          name: "",
          orgId: orgs.find((org) => org.id === requestedOrg)?.id ?? orgs[0]?.id ?? "",
          roleId: roles[0]?.id ?? "",
          includeChildren: true,
          enabled: true,
          excludedUserIds: [],
        };
    setForm(next);
    formRef.current = next;
    setImpact(undefined);
    setStep(enabled === undefined ? "edit" : "preview");
    if (enabled !== undefined)
      preview.mutate(next, {
        onError: () => {
          if (formRef.current === next) setStep("edit");
        },
      });
  }
  useEffect(() => {
    if (!openRequested) {
      openedRequest.current = undefined;
      return;
    }
    if (
      openedRequest.current === requestedOrg ||
      !requestedOrg ||
      loading ||
      !data.canManage ||
      !roles.length ||
      !orgs.some((org) => org.id === requestedOrg)
    )
      return;
    openedRequest.current = requestedOrg;
    const next: RuleForm = {
      name: "",
      orgId: requestedOrg,
      roleId: roles[0].id,
      includeChildren: true,
      enabled: true,
      excludedUserIds: [],
    };
    formRef.current = next;
    setForm(next);
    setImpact(undefined);
    setStep("edit");
    const nextParams = new URLSearchParams(params);
    nextParams.delete("create");
    setParams(nextParams, { replace: true });
  }, [openRequested, requestedOrg, loading, data.canManage, orgs, roles, params, setParams]);
  function patch(value: Partial<RuleForm>) {
    const next = { ...form!, ...value };
    setForm(next);
    formRef.current = next;
    setImpact(undefined);
  }
  function close() {
    if (save.isPending) return;
    formRef.current = undefined;
    setForm(undefined);
    setImpact(undefined);
  }
  function drift(rule: RbacRuleView) {
    const next = users.filter((user) => matchesOrganizationRule(user, rule, orgs)).map((user) => user.id);
    const current = (data.directory.data?.grants ?? []).filter(
      (grant) => grant.source === "rule" && grant.ruleId === rule.id,
    );
    return (
      next.some((id) => !current.some((grant) => grant.userId === id && grant.roleId === rule.roleId)) ||
      current.some((grant) => grant.roleId !== rule.roleId || !next.includes(grant.userId))
    );
  }
  const stale = !!impact && impact.version !== data.directory.data?.version;
  return (
    <>
      <RbacHeaderActions>
        {data.canManage && (
          <Button size="sm" disabled={loading || !!loadError || !orgs.length || !roles.length} onClick={() => edit()}>
            <Plus className="size-4" />
            {text("createRule")}
          </Button>
        )}
      </RbacHeaderActions>
      <Workspace>
        <div className="flex min-h-0 flex-1 flex-col" data-testid="rules-workspace">
          <Toolbar className="border-0">
            <SearchField
              value={filters.search}
              onChange={(search) => updateFilters({ search })}
              placeholder={text("searchRules")}
            />
            <Choice
              value={filters.status}
              onChange={(status) => updateFilters({ status })}
              label={text("statusLabel")}
              options={[
                { value: "", label: text("allStatuses") },
                { value: "enabled", label: text("status.enabled") },
                { value: "disabled", label: text("status.disabled") },
              ]}
            />
          </Toolbar>
          <ScrollArea memory={`rules:${filters.search}:${filters.status}`}>
            {loading || loadError ? (
              <Empty
                loading={loading}
                error={loadError}
                retry={() => {
                  void data.rules.refetch();
                  void data.orgs.refetch();
                  void data.roles.refetch();
                  void data.directory.refetch();
                }}
              />
            ) : (
              <>
                <Table className="min-w-[810px] table-fixed [&_td]:whitespace-normal" data-dense>
                  <colgroup>
                    <col className="w-[29%]" />
                    <col className="w-[24%]" />
                    <col className="w-[19%]" />
                    <col className="w-[12%]" />
                    <col className="w-[11%]" />
                    <col className="w-[5%]" />
                  </colgroup>
                  <TableHeader className="bg-card sticky top-0 z-10 [&_th]:border-b-0">
                    <TableRow className="bg-muted/40 hover:bg-muted/40">
                      {[
                        "assignment.name",
                        "applicableOrganization",
                        "assignment.role",
                        "assignment.members",
                        "statusLabel",
                        "actions",
                      ].map((key) => (
                        <TableHead key={key} className={key === "actions" ? "text-right" : ""}>
                          {key === "actions" ? <span className="sr-only">{text(key)}</span> : text(key)}
                        </TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map((rule) => (
                      <TableRow key={rule.id}>
                        <TableCell>
                          <button
                            className="text-left font-medium break-words hover:underline"
                            onClick={() => edit(rule)}
                          >
                            {rule.name}
                          </button>
                          <p className="text-muted-foreground mt-1.5 text-[11px]">
                            {text(rule.includeChildren ? "assignment.joinHelp" : "assignment.directHelp")}
                          </p>
                        </TableCell>
                        <TableCell>
                          <div
                            className="flex min-w-0 items-center gap-2"
                            title={getOrganizationPath(orgs, rule.orgId)}
                          >
                            <FolderTree className="text-muted-foreground size-3.5 shrink-0" />
                            <span className="truncate">{rule.orgName ?? text("assignment.orgMissing")}</span>
                          </div>
                          <p className="text-muted-foreground mt-1.5 text-[11px]">
                            {text(rule.includeChildren ? "includeChildren" : "directOrganization")}
                            {rule.excludedUserIds.length > 0 &&
                              ` · ${text("assignment.excludeCount", { count: rule.excludedUserIds.length })}`}
                          </p>
                        </TableCell>
                        <TableCell>
                          <Badge variant="secondary" className="max-w-full break-words whitespace-normal">
                            {roleName(rule.roleId, rule.roleName)}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <button
                            className={`${linkClass} whitespace-nowrap tabular-nums`}
                            onClick={() => {
                              setMemberRuleId(rule.id);
                              setMemberSearch("");
                            }}
                          >
                            {text("assignment.memberCount", { count: rule.grantCount })}
                          </button>
                        </TableCell>
                        <TableCell>
                          <Status value={rule.enabled ? "enabled" : "disabled"} />
                          {drift(rule) && (
                            <p className="mt-2 text-[10px] text-[var(--token-warning-dark)] dark:text-[var(--token-warning)]">
                              {text("needsSync")}
                            </p>
                          )}
                        </TableCell>
                        <TableCell className="text-right">
                          <MoreMenu
                            items={[
                              {
                                label: text("editRule"),
                                icon: SquarePen,
                                onClick: () => edit(rule),
                                disabled: !data.canManage,
                              },
                              {
                                label: text(rule.enabled ? "disableRule" : "enableRule"),
                                icon: rule.enabled ? CirclePause : CircleCheck,
                                onClick: () => edit(rule, !rule.enabled),
                                disabled: !data.canManage,
                              },
                              ...(drift(rule)
                                ? [
                                    {
                                      label: text("syncRule"),
                                      icon: RefreshCw,
                                      onClick: () => edit(rule, rule.enabled),
                                      disabled: !data.canManage,
                                    },
                                  ]
                                : []),
                            ]}
                          />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                {!rows.length && <Empty />}
              </>
            )}
          </ScrollArea>
          <Footer>
            <span>{text("assignment.ruleCount", { count: rows.length })}</span>
            <span className="truncate">{text("ruleSourceHelp")}</span>
          </Footer>
        </div>
        {form && (
          <Modal
            memory={`rule-editor:${form.id ?? "new"}:${step}`}
            className="h-[min(680px,calc(100dvh-2rem))]"
            title={text(data.canManage ? (form.id ? "editRule" : "createRule") : "assignment.ruleDetails")}
            description={text("assignment.formHelp")}
            onClose={close}
            footer={
              <>
                <Button
                  variant="outline"
                  disabled={save.isPending || preview.isPending}
                  onClick={() => {
                    if (step === "preview") {
                      setStep("edit");
                      setImpact(undefined);
                    } else close();
                  }}
                >
                  {text(step === "preview" ? "assignment.back" : "cancel")}
                </Button>
                {data.canManage && (
                  <SaveButton
                    label={text(step === "preview" ? "assignment.save" : "assignment.preview")}
                    pending={preview.isPending || save.isPending}
                    disabled={
                      stale ||
                      !form.name.trim() ||
                      !orgs.some((org) => org.id === form.orgId) ||
                      !roles.some((role) => role.id === form.roleId) ||
                      (step === "preview" && !impact)
                    }
                    onClick={() => {
                      if (step === "preview")
                        save.mutate(undefined, {
                          onSuccess: close,
                          onError: () => {
                            setImpact(undefined);
                            setStep("edit");
                          },
                        });
                      else {
                        setStep("preview");
                        preview.mutate(form, {
                          onError: () => {
                            if (formRef.current === form) setStep("edit");
                          },
                        });
                      }
                    }}
                  />
                )}
              </>
            }
          >
            {step === "edit" ? (
              <RuleEditor
                form={form}
                patch={patch}
                orgs={orgs}
                roles={roles}
                users={users}
                disabled={!data.canManage}
              />
            ) : impact ? (
              <>
                <RuleImpact form={form} impact={impact} orgs={orgs} roles={allRoles} users={users} />
                <p
                  className={stale ? "text-destructive mt-4 text-xs" : "text-muted-foreground mt-4 text-xs"}
                  role={stale ? "alert" : undefined}
                >
                  {stale ? text("assignment.stale") : text("previewVersion", { version: impact.version })}
                </p>
              </>
            ) : (
              <Empty loading />
            )}
          </Modal>
        )}
        {memberRule && (
          <Modal
            memory={`rule-members:${memberRule.id}`}
            className="h-[min(600px,calc(100dvh-2rem))]"
            title={text("ruleMembers")}
            description={memberRule.name}
            onClose={() => setMemberRuleId(undefined)}
          >
            <div className="bg-muted/40 mb-4 flex items-center gap-2 rounded-md p-3 text-xs">
              <Workflow className="size-4 shrink-0" />
              <span>
                {getOrganizationPath(orgs, memberRule.orgId)} → {roleName(memberRule.roleId, memberRule.roleName)}
              </span>
            </div>
            <SearchField
              value={memberSearch}
              onChange={setMemberSearch}
              placeholder={text("assignment.searchMembers")}
            />
            <p className="text-muted-foreground my-3 text-xs">
              {text("assignment.memberCount", { count: members.length })}
            </p>
            <div className="space-y-2">
              {filteredMembers.map((user) => (
                <button
                  key={user.id}
                  className="bg-muted/30 hover:bg-muted flex w-full min-w-0 items-center justify-between gap-3 rounded-md p-3 text-left text-xs"
                  onClick={() => setMember(user.id)}
                >
                  <div className="min-w-0">
                    <strong className="block truncate font-medium">{user.name}</strong>
                    <p className="text-muted-foreground mt-1 truncate">{user.email ?? user.id}</p>
                  </div>
                  <span className="text-muted-foreground truncate">
                    {user.orgIds.map((id) => orgs.find((org) => org.id === id)?.name ?? id).join(" · ")}
                  </span>
                </button>
              ))}
              {!filteredMembers.length && (
                <p className="text-muted-foreground py-10 text-center text-xs">
                  {text(members.length ? "assignment.noMemberResults" : "assignment.noMembers")}
                </p>
              )}
            </div>
          </Modal>
        )}
        {member && (
          <MemberDetail
            userId={member}
            name={users.find((user) => user.id === member)?.name ?? member}
            onClose={() => setMember(undefined)}
          />
        )}
      </Workspace>
    </>
  );
}
