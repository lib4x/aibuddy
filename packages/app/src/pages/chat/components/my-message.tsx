import type { ZapvolMessagePart } from "@zapvol/common";

import { cn } from "@/lib/utils";
import { MessagePart } from "@/components/message/message-part";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { useSession } from "@/hooks/use-auth";

import type { MessageProps } from "./message-list";

export function MyMessage(props: MessageProps) {
  const { message, i, isLastMessageOfGroup, isFirstMessageOfGroup } = props;
  const { data: user } = useSession();
  const isLast = isLastMessageOfGroup(message, i);
  const isFirst = isFirstMessageOfGroup(message, i);
  const parts = (message.parts ?? []) as ZapvolMessagePart[];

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
        <div className="flex flex-col gap-1.5 text-sm">
          {parts.map((part, idx) => (
            <MessagePart key={idx} part={part} role="user" />
          ))}
        </div>
      </div>
      <div className="size-10 max-sm:hidden">
        {isFirst && (
          <Avatar size="lg" className="rounded-md">
            <AvatarImage src={user?.avatar ?? undefined} alt={user?.name ?? "User"} />
            <AvatarFallback className="bg-primary/15 text-primary rounded-md font-medium">
              {user?.name?.charAt(0)?.toUpperCase() ?? "U"}
            </AvatarFallback>
          </Avatar>
        )}
      </div>
    </div>
  );
}
