import { useIsMutating } from "@tanstack/react-query";
import { Check, Loader2, Lock, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { Skill } from "@aibuddy/common";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { useToggleSkill } from "@/hooks/queries/use-skill";

/** Membership is the existing persisted enabled preference; no second pause state. */
export function SkillMembershipButton({ skill }: { skill: Skill }) {
  const { t } = useTranslation("toolkit");
  const toggle = useToggleSkill(skill);
  const pending = useIsMutating({ mutationKey: ["skill", "toggle", skill.source, skill.name] }) > 0;
  const Icon = !skill.accessible ? Lock : skill.enabled ? Check : Plus;
  const label = t(!skill.accessible ? "skills.upgrade" : skill.enabled ? "skills.catalog.added" : "skills.catalog.add");
  return (
    <Button
      size="sm"
      disabled={pending || !skill.accessible}
      aria-busy={pending}
      aria-label={!skill.accessible ? label : t(skill.enabled ? "skills.catalog.remove" : "skills.catalog.add")}
      title={skill.enabled ? t("skills.catalog.remove") : undefined}
      className={cn(
        "bg-foreground text-background hover:bg-foreground/90 transition-colors duration-150 motion-reduce:transition-none",
        skill.enabled && "bg-muted text-foreground hover:bg-muted/80",
        pending && "disabled:opacity-100",
      )}
      onClick={() => toggle.mutate({ name: skill.name, source: skill.source, enabled: !skill.enabled })}
    >
      <span className="relative size-3.5 shrink-0" aria-hidden="true">
        <Icon className={cn("absolute size-3.5", pending && "invisible")} />
        {pending && <Loader2 className="absolute size-3.5 animate-spin motion-reduce:animate-none" />}
      </span>
      <span className="grid">
        {/* Reserve both labels so confirmation never resizes the row. */}
        <span aria-hidden="true" className="invisible col-start-1 row-start-1">
          {t("skills.catalog.add")}
        </span>
        <span aria-hidden="true" className="invisible col-start-1 row-start-1">
          {t("skills.catalog.added")}
        </span>
        <span className="col-start-1 row-start-1">{label}</span>
      </span>
    </Button>
  );
}
