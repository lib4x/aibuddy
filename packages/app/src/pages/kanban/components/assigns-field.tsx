import { useState } from "react";
import { Icon } from "@iconify/react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

import { useKanbanMembers } from "../hooks/use-kanban";
import type { Member } from "../types";

function getInitials(name: string) {
  return name
    .split(" ")
    .map((n) => n[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);
}

interface AssignsFieldProps {
  value?: Member[];
  onChange: (value: Member[]) => void;
}

export function AssignsField({ value = [], onChange }: AssignsFieldProps) {
  const { t } = useTranslation("kanban");
  const { data: allMembers = [] } = useKanbanMembers();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);

  const filteredMembers =
    query === "" ? allMembers : allMembers.filter((m) => m.name.toLowerCase().includes(query.toLowerCase()));

  const toggleMember = (member: Member) => {
    const exists = value.find((v) => v.uid === member.uid);
    if (exists) {
      onChange(value.filter((v) => v.uid !== member.uid));
    } else {
      onChange([...value, member]);
    }
  };

  const removeMember = (uid: string) => {
    onChange(value.filter((v) => v.uid !== uid));
  };

  return (
    <div className="space-y-1.5">
      <Label>{t("task.members")}</Label>

      <div className="flex flex-wrap gap-1.5">
        {value.length > 0 ? (
          value.map((member) => (
            <Badge
              key={member.uid}
              variant="outline"
              className="cursor-pointer gap-1 py-0.5 pl-0.5"
              onClick={() => removeMember(member.uid)}
            >
              <Avatar size="sm" className="size-5">
                {member.avatar && <AvatarImage src={member.avatar} />}
                <AvatarFallback className="text-[8px]">{getInitials(member.name)}</AvatarFallback>
              </Avatar>
              <span>{member.name}</span>
              <Icon icon="mdi:close-circle-outline" className="size-3" />
            </Badge>
          ))
        ) : (
          <span className="text-muted-foreground text-sm italic">{t("task.unassigned")}</span>
        )}
      </div>

      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button variant="outline" size="sm" className="w-full justify-between">
            {t("task.selectMembers")}
            <Icon icon="mdi:chevron-down" className={cn("size-4 transition-transform", open && "rotate-180")} />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="p-2" align="start" style={{ width: "var(--radix-popover-trigger-width)" }}>
          <Input
            placeholder={t("task.searchMembers")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="mb-2"
          />
          <div className="max-h-48 overflow-y-auto overscroll-contain" onWheel={(e) => e.stopPropagation()}>
            {filteredMembers.length === 0 ? (
              <p className="text-muted-foreground py-2 text-center text-sm">{t("task.nothingFound")}</p>
            ) : (
              filteredMembers.map((member) => {
                const isSelected = value.some((v) => v.uid === member.uid);
                return (
                  <button
                    key={member.uid}
                    type="button"
                    className={cn(
                      "hover:bg-accent flex w-full items-center justify-between rounded-md px-3 py-2 text-sm transition-colors",
                      isSelected && "bg-accent",
                    )}
                    onClick={() => toggleMember(member)}
                  >
                    <span className="flex items-center gap-2">
                      <Avatar size="sm">
                        {member.avatar && <AvatarImage src={member.avatar} />}
                        <AvatarFallback className="text-[10px]">{getInitials(member.name)}</AvatarFallback>
                      </Avatar>
                      <span className={isSelected ? "font-medium" : ""}>{member.name}</span>
                    </span>
                    {isSelected && <Icon icon="mdi:check-all" className="size-4" />}
                  </button>
                );
              })
            )}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}
