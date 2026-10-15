import { useIsMutating } from "@tanstack/react-query";
import { Clock3, ShieldCheck } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { Skill } from "@aibuddy/common";

import { skillCoverMeta } from "@/lib/skill-category";
import { skillDisplayName, skillSummary } from "@/lib/skill-presentation";
import { CapabilityIcon } from "@/components/capability-icon";
import { Switch } from "@/components/ui/switch";
import { useToggleSkill } from "@/hooks/queries/use-skill";

export function PersonalSkillCard({ skill, onOpen }: { skill: Skill; onOpen: () => void }) {
  const { t, i18n } = useTranslation("toolkit");
  const toggle = useToggleSkill(skill, "activation");
  const pending = useIsMutating({ mutationKey: ["skill", "toggle", skill.source, skill.name] }) > 0;
  const name = skillDisplayName(skill, i18n.language);
  const validDate = skill.updatedAt && Number.isFinite(Date.parse(skill.updatedAt));
  const SkillIcon = skillCoverMeta(skill.category?.[0]).icon;
  const SourceIcon = skill.source === "system" ? ShieldCheck : Clock3;

  return (
    <article className="card relative flex min-h-52 flex-col rounded-xl p-5 sm:p-6">
      <div className="flex items-start gap-3">
        <CapabilityIcon>
          <SkillIcon className="size-5" aria-hidden="true" />
        </CapabilityIcon>
        <h2 className="min-w-0 flex-1">
          <button
            type="button"
            onClick={onOpen}
            className="focus-visible:after:ring-ring cursor-pointer text-left text-base leading-6 font-semibold break-words after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:after:ring-2"
          >
            {name}
          </button>
        </h2>
        <Switch
          checked={toggle.isPending ? (toggle.variables?.enabled ?? skill.enabled) : skill.enabled}
          disabled={pending || !skill.accessible}
          aria-busy={pending}
          aria-label={t("skills.personal.toggle", { name })}
          title={!skill.accessible ? t("skills.upgrade") : undefined}
          className={`relative z-10 mt-1 transition-colors duration-150 motion-reduce:transition-none ${pending && skill.accessible ? "disabled:opacity-100" : ""}`}
          onCheckedChange={(enabled) => toggle.mutate({ name: skill.name, source: skill.source, enabled })}
        />
      </div>
      <p className="text-muted-foreground mt-3 line-clamp-3 text-sm leading-6">{skillSummary(skill, i18n.language)}</p>
      <div className="text-muted-foreground mt-auto flex items-center gap-2 pt-5 text-xs">
        <SourceIcon className="size-4 shrink-0" aria-hidden="true" />
        <span>
          {validDate
            ? t("skills.catalog.updated", { date: new Date(skill.updatedAt!).toLocaleDateString(i18n.language) })
            : t(`skills.personal.sources.${skill.source}`)}
        </span>
        {!skill.accessible && <span className="ml-auto">{t("skills.upgrade")}</span>}
      </div>
    </article>
  );
}
