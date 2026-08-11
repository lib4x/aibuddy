import { useEffect, useMemo, useState } from "react";
import type { ColumnDef, Row } from "@tanstack/react-table";
import { ToolCase } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { Agent } from "@aibuddy/common";

import { cn } from "@aibuddy/app/lib/utils";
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
import { FieldInput } from "@aibuddy/app/components/ui/field-input";
import { Switch } from "@aibuddy/app/components/ui/switch";
import { useRouter } from "@aibuddy/app/context/router-context";
import { useCreateAgent, useUpdateAgent } from "@aibuddy/app/hooks/queries/use-agent";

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
              <span className={cn("font-medium", isActive ? "text-foreground" : "text-muted-foreground")}>
                {name}
              </span>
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
    ],
    [t],
  );
}

// ---------------------------------------------------------------------------
// Add Agent Dialog
// ---------------------------------------------------------------------------

export function AddAgentDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useTranslation("admin");
  const { navigate } = useRouter();
  const createAgent = useCreateAgent();

  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");

  useEffect(() => {
    if (open) {
      setName("");
      setSlug("");
    }
  }, [open]);

  useEffect(() => {
    if (name) setSlug(slugFromName(name));
  }, [name]);

  const handleCreate = () => {
    createAgent.mutate(
      { slug, name },
      {
        onSuccess: (created) => {
          onOpenChange(false);
          navigate(`/admin/agents/${created.id}`);
        },
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("agents.addTitle")}</DialogTitle>
          <DialogDescription>{t("agents.addDescription")}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4 py-2">
          <FieldInput
            label={t("agents.fieldName")}
            labelClassName="text-xs"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Code Assistant"
            autoFocus
          />
          <FieldInput
            label={t("agents.fieldSlug")}
            labelClassName="text-xs"
            value={slug}
            onChange={(e) => setSlug(e.target.value)}
            placeholder="code-assistant"
            className="font-mono text-sm"
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("agents.cancel")}
          </Button>
          <Button onClick={handleCreate} disabled={createAgent.isPending || slug.length < 2 || name.length < 1}>
            {createAgent.isPending ? t("agents.saving") : t("agents.create")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
