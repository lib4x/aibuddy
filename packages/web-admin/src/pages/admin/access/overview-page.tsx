import { useState } from "react";
import { AlertTriangle, Building2, CheckCircle2, Shield, ShieldAlert, Users, XCircle } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { RbacOrgTreeNode, RbacUserRoleDetail } from "@aibuddy/common";
import { Badge } from "@aibuddy/app/components/ui/badge";
import { Button } from "@aibuddy/app/components/ui/button";
import { Input } from "@aibuddy/app/components/ui/input";
import { Label } from "@aibuddy/app/components/ui/label";
import { ScrollArea } from "@aibuddy/app/components/ui/scroll-area";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@aibuddy/app/components/ui/select";
import { cn } from "@aibuddy/app/lib/utils";
import {
  useCheckPermission,
  useClearDraft,
  useDraft,
  useRbacMatrix,
  useRbacOrgsTree,
  useRbacSummary,
  useSubmitDraft,
  useUserAccess,
} from "@aibuddy/web-admin/hooks/use-rbac";

// ── color tokens from SPEC §5.5 ───────────────────────────────────────────────
const COLOR = {
  org: "#0F766E",
  employee: "#2563EB",
  role: "#7C3AED",
  permission: "#B45309",
  highRisk: "#DC2626",
  success: "#15803D",
  draft: "#CA8A04",
} as const;

// ── Draft bar ─────────────────────────────────────────────────────────────────

function DraftBar() {
  const { t } = useTranslation("rbac");
  const { data: draft } = useDraft();
  const clear = useClearDraft();
  const submit = useSubmitDraft();
  const [submitReason, setSubmitReason] = useState("");

  if (!draft) return null;

  const cs = draft.draft;
  const items =
    (cs.createdRoles?.length ?? 0) +
    (cs.createdPermissions?.length ?? 0) +
    (cs.rolePermissions?.grant.length ?? 0) +
    (cs.rolePermissions?.revoke.length ?? 0) +
    (cs.rules?.create.length ?? 0) +
    (cs.rules?.update.length ?? 0) +
    (cs.rules?.disable.length ?? 0) +
    (cs.manualGrants?.assign.length ?? 0) +
    (cs.manualGrants?.unassign.length ?? 0);

  return (
    <div
      className="sticky top-0 z-20 flex items-center gap-3 border-b px-4 py-2.5 text-sm"
      style={{ backgroundColor: `${COLOR.draft}15`, borderColor: `${COLOR.draft}40` }}
    >
      <span className="font-medium" style={{ color: COLOR.draft }}>
        {t("overview.draft.items", { count: items })}
      </span>
      <span className="text-muted-foreground">·</span>
      <span className="text-muted-foreground">{t("overview.draft.view")}</span>
      <div className="ml-auto flex items-center gap-2">
        <Button
          variant="ghost"
          size="sm"
          disabled={clear.isPending}
          onClick={() => void clear.mutateAsync()}
        >
          {t("overview.draft.discard")}
        </Button>
        <Button
          size="sm"
          style={{ backgroundColor: COLOR.draft, color: "white" }}
          disabled={submit.isPending || !submitReason}
          onClick={() => void submit.mutateAsync({ reason: submitReason })}
        >
          {t("overview.draft.submit")}
        </Button>
        <Input
          className="h-7 w-40 text-xs"
          placeholder="Reason…"
          value={submitReason}
          onChange={(e) => setSubmitReason(e.target.value)}
        />
      </div>
    </div>
  );
}

// ── KPI cards ─────────────────────────────────────────────────────────────────

function KpiCard({
  label,
  value,
  color,
  icon: Icon,
}: {
  label: string;
  value: number | undefined;
  color: string;
  icon: React.ElementType;
}) {
  return (
    <div className="card flex flex-col gap-1 p-4">
      <div className="flex items-center gap-2">
        <Icon className="size-4" style={{ color }} />
        <span className="text-muted-foreground text-xs">{label}</span>
      </div>
      <span className="text-2xl font-semibold tabular-nums">
        {value ?? "—"}
      </span>
    </div>
  );
}

