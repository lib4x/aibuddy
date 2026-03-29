import dayjs from "dayjs";

import { cn } from "@/lib/utils";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";

import { getInitials, User } from "../data";
import { MessageType } from "./message-list";

export function ContactMessage(props: MessageType & { profile: User }) {
  const { message, i, profile, isLastMessageOfGroup, isFirstMessageOfGroup } = props;
  const isLast = isLastMessageOfGroup(message, i);
  const isFirst = isFirstMessageOfGroup(message, i);
  const formattedTime = dayjs(message.createdAt).fromNow();

  return (
    <div
      data-contact-message
      className={cn("flex items-start justify-start gap-2.5 sm:gap-5", isLast ? "mb-4" : "mb-1.5")}
    >
      <div className="size-10 max-sm:hidden">
        {isFirst && (
          <Avatar size="lg">
            <AvatarImage src={profile.avatar} alt={profile.name} />
            <AvatarFallback>{getInitials(profile.name)}</AvatarFallback>
          </Avatar>
        )}
      </div>
      <div
        className={cn(
          "bg-muted/50 text-foreground max-w-lg rounded-2xl p-3",
          isLast && !isFirst && "ltr:rounded-tl-sm rtl:rounded-tr-sm",
          isFirst && !isLast && "ltr:rounded-bl-sm rtl:rounded-br-sm",
          !isFirst && !isLast && "ltr:rounded-l-sm rtl:rounded-r-sm",
        )}
      >
        <div>{message.content}</div>
        <p className="text-muted-foreground mt-1 -mb-1.5 text-end text-xs ltr:mr-auto rtl:ml-auto">{formattedTime}</p>
      </div>
    </div>
  );
}
