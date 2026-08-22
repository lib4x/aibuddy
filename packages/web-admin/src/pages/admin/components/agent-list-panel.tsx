import { useMemo, useState } from "react";
import type { ColumnDef, Row } from "@tanstack/react-table";
import { ToolCase, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import type { Agent } from "@aibuddy/common";
import { AgentAvatar } from "@aibuddy/app/components/agent-avatar";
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
import { Switch } from "@aibuddy/app/components/ui/switch";
import { useDeleteAgent, useUpdateAgent } from "@aibuddy/app/hooks/queries/use-agent";
import { cn } from "@aibuddy/app/lib/utils";

/** Derive the default slug from a name — the kebab transform used when creating an agent. */
function slugFromName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

// ---------------------------------------------------------------------------
// Column definitions
// ---------------------------------------------------------------------------

function StatusCell({ row }: { row: Row<Agent> }) {
  const agent = row.original;
  const updateAgent = useUpdateAgent();

  return (
    <Switch
      size="sm"
      checked={agent.isActive}
      disabled={updateAgent.isPending}
      onCheckedChange={(checked) => updateAgent.mutate({ idOrSlug: agent.id, data: { isActive: checked } })}
    />
  );
}

export function useAgentColumns(): ColumnDef<Agent>[] {
  const { t } = useTranslation("admin");

  return useMemo(
    (): ColumnDef<Agent>[] => [
      {
        accessorKey: "name",
        header: t("agents.fieldName"),
        cell: ({ row }) => {
          const { name, slug, isBuiltin, avatar, isActive } = row.original;
          // Only surface the slug when it carries information — i.e. it diverges from what
          // the name would auto-generate. When they match, the badge is pure redundancy.
          const showSlug = slug !== slugFromName(name);
          return (
            <div className="flex items-center gap-2.5">
              <AgentAvatar size="sm" name={name} avatar={avatar} flat={!isActive} />
              <span className={cn("font-medium", isActive ? "text-foreground" : "text-muted-foreground")}>{name}</span>
              {showSlug && (
                <Badge variant="secondary" className="text-2xs h-4 px-1.5 font-mono">
                  {slug}
                </Badge>
              )}
              {isBuiltin && (
                <Badge variant="outline" className="text-2xs h-4 px-1.5">
                  {t("agents.builtin")}
                </Badge>
              )}
            </div>
          );
        },
      },
      {
        accessorKey: "category",
        header: t("agents.fieldCategory"),
        cell: ({ row }) => {
          // No category ≡ "general" — matches the edit page's selector default, where a
          // null category displays as "general" rather than an empty / "unset" state.
          const cat = row.original.category ?? "general";
          return (
            <span className="border-border text-muted-foreground inline-flex h-5 items-center rounded border px-1.5 text-xs">
              {t(`agentCategory.${cat}`, { ns: "common", defaultValue: cat })}
            </span>
          );
        },
      },
      {
        accessorKey: "modelId",
        header: t("agents.fieldModel"),
        cell: ({ row }) =>
          row.original.modelId ? (
            <span className="text-muted-foreground font-mono text-xs">{row.original.modelId}</span>
          ) : (
            <span className="text-muted-foreground/40 text-xs">{t("agents.modelDefault")}</span>
          ),
      },
      {
        id: "tools",
        header: t("agents.fieldTools"),
        size: 80,
        enableSorting: false,
        cell: ({ row }) => {
          const tools = row.original.tools;
          const label = !tools || tools.length === 0 ? "0" : tools.includes("*") ? "*" : String(tools.length);
          const empty = label === "0";
          return (
            <span
              className={cn(
                "inline-flex items-center gap-1.5 font-mono text-xs",
                empty ? "text-muted-foreground/40" : "text-muted-foreground",
              )}
            >
              <ToolCase className="size-3" />
              {label}
            </span>
          );
        },
      },
      {
        id: "status",
        accessorKey: "isActive",
        header: t("agents.fieldActive"),
        cell: StatusCell,
        size: 60,
        enableSorting: false,
      },
      {
        id: "actions",
        header: "",
        size: 52,
        enableSorting: false,
        cell: ({ row }) => <DeleteAgentButton agent={row.original} />,
      },
    ],
    [t],
  );
}

/**
 * Delete an expert. The trash icon is ALWAYS clickable — you find out whether it
 * can be removed only after asking. Built-ins and experts a team relies on can't
 * be deleted (that would pull the rug from under a running team); the dialog then
 * explains why and offers to disable an in-use one instead. The backend enforces
 * the same rule regardless.
 */
function DeleteAgentButton({ agent }: { agent: Agent }) {
  const { t } = useTranslation("admin");
  const deleteAgent = useDeleteAgent();
  const updateAgent = useUpdateAgent();
  const [open, setOpen] = useState(false);

  const inUse = !agent.isBuiltin && agent.teamCount > 0;
  const blocked = agent.isBuiltin || inUse;
  const blockedReason = agent.isBuiltin ? t("agents.deleteBuiltin") : t("agents.deleteInUse");

  return (
    <div onClick={(e) => e.stopPropagation()}>
      <Button
        variant="ghost"
        size="icon"
        title={t("agents.delete")}
        aria-label={t("agents.delete")}
        className="text-muted-foreground hover:text-destructive size-8"
        onClick={() => setOpen(true)}
      >
        <Trash2 className="size-4" />
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{blocked ? t("agents.deleteBlockedTitle") : t("agents.deleteTitle")}</DialogTitle>
            <DialogDescription>
              {blocked ? blockedReason : t("agents.deleteDescription", { name: agent.name })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              {blocked ? t("agents.gotIt") : t("agents.cancel")}
            </Button>
            {blocked ? (
              inUse &&
              agent.isActive && (
                <Button
                  disabled={updateAgent.isPending}
                  onClick={() =>
                    updateAgent.mutate(
                      { idOrSlug: agent.id, data: { isActive: false } },
                      {
                        onSuccess: () => {
                          toast.success(t("agents.disabledToast", { name: agent.name }));
                          setOpen(false);
                        },
                      },
                    )
                  }
                >
                  {t("agents.disableInstead")}
                </Button>
              )
            ) : (
              <Button
                variant="destructive"
                disabled={deleteAgent.isPending}
                onClick={() =>
                  deleteAgent.mutate(agent.id, {
                    onSuccess: () => {
                      toast.success(t("agents.deleteToast", { name: agent.name }));
                      setOpen(false);
                    },
                    onError: (err) => toast.error(err instanceof Error ? err.message : t("agents.deleteError")),
                  })
                }
              >
                {deleteAgent.isPending ? t("agents.deleting") : t("agents.delete")}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