function KpiSection() {
  const { t } = useTranslation("rbac");
  const { data } = useRbacSummary();
  const kpi = t("overview.kpi", { returnObjects: true }) as Record<string, string>;

  const cards = [
    { key: "users", value: data?.activeUsers, color: COLOR.employee, icon: Users },
    { key: "rules", value: data?.rules, color: COLOR.org, icon: Shield },
    { key: "ruleGrants", value: data?.ruleGrants, color: COLOR.org, icon: Shield },
    { key: "roles", value: data?.roles, color: COLOR.role, icon: Shield },
    { key: "highRisk", value: data?.highRiskUsers, color: COLOR.highRisk, icon: ShieldAlert },
    { key: "manual", value: data?.manualGrants, color: COLOR.employee, icon: Users },
    { key: "noRoles", value: data?.activeWithoutRoles, color: COLOR.draft, icon: AlertTriangle },
    { key: "permissions", value: data?.permissions, color: COLOR.permission, icon: Shield },
  ];

  return (
    <div className="grid grid-cols-4 gap-3 xl:grid-cols-8">
      {cards.map(({ key, value, color, icon }) => (
        <KpiCard key={key} label={kpi[key] ?? key} value={value} color={color} icon={icon} />
      ))}
    </div>
  );
}

// ── Org tree ──────────────────────────────────────────────────────────────────

