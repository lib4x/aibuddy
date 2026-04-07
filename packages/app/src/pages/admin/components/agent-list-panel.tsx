import { useEffect, useMemo, useState } from "react";
import type { ColumnDef, Row } from "@tanstack/react-table";
import { EllipsisVertical, SquarePen, Trash2 } from "lucide-react";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { FieldInput } from "@/components/ui/field-input";
import { useRouter } from "@/context/router-context";
import { useCreateAgent, useDeleteAgent } from "@/hooks/queries/use-agent";

// ---------------------------------------------------------------------------
// Column definitions
// ---------------------------------------------------------------------------

function ActionsCell({ row, onDelete }: { row: Row<Agent>; onDelete: (id: string) => void }) {
  const { navigate } = useRouter();
  const { t } = useTranslation("admin");
  const agent = row.original;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="size-8">
          <EllipsisVertical className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={() => navigate(`/admin/agents/${agent.id}`)}>
          <SquarePen className="size-4" />
          {t("editUser.edit")}
        </DropdownMenuItem>
        {!agent.isBuiltin && (
          <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={() => onDelete(agent.id)}>
            <Trash2 className="size-4" />
            {t("agents.delete")}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function useAgentColumns(onDelete: (id: string) => void): ColumnDef<Agent>[] {
  const { t } = useTranslation("admin");

  return useMemo(
    (): ColumnDef<Agent>[] => [
      {
        accessorKey: "name",
        header: t("agents.fieldName"),
        cell: ({ row }) => {
          const { name, slug, isBuiltin, isActive, avatar, emoji } = row.original;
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
              {!isActive && (
                <Badge variant="destructive" className="h-4 px-1.5 text-[10px]">
                  {t("agents.inactive")}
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
      {
        id: "actions",
        header: "",
        cell: ({ row }) => <ActionsCell row={row} onDelete={onDelete} />,
        size: 48,
      },
    ],
    [t, onDelete],
  );
}

// ---------------------------------------------------------------------------
// Delete dialog
// ---------------------------------------------------------------------------

export function AgentDeleteDialog({ agentId, onClose }: { agentId: string | null; onClose: () => void }) {
  const { t } = useTranslation("admin");
  const deleteAgent = useDeleteAgent();

  const handleDelete = () => {
    if (!agentId) return;
    deleteAgent.mutate(agentId, { onSuccess: onClose });
  };

  return (
    <Dialog
      open={!!agentId}
      onOpenChange={(open: boolean) => {
        if (!open) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("agents.deleteTitle")}</DialogTitle>
          <DialogDescription>{t("agents.deleteDescription")}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("agents.cancel")}
          </Button>
          <Button variant="destructive" onClick={handleDelete}>
            {t("agents.delete")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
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
