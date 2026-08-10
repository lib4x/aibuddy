import { useEffect, useId, useMemo, useState } from "react";
import { AlertTriangle, Copy, LogOut, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import type { ChannelMember, ChatConversation } from "@aibuddy/common";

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
import { Textarea } from "@/components/ui/textarea";
import { useDeleteChat, useUpdateChannel } from "@/hooks/queries/use-chat";

import { ChannelCard, Divider, Field, SectionHeading } from "./section";

interface OverviewTabProps {
  conversation: ChatConversation;
  members: ChannelMember[];
  isAdmin: boolean;
  isOwner: boolean;
  onClose: () => void;
  onLeave: () => void;
}

/**
 * Channel Overview — "what this channel is": identity (name / topic / purpose),
 * read-only details, and the lifecycle danger zone. The agent operating
 * contract (replies / nudges / instructions) lives in the Behavior tab.
 *
 * Admins edit identity in place; everyone sees the read-only details. The save
 * sends only name/topic/description — `updateChannel` is a partial update, so
 * the Behavior tab's agent fields are never clobbered.
 */
export function OverviewTab({ conversation, members, isAdmin, isOwner, onClose, onLeave }: OverviewTabProps) {
  const { t, i18n } = useTranslation("chat");
  const updateChannel = useUpdateChannel();
  const deleteChat = useDeleteChat();

  const nameId = useId();
  const topicId = useId();
  const descId = useId();

  const [name, setName] = useState(conversation.name ?? "");
  const [topic, setTopic] = useState(conversation.topic ?? "");
  const [description, setDescription] = useState(conversation.description ?? "");
  const [confirmOpen, setConfirmOpen] = useState(false);

  useEffect(() => {
    setName(conversation.name ?? "");
    setTopic(conversation.topic ?? "");
    setDescription(conversation.description ?? "");
  }, [conversation.id, conversation.name, conversation.topic, conversation.description]);

  const dirty =
    (name || "") !== (conversation.name ?? "") ||
    (topic || "") !== (conversation.topic ?? "") ||
    (description || "") !== (conversation.description ?? "");

  const handleSave = async () => {
    try {
      await updateChannel.mutateAsync({
        channelId: conversation.id,
        data: {
          name: name.trim() ? name.trim() : null,
          topic: topic.trim() ? topic.trim() : null,
          description: description.trim() ? description.trim() : null,
        },
      });
      toast.success(t("channel.overviewTab.saved"));
    } catch {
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

  const createdDate = useMemo(() => {
    const ms = Date.parse(conversation.createdAt);
    if (!Number.isFinite(ms)) return null;
    return new Intl.DateTimeFormat(i18n.language || "en", { dateStyle: "long" }).format(ms);
  }, [conversation.createdAt, i18n.language]);

  const owner = members.find((m) => m.role === "owner");

  return (
    <div className="flex flex-col gap-3">
      {isAdmin ? (
        <ChannelCard>
          <SectionHeading title={t("channel.overviewTab.basicsTitle")} />
          <div className="flex flex-col gap-3">
            <Field label={t("channel.settingsTab.fieldName")} htmlFor={nameId}>
              <Input
                id={nameId}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t("channel.settingsTab.namePlaceholder")}
                maxLength={255}
              />
            </Field>
            <Field label={t("channel.settingsTab.fieldTopic")} htmlFor={topicId}>
              <Input
                id={topicId}
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                placeholder={t("channel.settingsTab.topicPlaceholder")}
                maxLength={500}
              />
            </Field>
            <Field label={t("channel.settingsTab.fieldDescription")} htmlFor={descId}>
              <Textarea
                id={descId}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={t("channel.settingsTab.descriptionPlaceholder")}
                maxLength={2000}
                rows={3}
                className="resize-none"
              />
            </Field>
          </div>
          <div className="mt-4 flex justify-end">
            <Button type="button" size="sm" onClick={handleSave} disabled={!dirty || updateChannel.isPending}>
              {updateChannel.isPending ? t("channel.overviewTab.saving") : t("channel.overviewTab.save")}
            </Button>
          </div>
        </ChannelCard>
      ) : (
        <ChannelCard>
          <SectionHeading title={t("channel.aboutCard.topic")} />
          {conversation.topic ? (
            <p className="text-foreground/90 text-sm leading-relaxed whitespace-pre-wrap">{conversation.topic}</p>
          ) : (
            <p className="text-muted-foreground text-sm">{t("channel.aboutCard.topicEmpty")}</p>
          )}
          {conversation.description && (
            <>
              <Divider />
              <SectionHeading title={t("channel.aboutCard.description")} />
              <p className="text-foreground/90 text-sm leading-relaxed whitespace-pre-wrap">
                {conversation.description}
              </p>
            </>
          )}
        </ChannelCard>
      )}

      {/* ── Details (read-only, everyone) ── */}
      <ChannelCard>
        <SectionHeading title={t("channel.overviewTab.detailsTitle")} />
        {createdDate && (
          <p className="text-foreground/90 text-sm">
            {owner?.name ? t("channel.aboutCard.createdByLine", { name: owner.name, date: createdDate }) : createdDate}
          </p>
        )}
        {/* Channel ID — kept for support/debugging but de-emphasized: a subtle
            muted one-liner that copies on click, not a labeled field. */}
        <button
          type="button"
          onClick={() => void navigator.clipboard.writeText(conversation.id)}
          title={t("channel.copyId")}
          className="text-muted-foreground/70 hover:text-muted-foreground text-2xs mt-1.5 inline-flex max-w-full cursor-pointer items-center gap-1 transition-colors"
        >
          <span className="truncate font-mono">{conversation.id}</span>
          <Copy className="size-3 shrink-0" />
        </button>

        {!isOwner && (
          <>
            <Divider />
            <button
              type="button"
              onClick={onLeave}
              className="text-destructive hover:bg-destructive/10 inline-flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm font-medium transition-colors"
            >
              <LogOut className="size-4" />
              {t("channel.leave")}
            </button>
          </>
        )}
      </ChannelCard>

      {/* ── Danger zone (owner only) ── */}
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
