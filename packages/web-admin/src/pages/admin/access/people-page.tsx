import { useRef, useState } from "react";
import { List, Network } from "lucide-react";
import { useSearchParams } from "react-router-dom";

import type { RbacMembershipInput, RbacOrg } from "@aibuddy/common";
import { MemberPicker } from "@aibuddy/app/components/member-picker";
import { Button } from "@aibuddy/app/components/ui/button";
import { Input } from "@aibuddy/app/components/ui/input";
import { SaveButton } from "@aibuddy/app/components/ui/save-button";
import { SegmentedControl } from "@aibuddy/app/components/ui/segmented-control";
import { useRouter } from "@aibuddy/app/context/router-context";
import { useRolePresentation } from "@aibuddy/app/hooks/use-role-presentation";

import { accent, Field, Modal, useAccessData, useAccessMutation, useAccessText, Workspace } from "./access-ui";
import { OrganizationChart, type OrganizationChartMemory } from "./organization-chart";
import { OrganizationPicker } from "./organization-picker";
import { OrganizationImpact } from "./people-impact";
import { OrganizationMemberPanel } from "./people-member-panel";
import { computeMembershipImpact, computeMovedOrganizations, getOrganizationPath } from "./people-model";
import { OrganizationWorkspace, type OrganizationWorkspaceProps } from "./people-workspace";

