import { useMemo, useState } from "react";
import { ArrowLeft, ArrowRight, Check, Lock } from "lucide-react";
import { useTranslation } from "react-i18next";

import {
  CHANNEL_SLUG_MAX_LENGTH,
  CHANNEL_SLUG_PATTERN,
  PLATFORM_AGENT_SLUGS,
  SYSTEM_LEAD_AGENT,
} from "@aibuddy/common";

import { cn } from "@/lib/utils";
import { AgentAvatar } from "@/components/agent-avatar";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { FieldInput, FieldTextarea } from "@/components/ui/field-input";
import { useRouter } from "@/context/router-context";
import { useChatClient } from "@/context/service-context";
import { useAgentList } from "@/hooks/queries/use-agent";
import { useCreateChannel } from "@/hooks/queries/use-chat";

interface CreateChannelDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

type Step = 1 | 2;

// Two-step wizard. The body region is a FIXED height shared by both steps, and the
// step-2 member list scrolls inside a `flex-1` box — so neither switching steps nor
// filtering the search ever changes the dialog height (no flicker).
export function CreateChannelDialog({ open, onOpenChange }: CreateChannelDialogProps) {
  const { t } = useTranslation("chat");
  const { navigate } = useRouter();
  const createChannel = useCreateChannel();
  const chatClient = useChatClient();
  const { data: agents = [] } = useAgentList();

  const [step, setStep] = useState<Step>(1);
  const [slug, setSlug] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [selectedAgentIds, setSelectedAgentIds] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const reset = () => {
    setStep(1);
    setSlug("");
    setName("");
    setDescription("");
    setSelectedAgentIds(new Set());
    setError(null);
    setSubmitting(false);
  };

  // The lead is built-in (auto-attached server-side); the member picker offers only
  // the specialists the lead can delegate to.
  const activeAgents = useMemo(
    () => agents.filter((a) => a.isActive && !PLATFORM_AGENT_SLUGS.includes(a.slug)),
    [agents],
  );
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

  const slugTrim = slug.trim();
  const slugValid =
    slugTrim.length > 0 && slugTrim.length <= CHANNEL_SLUG_MAX_LENGTH && CHANNEL_SLUG_PATTERN.test(slugTrim);

  // Live feedback under the handle field: neutral hint → green ok → red invalid.
  const slugDescription =
    slugTrim.length === 0 ? (
      t("channel.slugHint")
    ) : slugValid ? (
      <span className="text-primary flex items-center gap-1">
        <Check className="size-3" />
        {t("channel.wizard.slugOk")}
      </span>
    ) : (
      <span className="text-destructive">{t("channel.errors.slugInvalid")}</span>
    );

  const goToMembers = () => {
    if (!slugTrim) {
      setError(t("channel.errors.slugRequired"));
      return;
    }
    if (!slugValid) {
      setError(t("channel.errors.slugInvalid"));
      return;
    }
    setError(null);
    setStep(2);
  };

  const handleSubmit = async () => {
    setError(null);
    setSubmitting(true);
    try {
      // The server auto-attaches the built-in lead (responder) + nudge — no agent
      // slots to pick. We only invite the chosen specialist members.
      const id = await createChannel.mutateAsync({
        slug: slugTrim,
        name: name.trim() || undefined,
        description: description.trim() || undefined,
        visibility: "private",
      });

      const inviteIds = Array.from(selectedAgentIds);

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
      navigate(`/teams/${id}`);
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
      <DialogContent className="flex flex-col gap-0 overflow-hidden p-0 sm:max-w-xl">
        {/* Header + stepper */}
        <div className="flex-none border-b px-6 pt-5 pb-4">
          <DialogTitle className="text-base font-semibold tracking-tight">{t("channel.createTitle")}</DialogTitle>
          <DialogDescription className="mt-1 text-xs leading-relaxed">{t("channel.wizard.subtitle")}</DialogDescription>

          {/* Segmented progress — reads as one unit; scales if a step is ever added. */}
          <div className="mt-4">
            <div className="mb-2.5 flex items-center gap-2 text-sm">
              <span className="bg-primary/10 text-primary text-2xs rounded px-1.5 py-0.5 font-mono font-semibold">
                {t("channel.wizard.stepN", { n: step })}
              </span>
              <span className="text-foreground font-medium">
                {step === 1 ? t("channel.wizard.step1") : t("channel.wizard.step2")}
              </span>
              <span className="text-muted-foreground truncate text-xs">
                {step === 1
                  ? `· ${t("channel.wizard.nextIs", { label: t("channel.wizard.step2") })}`
                  : `· ${t("channel.wizard.finalStep")}`}
              </span>
            </div>
            <div className="flex gap-1.5">
              <span className="bg-primary h-1.5 flex-1 rounded-full" />
              <span
                className={cn("h-1.5 flex-1 rounded-full transition-colors", step === 2 ? "bg-primary" : "bg-border")}
              />
            </div>
          </div>
        </div>

        {/* Body — fixed height shared by both steps */}
        <div className="h-[336px] flex-none">
          {step === 1 ? (
            <div className="flex h-full flex-col gap-4 px-6 py-5">
              <FieldInput
                label={t("channel.fieldSlug")}
                placeholder="frontend-dev"
                value={slug}
                onChange={(e) => setSlug(e.target.value.toLowerCase())}
                maxLength={CHANNEL_SLUG_MAX_LENGTH}
                className="font-mono"
                description={slugDescription}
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
                rows={3}
                maxLength={2000}
              />
              {error && <p className="text-destructive text-xs">{error}</p>}
            </div>
          ) : (
            <div className="flex h-full flex-col gap-3 px-6 py-5">
              {/* Always-included lead — explains the team = lead + specialists model */}
              <div className="flex flex-col gap-1.5">
                <p className="text-muted-foreground text-2xs font-medium tracking-wide uppercase">
                  {t("channel.wizard.leadSection")}
                </p>
                <div className="border-primary/15 bg-primary/5 flex items-center gap-3 rounded-lg border px-2.5 py-2">
                  <AgentAvatar
                    size="sm"
                    shape="square"
                    name={SYSTEM_LEAD_AGENT.name}
                    avatar={SYSTEM_LEAD_AGENT.avatar}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-foreground truncate text-sm font-medium">{SYSTEM_LEAD_AGENT.name}</span>
                      <span className="border-primary/25 text-primary text-2xs rounded border px-1.5 py-px font-medium tracking-wide uppercase">
                        {t("channel.wizard.leadBadge")}
                      </span>
                    </div>
                    <p className="text-muted-foreground truncate text-xs">{t("channel.wizard.leadRole")}</p>
                  </div>
                  <Lock className="text-muted-foreground/50 size-3.5 shrink-0" />
                </div>
              </div>

              {/* Specialists — searchable list, scrolls inside a fixed-height box */}
              <Command className="min-h-0 flex-1 border-none bg-transparent">
                <CommandInput placeholder={t("channel.searchAgents")} className="text-xs" />
                <CommandList className="min-h-0 flex-1 scrollbar-thin">
                  <CommandEmpty className="text-muted-foreground py-6 text-center text-xs">
                    {t("channel.noAgentsToShow")}
                  </CommandEmpty>
                  <CommandGroup heading={t("channel.wizard.specialists")}>
                    {activeAgents.map((agent) => {
                      const selected = selectedAgentIds.has(agent.id);
                      return (
                        <CommandItem
                          key={agent.id}
                          value={`${agent.name} ${agent.slug}`}
                          onSelect={() => toggleAgent(agent.id)}
                          className={cn("gap-3 rounded-lg px-2.5 py-2", selected && "bg-primary/5")}
                        >
                          <AgentAvatar size="sm" shape="square" name={agent.name} avatar={agent.avatar} />
                          <span className="min-w-0 flex-1">
                            <span className="text-foreground block truncate text-sm font-medium">{agent.name}</span>
                            {agent.description && (
                              <span className="text-muted-foreground block truncate text-xs">{agent.description}</span>
                            )}
                          </span>
                          <span
                            className={cn(
                              "flex size-[18px] shrink-0 items-center justify-center rounded-md border transition-colors",
                              selected
                                ? "border-primary bg-primary text-primary-foreground"
                                : "border-muted-foreground/30",
                            )}
                          >
                            {selected && <Check className="size-3" />}
                          </span>
                        </CommandItem>
                      );
                    })}
                  </CommandGroup>
                </CommandList>
              </Command>
            </div>
          )}
        </div>

        {/* Footer — step-dependent */}
        <div className="bg-muted/30 flex flex-none items-center gap-3 border-t px-6 py-3">
          {step === 1 ? (
            <>
              <Button size="sm" variant="ghost" onClick={() => onOpenChange(false)} disabled={submitting}>
                {t("channel.cancel")}
              </Button>
              <Button size="sm" className="ml-auto" onClick={goToMembers}>
                {t("channel.wizard.next")}
                <ArrowRight className="size-4" />
              </Button>
            </>
          ) : (
            <>
              <div className="mr-auto flex min-w-0 items-center gap-2">
                {selectedAgents.length > 0 && (
                  <span className="flex -space-x-2">
                    {selectedAgents.slice(0, 5).map((a) => (
                      <AgentAvatar
                        key={a.id}
                        size="sm"
                        shape="square"
                        name={a.name}
                        avatar={a.avatar}
                        className="ring-muted/30 ring-2"
                      />
                    ))}
                  </span>
                )}
                <span className="text-muted-foreground text-xs">
                  {t("channel.selectedCount", { count: selectedAgentIds.size })}
                </span>
              </div>
              <Button size="sm" variant="outline" onClick={() => setStep(1)} disabled={submitting}>
                <ArrowLeft className="size-4" />
                {t("channel.wizard.back")}
              </Button>
              <Button size="sm" onClick={handleSubmit} disabled={submitting || !slugValid}>
                {submitting ? t("channel.creating") : t("channel.create")}
              </Button>
            </>
          )}
        </div>

        {/* Post-submit error surfaces on the members step */}
        {step === 2 && error && (
          <p className="text-destructive border-t px-6 py-2 text-xs" role="alert">
            {error}
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}
