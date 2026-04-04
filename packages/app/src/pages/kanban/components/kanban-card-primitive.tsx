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
  const { title, description, color, cover, dueDate, labels, members, attachmentsCount, commentsCount } = data;
  const hasColor = color !== "muted";
  const hasLabels = labels && labels.length > 0;
  const hasMembers = members && members.length > 0;
  const hasMeta = hasMembers || (attachmentsCount && attachmentsCount > 0) || (commentsCount && commentsCount > 0);

  return (
    <div className="flex flex-col overflow-hidden rounded-lg">
      {cover && (
        <div className="relative h-44 w-full p-1">
          <img
            src={cover}
            alt={title}
            className="pointer-events-none h-full w-full rounded-md object-cover object-center"
          />
        </div>
      )}
      <div className="flex flex-col gap-2 px-3 py-2.5">
        {/* Title + description */}
        <div>
          <h3
            className={cn(
              "line-clamp-2 text-sm leading-snug font-medium",
              hasColor ? colorClasses[color].text : "text-foreground",
            )}
          >
            {title}
          </h3>
          {description && !cover && <p className="text-muted-foreground mt-0.5 line-clamp-1 text-xs">{description}</p>}
        </div>

        {/* Labels + due date */}
        {(dueDate || hasLabels) && (
          <div className="flex flex-wrap gap-1">
            {dueDate && (
              <Badge variant="secondary" className="gap-1">
                <Icon icon="mdi:calendar-outline" className="size-3" />
                <span>{dayjs(dueDate).format("MMM D")}</span>
              </Badge>
            )}
            {labels?.map((label) => (
              <Badge
                key={label.id}
                variant="secondary"
                className={cn(label.color !== "muted" && colorClasses[label.color].text)}
              >
                {label.text}
              </Badge>
            ))}
          </div>
        )}

        {/* Members + stats */}
        {hasMeta && (
          <div className="flex items-center justify-between gap-1">
            <div className="min-w-0">
              {hasMembers && members.length === 1 ? (
                <div className="flex min-w-0 items-center gap-1.5">
                  <Avatar size="sm">
                    {members[0].avatar && <AvatarImage src={members[0].avatar} />}
                    <AvatarFallback>{getInitials(members[0].name)}</AvatarFallback>
                  </Avatar>
                  <p className="text-muted-foreground truncate text-xs">{members[0].name}</p>
                </div>
              ) : hasMembers && members.length > 1 ? (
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
        )}
      </div>
    </div>
  );
}
