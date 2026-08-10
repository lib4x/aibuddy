import { useTranslation } from "react-i18next";

import type { ChannelMember } from "@aibuddy/common";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

import { InviteMemberView } from "./invite-member-view";

interface InviteChannelMemberDialogProps {
  channelId: string;
  existingMembers: ChannelMember[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * Modal member picker — used from the channel empty state (where there's no
 * detail panel to drill into). Inside the channel detail panel the same picker
 * is rendered inline as a drill-in (see MembersTab), not as a stacked modal.
 */
export function InviteChannelMemberDialog({
  channelId,
  existingMembers,
  open,
  onOpenChange,
}: InviteChannelMemberDialogProps) {
  const { t } = useTranslation("chat");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-3 pb-2 sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("channel.inviteTitle")}</DialogTitle>
          <DialogDescription>{t("channel.inviteDescription")}</DialogDescription>
        </DialogHeader>

        <InviteMemberView channelId={channelId} existingMembers={existingMembers} />

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t("channel.done")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
