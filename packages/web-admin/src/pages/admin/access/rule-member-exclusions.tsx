import { useState } from "react";
import { UserPlus, X } from "lucide-react";

import type { RbacDirectory, RbacOrg } from "@aibuddy/common";
import { MemberPickerDialog } from "@aibuddy/app/components/member-picker";
import { Badge } from "@aibuddy/app/components/ui/badge";
import { Button } from "@aibuddy/app/components/ui/button";

import { useAccessText } from "./access-ui";
import { getOrganizationPath } from "./people-model";

/** Rule-specific summary and business copy; candidate selection lives in the shared picker. */
export function RuleMemberExclusions({
  users,
  orgs,
  value,
  onChange,
  disabled,
}: {
  users: RbacDirectory["users"];
  orgs: RbacOrg[];
  value: string[];
  onChange: (ids: string[]) => void;
  disabled: boolean;
}) {
  const text = useAccessText();
  const [open, setOpen] = useState(false);
  const names = new Map(users.map((user) => [user.id, user]));
  const options = users.map((user) => ({
    id: user.id,
    name: user.name,
    email: user.email,
    detail: user.orgIds.map((id) => orgs.find((org) => org.id === id)?.name ?? id).join(" · "),
    detailTitle: user.orgIds.map((id) => getOrganizationPath(orgs, id)).join(" · "),
  }));
  return (
    <section className="space-y-2" data-testid="rule-exclusions">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-xs font-medium">
          {text("assignment.exclude")}
          {value.length > 0 && <span className="text-muted-foreground ml-2 tabular-nums">{value.length}</span>}
        </h3>
        <MemberPickerDialog
          open={open}
          onOpenChange={setOpen}
          options={options}
          value={value}
          onConfirm={onChange}
          disabled={disabled}
          title={text("exclusionPicker.title")}
          description={text("exclusionPicker.help")}
          trigger={
            <Button type="button" variant="outline" size="sm" className="h-7 text-xs" disabled={disabled}>
              <UserPlus className="size-3.5" />
              {text("exclusionPicker.choose")}
            </Button>
          }
        />
      </div>
      {value.length ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {value.slice(0, 3).map((id) => (
            <Badge key={id} variant="secondary" className="gap-1 py-1 text-[11px]">
              <span className="max-w-28 truncate" title={names.get(id)?.name ?? id}>
                {names.get(id)?.name ?? id}
              </span>
              <button
                type="button"
                disabled={disabled}
                aria-label={text("exclusionPicker.remove", { name: names.get(id)?.name ?? id })}
                className="hover:bg-muted flex size-4 items-center justify-center rounded-sm disabled:pointer-events-none"
                onClick={() => onChange(value.filter((key) => key !== id))}
              >
                <X className="size-3" />
              </button>
            </Badge>
          ))}
          {value.length > 3 && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-6 px-1.5 text-[11px]"
              disabled={disabled}
              onClick={() => setOpen(true)}
            >
              +{value.length - 3}
            </Button>
          )}
        </div>
      ) : (
        <p className="text-muted-foreground text-[11px]">{text("exclusionPicker.none")}</p>
      )}
    </section>
  );
}