type OrgEditor = { kind: "create" | "edit" | "move" | "delete"; org?: RbacOrg; parentId: string };
export function PeoplePage() {
  const [view, setView] = useState("list");
  const chartMemory = useRef<OrganizationChartMemory>({ collapsed: [] });
  const presentRole = useRolePresentation();
  const data = useAccessData(),
    text = useAccessText(),
    { navigate } = useRouter(),
    [params, setParams] = useSearchParams();
  const orgs = data.orgs.data ?? [],
    users = data.directory.data?.users ?? [],
    roles = data.roles.data ?? [],
    rules = data.rules.data ?? [];
  const [selected, setSelected] = useState(params.get("org") ?? ""),
    [detail, setDetail] = useState(false),
    [member, setMember] = useState<string | undefined>(params.get("member") ?? undefined),
    [memberTab, setMemberTab] = useState("access");
  const [editor, setEditor] = useState<OrgEditor>(),
    [orgName, setOrgName] = useState(""),
    [parent, setParent] = useState(""),
    [reviewOrg, setReviewOrg] = useState(false);
  const [membership, setMembership] = useState<{
      mode: RbacMembershipInput["mode"];
      userIds: string[];
      sourceOrgId: string;
      targetOrgId: string;
    }>(),
    [reviewMembership, setReviewMembership] = useState(false);
  const [orgPreviewVersion, setOrgPreviewVersion] = useState<number>();
  const [membershipPreviewVersion, setMembershipPreviewVersion] = useState<number>();
  const org = orgs.find((o) => o.id === selected) ?? orgs[0],
    orgId = org?.id ?? "";
  const subtree = orgs.filter((o) => o.path.split("/").includes(orgId)).map((o) => o.id);
  const path = (node: RbacOrg) =>
    node.path
      .split("/")
      .filter(Boolean)
      .map((id) => orgs.find((o) => o.id === id)?.name ?? id)
      .join(" / ");
  const orgWrite = useAccessMutation(async () => {
    if (!editor) return;
    if (editor.kind === "delete") return data.client.deleteOrg(editor.org!.id);
    if (editor.kind === "create")
      return data.client.createOrg({ id: crypto.randomUUID(), name: orgName.trim(), parentId: parent || null });
    return data.client.updateOrg(editor.org!.id, {
      name: orgName.trim(),
      parentId: parent || null,
      expectedVersion: orgPreviewVersion,
    });
  });
  const membershipWrite = useAccessMutation(() =>
    data.client.changeMembership({
      ...membership!,
      sourceOrgId: membership?.sourceOrgId || undefined,
      targetOrgId: membership?.targetOrgId || undefined,
      expectedVersion: membershipPreviewVersion!,
    }),
  );
  function openEditor(kind: OrgEditor["kind"], node?: RbacOrg, parentId = "") {
    setEditor({ kind, org: node, parentId });
    setOrgName(node?.name ?? "");
    setParent(kind === "create" ? parentId : (node?.parentId ?? ""));
    setReviewOrg(false);
    setOrgPreviewVersion(data.directory.data?.version);
  }
  function openMembership(mode: RbacMembershipInput["mode"], userIds: string[] = []) {
    setMembership({ mode, userIds, sourceOrgId: orgId, targetOrgId: mode === "add" ? orgId : "" });
    setReviewMembership(false);
  }
  const invalidParents = editor?.org
    ? orgs.filter((o) => o.path.split("/").includes(editor.org!.id)).map((o) => o.id)
    : [];
  const affectedOrgMembers = editor?.org
    ? users.filter((u) =>
        u.orgIds.some((id) =>
          orgs
            .find((o) => o.id === id)
            ?.path.split("/")
            .includes(editor.org!.id),
        ),
      )
    : [];
  const memberOptions = users
    .filter((user) => user.status === "active" && !user.orgIds.includes(orgId))
    .map((user) => ({
      id: user.id,
      name: user.name,
      email: user.email,
      detail: user.orgIds.map((id) => orgs.find((node) => node.id === id)?.name ?? id).join(" · "),
      detailTitle: user.orgIds.map((id) => getOrganizationPath(orgs, id)).join(" · "),
    }));
  return (
    <Workspace>
      <div className="border-border/60 flex h-12 shrink-0 items-center justify-between gap-3 border-b px-3">
        <span className="text-muted-foreground truncate text-xs">
          {text("orgChart.summary", { count: orgs.length })}
        </span>
        <SegmentedControl
          value={view}
          onChange={setView}
          options={[
            { value: "list", label: text("orgChart.list"), icon: <List className="size-3.5" /> },
            { value: "chart", label: text("orgChart.chart"), icon: <Network className="size-3.5" /> },
          ]}
        />
      </div>
      <OrganizationViews
        view={view}
        memory={chartMemory.current}
        orgId={orgId}
        onSelect={(id) => {
          setSelected(id);
          const next = new URLSearchParams(params);
          next.set("org", id);
          setParams(next, { replace: true });
        }}
        onMember={(id) => {
          setMember(id);
          setMemberTab("access");
        }}
        onAdd={() => openMembership("add")}
        onRules={() => {
          const configured = rules.some(
            (rule) =>
              rule.enabled &&
              roles.some((role) => role.id === rule.roleId && role.status === "active") &&
              (rule.orgId === orgId || (rule.includeChildren && org?.path.split("/").includes(rule.orgId))),
          );
          if (!configured && data.canManage) navigate(`/admin/access/rules?org=${encodeURIComponent(orgId)}&create=1`);
          else setDetail(true);
        }}
        onEditor={openEditor}
      />
      {detail && org && (
        <Modal drawer title={text("people.applicableRules")} description={path(org)} onClose={() => setDetail(false)}>
          <div className="space-y-4">
            {rules
              .filter(
                (rule) =>
                  rule.enabled &&
                  (rule.orgId === orgId || (rule.includeChildren && org.path.split("/").includes(rule.orgId))),
              )
              .map((rule) => (
                <div key={rule.id} className="bg-muted/40 rounded-md p-4">
                  <h3 className="text-sm font-medium">{rule.name}</h3>
                  <p className="text-muted-foreground mt-2 text-xs">
                    {rule.orgName} →{" "}
                    {
                      presentRole(
                        roles.find((role) => role.id === rule.roleId) ?? { id: rule.roleId, name: rule.roleName },
                      ).name
                    }
                  </p>
                  <p className="text-muted-foreground mt-1 text-xs">
                    {text(rule.includeChildren ? "subtreeMembers" : "directMembers")}
                  </p>
                  <p className="text-muted-foreground mt-1 text-xs">
                    {text("people.excludedCount", { count: rule.excludedUserIds.length })}
                  </p>
                </div>
              ))}
            <Button variant="outline" onClick={() => navigate("/admin/access/rules")}>
              {text("people.manageRules")}
            </Button>
          </div>
        </Modal>
      )}
      {member && !membership && (
        <OrganizationMemberPanel
          userId={member}
          organizationId={orgId}
          initialTab={memberTab}
          onTabChange={setMemberTab}
          onMembership={(mode) => {
            const user = users.find((u) => u.id === member)!;
            setMembership({
              mode,
              userIds: [member],
              sourceOrgId: user.orgIds.includes(orgId)
                ? orgId
                : (user.orgIds.find((id) => subtree.includes(id)) ?? user.orgIds[0] ?? ""),
              targetOrgId: "",
            });
            setReviewMembership(false);
          }}
          onClose={() => setMember(undefined)}
        />
      )}
      {editor && (
        <Modal
          className={editor.kind === "move" ? "h-[min(620px,calc(100dvh-2rem))]" : undefined}
          title={text({ create: "createOrg", edit: "editOrg", move: "moveOrg", delete: "deleteOrg" }[editor.kind])}
          onClose={() => setEditor(undefined)}
          footer={
            <>
              <Button variant="outline" onClick={() => (reviewOrg ? setReviewOrg(false) : setEditor(undefined))}>
                {text(reviewOrg ? "back" : "cancel")}
              </Button>
              {reviewOrg || editor.kind !== "move" ? (
                <SaveButton
                  pending={orgWrite.isPending}
                  label={text("confirmSave")}
                  disabled={
                    !data.canManage ||
                    (!orgName.trim() && editor.kind !== "delete") ||
                    (reviewOrg && orgPreviewVersion !== data.directory.data?.version)
                  }
                  onClick={() =>
                    orgWrite.mutate(undefined, {
                      onSuccess: (result) => {
                        if (editor.kind === "create" && result && typeof result === "object" && "id" in result)
                          setSelected(String(result.id));
                        else if (editor.kind === "move") setSelected(editor.org!.id);
                        else if (editor.kind === "delete" && editor.org?.id === orgId)
                          setSelected(editor.org.parentId ?? "");
                        setEditor(undefined);
                      },
                      onError: () => setReviewOrg(false),
                    })
                  }
                />
              ) : (
                <Button
                  className={accent}
                  disabled={
                    !orgName.trim() ||
                    !data.directory.data ||
                    invalidParents.includes(parent) ||
                    parent === (editor.org?.parentId ?? "")
                  }
                  onClick={() => {
                    setOrgPreviewVersion(data.directory.data!.version);
                    setReviewOrg(true);
                  }}
                >
                  {text("previewImpact")}
                </Button>
              )}
            </>
          }
        >
          <div className="space-y-5">
            {editor.kind === "delete" ? (
              <p className="text-muted-foreground text-sm">{text("deleteOrgHelp", { name: editor.org!.name })}</p>
            ) : (
              <>
                {editor.kind !== "move" && (
                  <Field label={text("name")}>
                    <Input
                      value={orgName}
                      onChange={(e) => {
                        setOrgName(e.target.value);
                        setReviewOrg(false);
                      }}
                    />
                  </Field>
                )}
                {editor.kind === "move" ? (
                  <>
                    <div className="bg-muted/30 space-y-2 rounded-md p-3 text-xs">
                      <p>
                        <span className="text-muted-foreground mr-2">{text("organizationPicker.currentPath")}</span>
                        {path(editor.org!)}
                      </p>
                      <p>
                        <span className="text-muted-foreground mr-2">{text("organizationPicker.nextPath")}</span>
                        {parent ? `${getOrganizationPath(orgs, parent)} / ${orgName}` : orgName}
                      </p>
                    </div>
                    <Field label={text("parentOrg")}>
                      <OrganizationPicker
                        inline
                        orgs={orgs}
                        value={parent}
                        label={text("parentOrg")}
                        allowRoot
                        disabledIds={invalidParents}
                        disabledReason={text("organizationPicker.cycleReason")}
                        onChange={(value) => {
                          setParent(value);
                          setReviewOrg(false);
                        }}
                      />
                    </Field>
                  </>
                ) : (
                  <Field label={text("parentOrg")}>
                    {editor.kind === "create" ? (
                      <OrganizationPicker
                        orgs={orgs}
                        value={parent}
                        label={text("parentOrg")}
                        allowRoot
                        onChange={setParent}
                      />
                    ) : (
                      <p className="bg-muted/40 rounded-md px-3 py-2 text-xs">
                        {orgs.find((o) => o.id === parent)?.name ?? text("rootOrg")}
                      </p>
                    )}
                  </Field>
                )}
              </>
            )}
            {reviewOrg && (
              <div className="bg-muted/50 rounded-lg p-4 text-sm">
                <p>{text("organizationImpact", { count: affectedOrgMembers.length })}</p>
                {data.directory.data && editor.org && editor.kind === "move" && (
                  <OrganizationImpact
                    items={computeMembershipImpact(
                      data.directory.data,
                      roles,
                      rules,
                      orgs,
                      affectedOrgMembers,
                      computeMovedOrganizations(orgs, editor.org.id, parent || null),
                    )}
                  />
                )}
                <p className="text-muted-foreground mt-2 text-xs">{text("organizationImpactHelp")}</p>
              </div>
            )}
          </div>
        </Modal>
      )}
      {membership && (
        <Modal
          className="h-[min(620px,calc(100dvh-2rem))]"
          drawer={!!member}
          description={
            orgs.find((o) => o.id === (membership.mode === "add" ? membership.targetOrgId : membership.sourceOrgId))
              ?.name
          }
          title={
            membership.mode === "add"
              ? text("people.addToOrganization", {
                  name: orgs.find((o) => o.id === membership.targetOrgId)?.name ?? "",
                })
              : text(membership.mode === "transfer" ? "transferMember" : "removeMember")
          }
          onClose={() => setMembership(undefined)}
          footer={
            <>
              <Button
                variant="ghost"
                onClick={() => (reviewMembership ? setReviewMembership(false) : setMembership(undefined))}
              >
                {text(reviewMembership ? "back" : "cancel")}
              </Button>
              <SaveButton
                label={text(reviewMembership ? "confirmSave" : "previewImpact")}
                pending={membershipWrite.isPending}
                disabled={
                  !data.directory.data ||
                  (reviewMembership && membershipPreviewVersion !== data.directory.data?.version) ||
                  !membership.userIds.length ||
                  !data.canManage ||
                  (membership.mode !== "add" && !membership.sourceOrgId) ||
                  (membership.mode === "transfer" && !membership.targetOrgId)
                }
                onClick={() => {
                  if (reviewMembership)
                    membershipWrite.mutate(undefined, {
                      onSuccess: () => setMembership(undefined),
                      onError: () => setReviewMembership(false),
                    });
                  else {
                    setMembershipPreviewVersion(data.directory.data!.version);
                    setReviewMembership(true);
                  }
                }}
              />
            </>
          }
        >
          <div className="space-y-5">
            {membership.mode === "add" && !reviewMembership && (
              <MemberPicker
                options={memberOptions}
                value={membership.userIds}
                onChange={(userIds) => setMembership({ ...membership, userIds })}
                disabled={!data.canManage || membershipWrite.isPending}
                className="h-[min(24rem,45dvh)]"
              />
            )}
            {membership.mode !== "add" && (
              <Field label={text("sourceOrg")}>
                <OrganizationPicker
                  orgs={orgs}
                  value={membership.sourceOrgId}
                  label={text("sourceOrg")}
                  disabledIds={orgs
                    .filter(
                      (node) =>
                        !membership.userIds.every((id) =>
                          users.find((user) => user.id === id)?.orgIds.includes(node.id),
                        ),
                    )
                    .map((node) => node.id)}
                  disabledReason={text("organizationPicker.sourceReason")}
                  onChange={(sourceOrgId) => {
                    setMembership({
                      ...membership,
                      sourceOrgId,
                      targetOrgId: membership.targetOrgId === sourceOrgId ? "" : membership.targetOrgId,
                    });
                    setReviewMembership(false);
                  }}
                />
              </Field>
            )}
            {membership.mode === "transfer" && (
              <Field label={text("targetOrg")}>
                <OrganizationPicker
                  orgs={orgs}
                  value={membership.targetOrgId}
                  label={text("targetOrg")}
                  disabledIds={[membership.sourceOrgId]}
                  disabledReason={text("organizationPicker.targetReason")}
                  onChange={(targetOrgId) => {
                    setMembership({ ...membership, targetOrgId });
                    setReviewMembership(false);
                  }}
                />
              </Field>
            )}
            {reviewMembership && (
              <div className="bg-muted/50 rounded-lg p-4">
                <p className="text-sm font-medium">{text("membershipImpact", { count: membership.userIds.length })}</p>
                <p className="text-muted-foreground mt-2 text-xs leading-relaxed">{text("membershipImpactHelp")}</p>
                {data.directory.data && (
                  <OrganizationImpact
                    items={computeMembershipImpact(
                      data.directory.data,
                      roles,
                      rules,
                      orgs,
                      users
                        .filter((u) => membership.userIds.includes(u.id))
                        .map((u) => ({
                          ...u,
                          orgIds: [
                            ...new Set([
                              ...(membership.mode === "add"
                                ? u.orgIds
                                : u.orgIds.filter((id) => id !== membership.sourceOrgId)),
                              ...(membership.mode === "remove" ? [] : [membership.targetOrgId]),
                            ]),
                          ],
                        })),
                    )}
                  />
                )}
                <p className="mt-3 text-xs">
                  {membership.userIds.map((id) => users.find((u) => u.id === id)?.name ?? id).join(" · ")}
                </p>
              </div>
            )}
          </div>
        </Modal>
      )}
    </Workspace>
  );
}

function OrganizationViews({
  view,
  memory,
  ...props
}: OrganizationWorkspaceProps & { view: string; memory: OrganizationChartMemory }) {
  return (
    <>
      <div className={view === "list" ? "flex min-h-0 flex-1" : "hidden"}>
        <OrganizationWorkspace {...props} />
      </div>
      {view === "chart" && <OrganizationChart {...props} memory={memory} />}
    </>
  );
}
