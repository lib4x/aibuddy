import { useMemo, useState } from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { useTranslation } from "react-i18next";

import { CHANNEL_SLUG_MAX_LENGTH, CHANNEL_SLUG_PATTERN } from "@zapvol/common";

import { cn } from "@/lib/utils";
import { AgentAvatar } from "@/components/agent-avatar";
import { AgentSelectItem, NoAgentSelectItem } from "@/components/agent-option-row";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FieldInput, FieldTextarea } from "@/components/ui/field-input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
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
  const [selectedAgentIds, setSelectedAgentIds] = useState<Set<string>>(new Set());
  const [pickerOpen, setPickerOpen] = useState(false);
  const [defaultAgentId, setDefaultAgentId] = useState<string | null>(null);
  const [nudgeAgentId, setNudgeAgentId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const reset = () => {
    setSlug("");
    setName("");
    setDescription("");
    setSelectedAgentIds(new Set());
    setPickerOpen(false);
    setDefaultAgentId(null);
    setNudgeAgentId(null);
    setError(null);
    setSubmitting(false);
  };

  const activeAgents = useMemo(() => agents.filter((a) => a.isActive), [agents]);
  const selectedAgents = useMemo(
    () => activeAgents.filter((a) => selectedAgentIds.has(a.id)),
    [activeAgents, selectedAgentIds],
  );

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

          {/* Agent invite — collapsed multi-select. Stays compact regardless of
              how many agents exist: a trigger + selected avatar chips; the
              searchable list lives in a popover, not inline. */}
          <div className="flex flex-col gap-2">
            <div className="flex items-baseline justify-between">
              <p className="text-foreground text-xs font-medium">{t("channel.addAgentsLabel")}</p>
              <span className="text-muted-foreground text-2xs">
                {t("channel.selectedCount", { count: selectedAgentIds.size })}
              </span>
            </div>

            <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
              <PopoverTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  role="combobox"
                  aria-expanded={pickerOpen}
                  className="h-8 w-full justify-between font-normal"
                >
                  {selectedAgents.length === 0 ? (
                    <span className="text-muted-foreground text-xs">{t("channel.searchAgents")}</span>
                  ) : (
                    // Selected shown as an overlapping avatar stack — fixed height,
                    // so picking more agents never grows the dialog.
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="flex -space-x-2">
                        {selectedAgents.slice(0, 6).map((a) => (
                          <AgentAvatar
                            key={a.id}
                            size="sm"
                            shape="square"
                            name={a.name}
                            avatar={a.avatar}
                            className="ring-background ring-2"
                          />
                        ))}
                      </span>
                      {selectedAgents.length > 6 && (
                        <span className="text-muted-foreground text-2xs">+{selectedAgents.length - 6}</span>
                      )}
                    </span>
                  )}
                  <ChevronsUpDown className="text-muted-foreground size-4 shrink-0 opacity-50" />
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0" align="start" sideOffset={4}>
                <Command>
                  <CommandInput placeholder={t("channel.searchAgents")} className="text-xs" />
                  <CommandList className="max-h-56">
                    <CommandEmpty className="text-muted-foreground py-6 text-center text-xs">
                      {t("channel.noAgentsToShow")}
                    </CommandEmpty>
                    <CommandGroup>
                      {activeAgents.map((agent) => {
                        const selected = selectedAgentIds.has(agent.id);
                        return (
                          <CommandItem
                            key={agent.id}
                            value={`${agent.name} ${agent.slug}`}
                            onSelect={() => toggleAgent(agent.id)}
                            className="gap-2"
                          >
                            <AgentAvatar size="sm" shape="square" name={agent.name} avatar={agent.avatar} />
                            {/* avatar + name + description on a single truncated line */}
                            <span className="min-w-0 flex-1 truncate text-xs">
                              <span className="text-foreground font-medium">{agent.name}</span>
                              {agent.description && (
                                <span className="text-muted-foreground"> · {agent.description}</span>
                              )}
                            </span>
                            <Check
                              className={cn("size-4 shrink-0", selected ? "text-primary opacity-100" : "opacity-0")}
                            />
                          </CommandItem>
                        );
                      })}
                    </CommandGroup>
                  </CommandList>
                </Command>
              </PopoverContent>
            </Popover>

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
                  {activeAgents.map((a) => (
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
                  {activeAgents.map((a) => (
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
        <DialogFooter className="border-border/60 flex-none border-t px-6 py-3">
          <Button size="sm" variant="ghost" onClick={() => onOpenChange(false)} disabled={submitting}>
            {t("channel.cancel")}
          </Button>
          <Button size="sm" onClick={handleSubmit} disabled={submitting || !slug.trim()}>
            {submitting ? t("channel.creating") : t("channel.create")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
