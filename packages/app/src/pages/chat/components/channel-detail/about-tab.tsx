import { useMemo } from "react";
import type { ReactNode } from "react";
import { Copy, LogOut } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ChannelMember, ChatConversation } from "@zapvol/common";

import { cn } from "@/lib/utils";

interface AboutTabProps {
  conversation: ChatConversation;
  members: ChannelMember[];
  isAdmin: boolean;
  isOwner: boolean;
  onEditField: (field: "topic" | "description") => void;
  onLeave: () => void;
}

export function AboutTab({ conversation, members, isAdmin, isOwner, onEditField, onLeave }: AboutTabProps) {
  const { t, i18n } = useTranslation("chat");

  const createdDate = useMemo(() => {
    const ms = Date.parse(conversation.createdAt);
    if (!Number.isFinite(ms)) return null;
    return new Intl.DateTimeFormat(i18n.language || "en", { dateStyle: "long" }).format(ms);
  }, [conversation.createdAt, i18n.language]);

  const owner = members.find((m) => m.role === "owner");
  const humanCount = members.filter((m) => m.type === "user").length;
  const agentCount = members.filter((m) => m.type === "agent").length;
  const adminCount = members.filter((m) => m.role === "admin").length;
  const ownerCount = owner ? 1 : 0;

  const handleCopyId = () => {
    void navigator.clipboard.writeText(conversation.id);
  };

  return (
    <div className="flex flex-col gap-3">
      <ChannelCard>
        <CardHeading
          label={t("channel.aboutCard.topic")}
          actionLabel={isAdmin ? t("channel.aboutCard.edit") : undefined}
          onAction={() => onEditField("topic")}
        />
        {conversation.topic ? (
          <p className="text-foreground/90 text-sm leading-relaxed whitespace-pre-wrap">{conversation.topic}</p>
        ) : (
          <p className="text-muted-foreground text-sm">{t("channel.aboutCard.topicEmpty")}</p>
        )}
      </ChannelCard>

      <ChannelCard>
        <CardHeading
          label={t("channel.aboutCard.description")}
          actionLabel={isAdmin ? t("channel.aboutCard.edit") : undefined}
          onAction={() => onEditField("description")}
        />
        {conversation.description ? (
          <p className="text-foreground/90 text-sm leading-relaxed whitespace-pre-wrap">{conversation.description}</p>
        ) : (
          <p className="text-muted-foreground text-sm">{t("channel.aboutCard.descriptionEmpty")}</p>
        )}
      </ChannelCard>

      <ChannelCard>
        <CardHeading label={t("channel.aboutCard.createdBy")} />
        {createdDate && (
          <p className="text-foreground/90 text-sm">
            {owner?.name ? t("channel.aboutCard.createdByLine", { name: owner.name, date: createdDate }) : createdDate}
          </p>
        )}
        <p className="text-muted-foreground mt-2 text-xs">
          <span className="font-medium">{t("channel.aboutCard.composition")}</span>
          <span className="mx-1.5">·</span>
          {t("channel.members", { count: members.length })}
          <span className="mx-1.5">·</span>
          {t("channel.stats.humans")}: {humanCount}
          <span className="mx-1.5">·</span>
          {t("channel.stats.agents")}: {agentCount}
          {(ownerCount > 0 || adminCount > 0) && (
            <>
              <span className="mx-1.5">·</span>
              {t("channel.stats.rolesSummary", { owners: ownerCount, admins: adminCount })}
            </>
          )}
        </p>
      </ChannelCard>

      <ChannelCard>
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="text-muted-foreground text-2xs font-medium tracking-wide uppercase">
              {t("channel.channelId")}
            </span>
            <span className="text-foreground/80 truncate font-mono text-xs">{conversation.id}</span>
          </div>
          <button
            type="button"
            onClick={handleCopyId}
            className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-xs transition-colors"
            title={t("channel.copyId")}
          >
            <Copy className="size-3.5" />
            {t("channel.copyId")}
          </button>
        </div>
        {!isOwner && (
          <>
            <hr className="border-border/60 my-3" />
            <button
              type="button"
              onClick={onLeave}
              className="text-destructive hover:bg-destructive/10 inline-flex items-center gap-2 rounded-md px-2 py-1.5 text-sm font-medium transition-colors"
            >
              <LogOut className="size-4" />
              {t("channel.leave")}
            </button>
          </>
        )}
      </ChannelCard>
    </div>
  );
}

function ChannelCard({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("bg-card border-border/60 rounded-lg border p-4", className)}>{children}</div>;
}

function CardHeading({ label, actionLabel, onAction }: { label: string; actionLabel?: string; onAction?: () => void }) {
  return (
    <div className="mb-1.5 flex items-center justify-between gap-2">
      <span className="text-foreground text-sm font-semibold">{label}</span>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="text-primary hover:text-primary/80 cursor-pointer text-xs font-medium transition-colors"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}
