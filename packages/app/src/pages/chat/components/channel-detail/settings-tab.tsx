import { useEffect, useId, useState } from "react";
import { AlertTriangle, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import type { ChatConversation } from "@zapvol/common";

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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useAgentList } from "@/hooks/queries/use-agent";
import { useDeleteChat, useUpdateChannel } from "@/hooks/queries/use-chat";

type Visibility = "public" | "private";

const NO_AGENT_VALUE = "__none__";

interface SettingsTabProps {
  conversation: ChatConversation;
  isAdmin: boolean;
  isOwner: boolean;
  onClose: () => void;
}

export function SettingsTab({ conversation, isAdmin, isOwner, onClose }: SettingsTabProps) {
  const { t } = useTranslation("chat");
  const updateChannel = useUpdateChannel();
  const deleteChat = useDeleteChat();

  const nameId = useId();
  const topicId = useId();
  const descId = useId();
  const visibilityId = useId();
  const defaultAgentSelectId = useId();
  const nudgeAgentSelectId = useId();

  const { data: agents } = useAgentList();

  const [name, setName] = useState(conversation.name ?? "");
  const [topic, setTopic] = useState(conversation.topic ?? "");
  const [description, setDescription] = useState(conversation.description ?? "");
  const [visibility, setVisibility] = useState<Visibility>((conversation.visibility as Visibility | null) ?? "private");
  const [defaultAgentId, setDefaultAgentId] = useState<string | null>(conversation.defaultAgentId);
  const [nudgeAgentId, setNudgeAgentId] = useState<string | null>(conversation.nudgeAgentId);
  const [confirmOpen, setConfirmOpen] = useState(false);

  useEffect(() => {
    setName(conversation.name ?? "");
    setTopic(conversation.topic ?? "");
    setDescription(conversation.description ?? "");
    setVisibility((conversation.visibility as Visibility | null) ?? "private");
    setDefaultAgentId(conversation.defaultAgentId);
    setNudgeAgentId(conversation.nudgeAgentId);
  }, [
    conversation.id,
    conversation.name,
    conversation.topic,
    conversation.description,
    conversation.visibility,
    conversation.defaultAgentId,
    conversation.nudgeAgentId,
  ]);

  const dirty =
    (name || "") !== (conversation.name ?? "") ||
    (topic || "") !== (conversation.topic ?? "") ||
    (description || "") !== (conversation.description ?? "") ||
    visibility !== ((conversation.visibility as Visibility | null) ?? "private") ||
    defaultAgentId !== conversation.defaultAgentId ||
    nudgeAgentId !== conversation.nudgeAgentId;

  const handleSave = async () => {
    try {
      await updateChannel.mutateAsync({
        channelId: conversation.id,
        data: {
          name: name.trim() ? name.trim() : null,
          topic: topic.trim() ? topic.trim() : null,
          description: description.trim() ? description.trim() : null,
          visibility,
          defaultAgentId,
          nudgeAgentId,
        },
      });
      toast.success(t("channel.settingsTab.saved"));
    } catch {
      // mutation surfaces error via React Query; toast for visibility
      toast.error(t("channel.errors.createFailed"));
    }
  };

  const handleDelete = async () => {
    try {
      await deleteChat.mutateAsync(conversation.id);
      setConfirmOpen(false);
      onClose();
    } catch {
      toast.error(t("channel.errors.createFailed"));
    }
  };

  if (!isAdmin) {
    return (
      <div className="bg-card border-border/60 rounded-lg border p-4">
        <p className="text-muted-foreground text-sm">{t("channel.settingsTab.ownerOnlyHint")}</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="bg-card border-border/60 rounded-lg border p-4">
        <div className="mb-3 flex flex-col gap-0.5">
          <span className="text-foreground text-sm font-semibold">{t("channel.settingsTab.editTitle")}</span>
          <span className="text-muted-foreground text-xs">{t("channel.settingsTab.editDescription")}</span>
        </div>

        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={nameId} className="text-xs">
              {t("channel.settingsTab.fieldName")}
            </Label>
            <Input
              id={nameId}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("channel.settingsTab.namePlaceholder")}
              maxLength={255}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor={topicId} className="text-xs">
              {t("channel.settingsTab.fieldTopic")}
            </Label>
            <Input
              id={topicId}
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder={t("channel.settingsTab.topicPlaceholder")}
              maxLength={500}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor={descId} className="text-xs">
              {t("channel.settingsTab.fieldDescription")}
            </Label>
            <Textarea
              id={descId}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t("channel.settingsTab.descriptionPlaceholder")}
              maxLength={2000}
              rows={3}
              className="resize-none"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor={visibilityId} className="text-xs">
              {t("channel.settingsTab.fieldVisibility")}
            </Label>
            <Select value={visibility} onValueChange={(v) => setVisibility(v as Visibility)}>
              <SelectTrigger id={visibilityId} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent matchTriggerWidth>
                <SelectItem value="private">{t("channel.visibility.private")}</SelectItem>
                <SelectItem value="public">{t("channel.visibility.public")}</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={defaultAgentSelectId} className="text-xs">
                {t("channel.settingsTab.fieldDefaultAgent")}
              </Label>
              <Select
                value={defaultAgentId ?? NO_AGENT_VALUE}
                onValueChange={(v) => setDefaultAgentId(v === NO_AGENT_VALUE ? null : v)}
              >
                <SelectTrigger id={defaultAgentSelectId} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent matchTriggerWidth>
                  <NoAgentSelectItem value={NO_AGENT_VALUE} label={t("channel.settingsTab.agentNone")} />
                  {agents?.map((a) => (
                    <AgentSelectItem key={a.id} agent={a} />
                  ))}
                </SelectContent>
              </Select>
              <span className="text-muted-foreground text-xs leading-snug">
                {t("channel.settingsTab.defaultAgentHint")}
              </span>
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor={nudgeAgentSelectId} className="text-xs">
                {t("channel.settingsTab.fieldNudgeAgent")}
              </Label>
              <Select
                value={nudgeAgentId ?? NO_AGENT_VALUE}
                onValueChange={(v) => setNudgeAgentId(v === NO_AGENT_VALUE ? null : v)}
              >
                <SelectTrigger id={nudgeAgentSelectId} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent matchTriggerWidth>
                  <NoAgentSelectItem value={NO_AGENT_VALUE} label={t("channel.settingsTab.agentNone")} />
                  {agents?.map((a) => (
                    <AgentSelectItem key={a.id} agent={a} />
                  ))}
                </SelectContent>
              </Select>
              <span className="text-muted-foreground text-xs leading-snug">
                {t("channel.settingsTab.nudgeAgentHint")}
              </span>
            </div>
          </div>

          <div className="flex justify-end pt-1">
            <Button type="button" size="sm" onClick={handleSave} disabled={!dirty || updateChannel.isPending}>
              {updateChannel.isPending ? t("channel.settingsTab.saving") : t("channel.settingsTab.save")}
            </Button>
          </div>
        </div>
      </div>

      {isOwner && (
        <div className="border-destructive/40 bg-destructive/5 rounded-lg border p-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="text-destructive mt-0.5 size-4 shrink-0" />
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <div className="flex flex-col gap-0.5">
                <span className="text-foreground text-sm font-semibold">
                  {t("channel.settingsTab.dangerZoneTitle")}
                </span>
                <span className="text-muted-foreground text-xs">{t("channel.settingsTab.dangerZoneDescription")}</span>
              </div>
              <div>
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  onClick={() => setConfirmOpen(true)}
                  className="h-7 gap-1.5 text-xs"
                >
                  <Trash2 className="size-3.5" />
                  {t("channel.settingsTab.deleteChannel")}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("channel.settingsTab.deleteConfirmTitle", { slug: conversation.slug ?? "" })}</DialogTitle>
            <DialogDescription>{t("channel.settingsTab.deleteConfirmBody")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfirmOpen(false)} disabled={deleteChat.isPending}>
              {t("channel.settingsTab.cancel")}
            </Button>
            <Button variant="destructive" onClick={handleDelete} disabled={deleteChat.isPending}>
              {t("channel.settingsTab.deleteConfirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
