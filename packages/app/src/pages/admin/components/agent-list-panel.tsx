import { useEffect, useMemo, useState } from "react";
import type { ColumnDef, Row } from "@tanstack/react-table";
import { useTranslation } from "react-i18next";

import type { Agent } from "@zapvol/common";

import { AgentAvatar } from "@/components/agent-avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FieldInput } from "@/components/ui/field-input";
import { Switch } from "@/components/ui/switch";
import { useRouter } from "@/context/router-context";
import { useCreateAgent, useUpdateAgent } from "@/hooks/queries/use-agent";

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
        id: "status",
        accessorKey: "isActive",
        header: t("agents.fieldActive"),
        cell: StatusCell,
        size: 50,
        enableSorting: false,
      },
      {
        accessorKey: "name",
        header: t("agents.fieldName"),
        cell: ({ row }) => {
          const { name, slug, isBuiltin, avatar, emoji } = row.original;
          return (
            <div className="flex items-center gap-2">
              <AgentAvatar size="sm" name={name} avatar={avatar} emoji={emoji} />
              <span className="text-foreground font-medium">{name}</span>
              <Badge variant="secondary" className="h-4 px-1.5 font-mono text-[10px]">
                {slug}
              </Badge>
              {isBuiltin && (
                <Badge variant="outline" className="h-4 px-1.5 text-[10px]">
                  {t("agents.builtin")}
                </Badge>
              )}
            </div>
          );
        },
      },
      {
        accessorKey: "description",
        header: t("agents.fieldDescription"),
        cell: ({ row }) => (
          <span className="text-muted-foreground block max-w-xs truncate text-xs">
            {row.original.description || "—"}
          </span>
        ),
      },
      {
        accessorKey: "modelId",
        header: t("agents.fieldModel"),
        cell: ({ row }) =>
          row.original.modelId ? (
            <span className="text-muted-foreground font-mono text-xs">{row.original.modelId}</span>
          ) : (
            <span className="text-muted-foreground/50 text-xs">{t("agents.modelDefault")}</span>
          ),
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
    if (name)
      setSlug(
        name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, ""),
      );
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
