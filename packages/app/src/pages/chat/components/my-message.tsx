import dayjs from "dayjs";

import { cn } from "@/lib/utils";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";

import { getInitials, profile } from "../data";
import { MessageType } from "./message-list";

export function MyMessage(props: MessageType) {
  const { message, i, isLastMessageOfGroup, isFirstMessageOfGroup } = props;
  const isLast = isLastMessageOfGroup(message, i);
  const isFirst = isFirstMessageOfGroup(message, i);
  const formattedTime = dayjs(message.createdAt).fromNow();

  return (
    <div data-my-message className={cn("flex items-start justify-end gap-2.5", isLast ? "mb-4" : "mb-1.5")}>
      <div
        className={cn(
          "bg-primary/10 text-foreground flex max-w-lg flex-col items-end justify-end rounded-2xl p-3",
          isLast && !isFirst && "ltr:rounded-tr-sm rtl:rounded-tl-sm",
          isFirst && !isLast && "ltr:rounded-br-sm rtl:rounded-bl-sm",
          !isFirst && !isLast && "ltr:rounded-r-sm rtl:rounded-l-sm",
        )}
      >
        {message.content}
        <p className="text-muted-foreground mt-1 -mb-2 text-end text-xs ltr:ml-auto rtl:mr-auto">{formattedTime}</p>
      </div>
      <div className="size-10 max-sm:hidden">
        {isFirst && (
          <Avatar size="lg">
            <AvatarImage src={profile.avatar} alt={profile.name} />
            <AvatarFallback>{getInitials(profile.name)}</AvatarFallback>
          </Avatar>
        )}
      </div>
    </div>
  );
}
