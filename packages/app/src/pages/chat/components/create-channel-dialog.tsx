import { useMemo, useState } from "react";
import { Check, Search } from "lucide-react";
import { useTranslation } from "react-i18next";

import { CHANNEL_SLUG_MAX_LENGTH, CHANNEL_SLUG_PATTERN } from "@zapvol/common";

import { cn } from "@/lib/utils";
import { AgentAvatar } from "@/components/agent-avatar";
import { AgentSelectItem, NoAgentSelectItem } from "@/components/agent-option-row";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FieldInput, FieldTextarea } from "@/components/ui/field-input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useRouter } from "@/context/router-context";
import { useChatClient } from "@/context/service-context";
import { useAgentList } from "@/hooks/queries/use-agent";
import { useCreateChannel, useUpdateChannel } from "@/hooks/queries/use-chat";

const NO_AGENT_VALUE = "__none__";

interface CreateChannelDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function CreateChannelDialog({ open, onOpenChange }: CreateChannelDialogProps) {
  const { t } = useTranslation("chat");
  const { navigate } = useRouter();
  const createChannel = useCreateChannel();
  const updateChannel = useUpdateChannel();
  const chatClient = useChatClient();
  const { data: agents = [] } = useAgentList();

  const [slug, setSlug] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [agentQuery, setAgentQuery] = useState("");
  const [selectedAgentIds, setSelectedAgentIds] = useState<Set<string>>(new Set());
  const [defaultAgentId, setDefaultAgentId] = useState<string | null>(null);
  const [nudgeAgentId, setNudgeAgentId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const reset = () => {
    setSlug("");
    setName("");
    setDescription("");
    setAgentQuery("");
    setSelectedAgentIds(new Set());
    setDefaultAgentId(null);
    setNudgeAgentId(null);
    setError(null);
    setSubmitting(false);
  };

  const visibleAgents = useMemo(() => {
    const q = agentQuery.trim().toLowerCase();
    return agents
      .filter((a) => a.isActive)
      .filter((a) => {
        if (!q) return true;
        return a.name.toLowerCase().includes(q) || a.slug.toLowerCase().includes(q);
      });
  }, [agents, agentQuery]);

  const toggleAgent = (id: string) => {
    setSelectedAgentIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSubmit = async () => {
    setError(null);
    const trimmedSlug = slug.trim();
    if (!trimmedSlug) {
      setError(t("channel.errors.slugRequired"));
      return;
    }
    if (trimmedSlug.length > CHANNEL_SLUG_MAX_LENGTH || !CHANNEL_SLUG_PATTERN.test(trimmedSlug)) {
      setError(t("channel.errors.slugInvalid"));
      return;
    }

    setSubmitting(true);
    try {
      const id = await createChannel.mutateAsync({
        slug: trimmedSlug,
        name: name.trim() || undefined,
        description: description.trim() || undefined,
        visibility: "private",
      });

      // Bind the channel-level agent slots first. updateChannel auto-adds
      // the bound agents into chat_member via ensureAgentMember, so the
      // multi-select invite step below must filter them out to avoid a
      // unique-violation on the second insert.
      if (defaultAgentId || nudgeAgentId) {
        await updateChannel.mutateAsync({
          channelId: id,
          data: { defaultAgentId, nudgeAgentId },
        });
      }

      const inviteIds = Array.from(selectedAgentIds).filter(
        (agentId) => agentId !== defaultAgentId && agentId !== nudgeAgentId,
      );

      // Best-effort batch invite. Partial failures don't block channel creation.
      if (inviteIds.length > 0) {
        const results = await Promise.allSettled(inviteIds.map((agentId) => chatClient.addMember(id, { agentId })));
        const failedCount = results.filter((r) => r.status === "rejected").length;
        if (failedCount > 0) {
          setError(t("channel.errors.partialInvite", { count: failedCount }));
          // Still navigate — the channel exists.
        }
      }

      reset();
      onOpenChange(false);
      navigate(`/chats/${id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("channel.errors.createFailed"));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) reset();
        onOpenChange(next);
      }}
    >
      <DialogContent className="flex max-h-[85vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl">
        <DialogHeader className="flex-none px-6 pt-6 pb-3">
          <DialogTitle>{t("channel.createTitle")}</DialogTitle>
          <DialogDescription>{t("channel.createDescription")}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-6 py-2">
          <FieldInput
            label={t("channel.fieldSlug")}
            placeholder="frontend-dev"
            value={slug}
            onChange={(e) => setSlug(e.target.value.toLowerCase())}
            maxLength={CHANNEL_SLUG_MAX_LENGTH}
            description={t("channel.slugHint")}
          />
          <FieldInput
            label={t("channel.fieldName")}
            placeholder={t("channel.namePlaceholder")}
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={255}
          />
          <FieldTextarea
            label={t("channel.fieldDescription")}
            placeholder={t("channel.descriptionPlaceholder")}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={2}
            maxLength={2000}
          />

          {/* Agent picker */}
          <div className="flex flex-col gap-2">
            <div className="flex items-baseline justify-between">
              <p className="text-foreground text-xs font-medium">{t("channel.addAgentsLabel")}</p>
              <span className="text-muted-foreground text-2xs">
                {t("channel.selectedCount", { count: selectedAgentIds.size })}
              </span>
            </div>
            <InputGroup className="bg-background h-8">
              <InputGroupAddon>
                <Search className="size-3.5" />
              </InputGroupAddon>
              <InputGroupInput
                value={agentQuery}
                onChange={(e) => setAgentQuery(e.target.value)}
                placeholder={t("channel.searchAgents")}
                className="h-8 text-xs"
              />
            </InputGroup>
            <div className="bg-secondary/30 max-h-44 overflow-y-auto rounded-md border">
              {visibleAgents.length === 0 ? (
                <p className="text-muted-foreground py-6 text-center text-xs">{t("channel.noAgentsToShow")}</p>
              ) : (
                <ul className="flex flex-col">
                  {visibleAgents.map((agent) => {
                    const selected = selectedAgentIds.has(agent.id);
                    return (
                      <li key={agent.id}>
                        <button
                          type="button"
                          onClick={() => toggleAgent(agent.id)}
                          className={cn(
                            "hover:bg-muted flex w-full items-center gap-2 px-2 py-1.5 text-left transition-colors",
                            selected && "bg-muted/60",
                          )}
                        >
                          <AgentAvatar size="sm" name={agent.name} avatar={agent.avatar} />
                          <div className="flex min-w-0 flex-1 flex-col">
                            <span className="truncate text-xs font-medium">{agent.name}</span>
                            <span className="text-muted-foreground text-2xs truncate">@{agent.slug}</span>
                          </div>
                          <div
                            className={cn(
                              "flex size-4 shrink-0 items-center justify-center rounded-sm border",
                              selected
                                ? "bg-primary border-primary text-primary-foreground"
                                : "border-muted-foreground/30",
                            )}
                          >
                            {selected && <Check className="size-3" />}
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
            <p className="text-muted-foreground text-2xs">{t("channel.addAgentsHint")}</p>
          </div>

          {/* Channel-level agent slots — paired horizontally to save vertical space. */}
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <Label className="text-xs">{t("channel.settingsTab.fieldDefaultAgent")}</Label>
              <Select
                value={defaultAgentId ?? NO_AGENT_VALUE}
                onValueChange={(v) => setDefaultAgentId(v === NO_AGENT_VALUE ? null : v)}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent matchTriggerWidth>
                  <NoAgentSelectItem value={NO_AGENT_VALUE} label={t("channel.settingsTab.agentNone")} />
                  {agents
                    .filter((a) => a.isActive)
                    .map((a) => (
                      <AgentSelectItem key={a.id} agent={a} />
                    ))}
                </SelectContent>
              </Select>
              <span className="text-muted-foreground text-xs leading-snug">
                {t("channel.settingsTab.defaultAgentHint")}
              </span>
            </div>

            <div className="flex flex-col gap-1.5">
              <Label className="text-xs">{t("channel.settingsTab.fieldNudgeAgent")}</Label>
              <Select
                value={nudgeAgentId ?? NO_AGENT_VALUE}
                onValueChange={(v) => setNudgeAgentId(v === NO_AGENT_VALUE ? null : v)}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent matchTriggerWidth>
                  <NoAgentSelectItem value={NO_AGENT_VALUE} label={t("channel.settingsTab.agentNone")} />
                  {agents
                    .filter((a) => a.isActive)
                    .map((a) => (
                      <AgentSelectItem key={a.id} agent={a} />
                    ))}
                </SelectContent>
              </Select>
              <span className="text-muted-foreground text-xs leading-snug">
                {t("channel.settingsTab.nudgeAgentHint")}
              </span>
            </div>
          </div>

          {error && <p className="text-destructive text-xs">{error}</p>}
        </div>
        <DialogFooter className="border-border/60 flex-none border-t px-6 py-4">
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={submitting}>
            {t("channel.cancel")}
          </Button>
          <Button onClick={handleSubmit} disabled={submitting || !slug.trim()}>
            {submitting ? t("channel.creating") : t("channel.create")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
