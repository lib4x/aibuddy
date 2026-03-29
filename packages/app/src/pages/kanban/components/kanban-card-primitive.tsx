import { Icon } from "@iconify/react";
import dayjs from "dayjs";

import { cn } from "@/lib/utils";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";

import { colorClasses, type Task } from "../types";

function getInitials(name: string) {
  return name
    .split(" ")
    .map((n) => n[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);
}

export function CardPrimitive({ data }: { data: Task }) {
  const { title, color, cover, dueDate, labels, members, attachmentsCount, commentsCount } = data;

  return (
    <div className={cn("flex flex-col rounded-lg", color !== "muted" && colorClasses[color].softBg)}>
      {cover && (
        <div className="relative h-44 w-full p-1">
          <img
            src={cover}
            alt={title}
            className="pointer-events-none h-full w-full rounded-md object-cover object-center"
          />
        </div>
      )}
      <div className="px-2.5 pt-1.5 pb-2">
        <h3
          className={cn(
            "line-clamp-2 font-medium tracking-wide",
            color === "muted" ? "text-foreground" : colorClasses[color].text,
          )}
        >
          {title}
        </h3>

        {(dueDate || (labels && labels.length > 0)) && (
          <div className="flex flex-wrap gap-1 pt-2">
            {dueDate && (
              <Badge variant={color === "muted" ? "secondary" : "outline"} className="gap-1">
                <Icon icon="mdi:calendar-outline" className="size-3" />
                <span>{dayjs(dueDate).format("MMM D")}</span>
              </Badge>
            )}
            {labels?.map((label) => (
              <Badge
                key={label.id}
                variant={label.color === "muted" ? "secondary" : "outline"}
                className={cn(label.color !== "muted" && colorClasses[label.color].text)}
              >
                {label.text}
              </Badge>
            ))}
          </div>
        )}

        {(members && members.length > 0) ||
        (attachmentsCount && attachmentsCount > 0) ||
        (commentsCount && commentsCount > 0) ? (
          <div className="flex items-end justify-between gap-1 pt-4">
            <div className="min-w-0">
              {members && members.length === 1 ? (
                <div className="flex min-w-0 items-center gap-2">
                  <Avatar size="sm">
                    {members[0].avatar && <AvatarImage src={members[0].avatar} />}
                    <AvatarFallback>{getInitials(members[0].name)}</AvatarFallback>
                  </Avatar>
                  <p className="truncate text-sm">{members[0].name}</p>
                </div>
              ) : members && members.length > 1 ? (
                <div className="flex -space-x-1">
                  {members.map((member) => (
                    <Avatar
                      key={member.uid}
                      size="sm"
                      title={member.name}
                      className="ring-background origin-bottom ring-1 transition-transform hover:z-10 hover:scale-125"
                    >
                      {member.avatar && <AvatarImage src={member.avatar} />}
                      <AvatarFallback className="text-[10px]">{getInitials(member.name)}</AvatarFallback>
                    </Avatar>
                  ))}
                </div>
              ) : null}
            </div>
            <div className="text-muted-foreground flex items-center gap-2 text-xs">
              {attachmentsCount && attachmentsCount > 0 ? (
                <div className="flex items-center gap-0.5">
                  <Icon icon="mdi:paperclip" className="size-3.5" />
                  <span>{attachmentsCount}</span>
                </div>
              ) : null}
              {commentsCount && commentsCount > 0 ? (
                <div className="flex items-center gap-0.5">
                  <Icon icon="mdi:message-outline" className="size-3.5" />
                  <span>{commentsCount}</span>
                </div>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