function OrgTreeNode({
  node,
  depth,
  selectedId,
  onSelect,
}: {
  node: RbacOrgTreeNode;
  depth: number;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const { t } = useTranslation("rbac");
  const [expanded, setExpanded] = useState(false);
  const children = useRbacOrgsTree(expanded ? node.id : undefined);

  return (
    <div>
      <button
        className={cn(
          "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors",
          selectedId === node.id
            ? "bg-primary/10 text-primary font-medium"
            : "hover:bg-muted",
        )}
        style={{ paddingLeft: `${8 + depth * 16}px` }}
        onClick={() => {
          if (node.childCount > 0) setExpanded((v) => !v);
          onSelect(node.id);
        }}
      >
        <Building2 className="size-3.5 shrink-0" style={{ color: COLOR.org }} />
        <span className="flex-1 truncate">{node.name}</span>
        {node.memberCount > 0 && (
          <span className="text-muted-foreground text-xs">
            {t("overview.tree.members", { count: node.memberCount })}
          </span>
        )}
      </button>
      {expanded && children.data?.map((child) => (
        <OrgTreeNode
          key={child.id}
          node={child}
          depth={depth + 1}
          selectedId={selectedId}
          onSelect={onSelect}
        />
      ))}
    </div>
  );
}

function OrgTree({
  selectedId,
  onSelect,
}: {
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const { t } = useTranslation("rbac");
  const { data: roots, isLoading } = useRbacOrgsTree(null);

  if (isLoading) return <p className="text-muted-foreground p-3 text-xs">{t("status.loading")}</p>;
  if (!roots?.length) return <p className="text-muted-foreground p-3 text-xs">{t("overview.tree.empty")}</p>;

  return (
    <div className="py-1">
      {roots.map((node) => (
        <OrgTreeNode
          key={node.id}
          node={node}
          depth={0}
          selectedId={selectedId}
          onSelect={onSelect}
        />
      ))}
    </div>
  );
}

// ── Source badge ───────────────────────────────────────────────────────────────

function SourceBadge({ source }: { source: RbacUserRoleDetail["source"] }) {
  const { t } = useTranslation("rbac");
  return (
    <span
      className="rounded-full border px-2 py-0.5 text-xs font-medium"
      style={
        source === "rule"
          ? { borderColor: COLOR.org, color: COLOR.org }
          : { borderColor: COLOR.employee, color: COLOR.employee }
      }
    >
      {t(`overview.roles.source.${source}`)}
    </span>
  );
}

// ── Employee access panel ─────────────────────────────────────────────────────

function EmployeePanel({ userId }: { userId: string }) {
  const { t } = useTranslation("rbac");
  const { data, isLoading } = useUserAccess(userId);

  if (isLoading) return <p className="text-muted-foreground p-4 text-xs">{t("status.loading")}</p>;
  if (!data) return <p className="text-muted-foreground p-4 text-xs">{t("status.failed")}</p>;

  const hasAllAccess = data.permissions.includes("*:*");

  return (
    <div className="space-y-4 p-4">
      {/* roles */}
      <div>
        <h4 className="text-muted-foreground mb-2 text-xs font-medium uppercase tracking-wide">
          {t("overview.roles.title")}
        </h4>
        {data.roles.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t("overview.roles.empty")}</p>
        ) : (
          <div className="space-y-1.5">
            {data.roles.map((ur) => (
              <div key={ur.id} className="flex items-center gap-2 text-sm">
                <span className="font-medium" style={{ color: COLOR.role }}>{ur.roleName}</span>
                <SourceBadge source={ur.source} />
                {ur.source === "rule" && ur.ruleName && (
                  <span className="text-muted-foreground text-xs">
                    {t("overview.roles.viaRule", { name: ur.ruleName })}
                  </span>
                )}
                {ur.expiresAt && (
                  <span className="text-muted-foreground text-xs">
                    {t("overview.roles.expires", {
                      date: new Date(ur.expiresAt).toLocaleDateString(),
                    })}
                  </span>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* effective permissions */}
      <div>
        <h4 className="text-muted-foreground mb-2 flex items-center gap-2 text-xs font-medium uppercase tracking-wide">
          {t("overview.permissions.title")}
          <span className="text-muted-foreground font-normal normal-case">
            {hasAllAccess
              ? t("overview.permissions.allAccess")
              : t("overview.permissions.count", { count: data.permissions.length })}
          </span>
        </h4>
        {!hasAllAccess && (
          <div className="flex flex-wrap gap-1.5">
            {data.permissions.map((p) => (
              <Badge key={p} variant="outline" className="text-xs font-mono" style={{ color: COLOR.permission }}>
                {p}
              </Badge>
            ))}
            {data.permissions.length === 0 && (
              <p className="text-muted-foreground text-sm">{t("overview.permissions.empty")}</p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ── Role × Permission matrix ───────────────────────────────────────────────────

function MatrixSection() {
  const { t } = useTranslation("rbac");
  const { data, isLoading } = useRbacMatrix();

  if (isLoading) return <p className="text-muted-foreground p-4 text-xs">{t("status.loading")}</p>;
  if (!data || (data.roles.length === 0 && data.permissions.length === 0)) {
    return <p className="text-muted-foreground p-4 text-sm">{t("overview.matrix.empty")}</p>;
  }

  const grantSet = new Set(data.grants.map((g) => `${g.roleId}|${g.permissionId}`));

  // group permissions by module
  const modules = [...new Set(data.permissions.map((p) => p.module))].sort();

  // Flatten into rows with an optional module label cell
  type MatrixRow = {
    permId: string;
    permName: string;
    riskLevel: string;
    module: string;
    showModule: boolean;
    moduleRowSpan: number;
  };
  const rows: MatrixRow[] = [];
  for (const mod of modules) {
    const perms = data.permissions.filter((p) => p.module === mod);
    perms.forEach((perm, idx) => {
      rows.push({
        permId: perm.id,
        permName: perm.name,
        riskLevel: perm.riskLevel,
        module: mod,
        showModule: idx === 0,
        moduleRowSpan: perms.length,
      });
    });
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs">
        <thead>
          <tr>
            <th className="text-muted-foreground sticky left-0 bg-background px-3 py-2 text-left font-normal" colSpan={2}>
              {t("perms.sectionTitle")}
            </th>
            {data.roles.map((r) => (
              <th
                key={r.id}
                className="min-w-14 px-2 py-2 text-center font-medium"
                style={{ color: COLOR.role }}
              >
                <span className="block max-w-16 truncate" title={r.name}>{r.name}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.permId} className="border-t hover:bg-muted/30">
              {row.showModule && (
                <td
                  className="sticky left-0 bg-background px-3 py-1.5 align-top font-medium"
                  rowSpan={row.moduleRowSpan}
                  style={{ color: COLOR.permission }}
                >
                  {row.module}
                </td>
              )}
              <td className="text-muted-foreground max-w-32 truncate px-2 py-1" title={row.permId}>
                {row.permId}
                {row.riskLevel === "high" && (
                  <span className="ml-1 font-medium" style={{ color: COLOR.highRisk }}>!</span>
                )}
              </td>
              {data.roles.map((role) => (
                <td key={role.id} className="px-2 py-1 text-center">
                  {grantSet.has(`${role.id}|${row.permId}`) ? (
                    <CheckCircle2 className="mx-auto size-3.5" style={{ color: COLOR.success }} />
                  ) : (
                    <span className="text-muted-foreground/30">·</span>
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ── Permission checker ────────────────────────────────────────────────────────

function CheckerSection() {
  const { t } = useTranslation("rbac");
  const { data: matrix } = useRbacMatrix();
  const [userId, setUserId] = useState("");
  const [permId, setPermId] = useState("");
  const [submitted, setSubmitted] = useState<{ userId: string; permId: string } | null>(null);

  const { data: result, isLoading } = useCheckPermission(
    submitted?.userId ?? null,
    submitted?.permId ?? null,
  );

  function handleCheck() {
    if (userId.trim() && permId) setSubmitted({ userId: userId.trim(), permId });
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1">
          <Label className="text-xs">{t("overview.checker.selectUser")}</Label>
          <Input
            className="h-8 w-48 text-sm"
            placeholder="user-id"
            value={userId}
            onChange={(e) => {
              setUserId(e.target.value);
              setSubmitted(null);
            }}
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label className="text-xs">{t("overview.checker.selectPerm")}</Label>
          <Select
            value={permId}
            onValueChange={(v) => {
              setPermId(v);
              setSubmitted(null);
            }}
          >
            <SelectTrigger className="h-8 w-48 text-sm">
              <SelectValue placeholder={t("overview.checker.selectPerm")} />
            </SelectTrigger>
            <SelectContent>
              {matrix?.permissions.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.id}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <Button
          size="sm"
          className="h-8"
          disabled={!userId.trim() || !permId || isLoading}
          onClick={handleCheck}
        >
          {t("overview.checker.check")}
        </Button>
      </div>

      {!submitted && (
        <p className="text-muted-foreground text-sm">{t("overview.checker.noResult")}</p>
      )}

      {result && (
        <div className="space-y-3 rounded-lg border p-4">
          <div className="flex items-center gap-2 font-medium">
            {result.allowed ? (
              <>
                <CheckCircle2 className="size-4" style={{ color: COLOR.success }} />
                <span style={{ color: COLOR.success }}>{t("overview.checker.allowed")}</span>
              </>
            ) : (
              <>
                <XCircle className="size-4" style={{ color: COLOR.highRisk }} />
                <span style={{ color: COLOR.highRisk }}>{t("overview.checker.denied")}</span>
              </>
            )}
          </div>
          {result.paths.length > 0 && (
            <div className="space-y-1 text-sm">
              {result.paths.map((path, i) => (
                <div key={i} className="flex items-center gap-2">
                  <SourceBadge source={path.source} />
                  <span className="font-medium" style={{ color: COLOR.role }}>{path.roleName}</span>
                  {path.ruleName && (
                    <span className="text-muted-foreground text-xs">
                      {t("overview.checker.via")} {path.ruleName}
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
          {!result.allowed && result.candidateRoles.length > 0 && (
            <div>
              <p className="text-muted-foreground mb-2 text-xs">{t("overview.checker.candidateRoles")}</p>
              <div className="flex flex-wrap gap-1.5">
                {result.candidateRoles.map((r) => (
                  <Badge key={r.id} variant="outline" style={{ color: COLOR.role }}>
                    {r.name}
                  </Badge>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ── Overview page ─────────────────────────────────────────────────────────────

export function OverviewPage() {
  const { t } = useTranslation("rbac");
  const [selectedOrgId, setSelectedOrgId] = useState<string | null>(null);
  const [lookupUserId, setLookupUserId] = useState("");
  const [activeUserId, setActiveUserId] = useState<string | null>(null);

  return (
    <div className="flex flex-1 flex-col">
      <DraftBar />

      <div className="flex-1 space-y-6 p-6">
        {/* KPI row */}
        <KpiSection />

        {/* Org tree + employee panel */}
        <div className="grid grid-cols-[240px_1fr] gap-4">
          {/* Left: org tree */}
          <div className="card flex flex-col overflow-hidden">
            <div className="border-b px-3 py-2 text-xs font-medium" style={{ color: COLOR.org }}>
              {t("overview.tree.title")}
            </div>
            <ScrollArea className="flex-1">
              <OrgTree selectedId={selectedOrgId} onSelect={setSelectedOrgId} />
            </ScrollArea>
          </div>

          {/* Right: employee access lookup */}
          <div className="card flex flex-col">
            <div className="border-b px-4 py-2.5 text-xs font-medium" style={{ color: COLOR.employee }}>
              {t("overview.object.employee")}
            </div>
            <div className="flex items-center gap-2 border-b px-4 py-3">
              <Input
                className="h-7 w-56 text-sm"
                placeholder="user-id"
                value={lookupUserId}
                onChange={(e) => setLookupUserId(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") setActiveUserId(lookupUserId.trim() || null);
                }}
              />
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-xs"
                onClick={() => setActiveUserId(lookupUserId.trim() || null)}
              >
                {t("overview.checker.check")}
              </Button>
            </div>
            {activeUserId ? (
              <ScrollArea className="flex-1">
                <EmployeePanel userId={activeUserId} />
              </ScrollArea>
            ) : (
              <div className="flex flex-1 items-center justify-center p-8 text-center">
                <p className="text-muted-foreground text-sm">{t("overview.object.selectHint")}</p>
              </div>
            )}
          </div>
        </div>

        {/* Role × permission matrix */}
        <div className="card overflow-hidden">
          <div className="border-b px-4 py-2.5 text-xs font-medium" style={{ color: COLOR.role }}>
            {t("overview.matrix.title")}
          </div>
          <MatrixSection />
        </div>

        {/* Permission checker */}
        <div className="card p-4">
          <h3 className="mb-4 text-xs font-medium" style={{ color: COLOR.permission }}>
            {t("overview.checker.title")}
          </h3>
          <CheckerSection />
        </div>
      </div>
    </div>
  );
}
