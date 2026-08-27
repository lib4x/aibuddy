import { useTranslation } from "react-i18next";

import type { McpServer } from "@aibuddy/common";

import { cn } from "@/lib/utils";
import { Checkbox } from "@/components/ui/checkbox";

/**
 * The rest of the capability surface — skills and MCP servers. Same
 * selection-only principle as tools: the platform owns each item's name and
 * description, the user owns whether this expert gets it.
 *
 * Kept in one file because both share a shape (a labelled group of selectable
 * rows) and neither carries logic of its own; splitting would add a file without
 * adding a seam.
 */

export function SkillSelect({
  skills,
  selected,
  onChange,
}: {
  skills: readonly { name: string; description: string | null }[];
  selected: string[];
  onChange: (next: string[]) => void;
}) {
  const { t } = useTranslation("chat");

  if (skills.length === 0) {
    return <p className="text-muted-foreground text-xs">{t("experts.editor.skills.empty")}</p>;
  }

  return (
    <fieldset className="min-w-0">
      <legend className="sr-only">{t("experts.editor.field.skills")}</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {skills.map((skill) => {
          const on = selected.includes(skill.name);
          const inputId = `skill-${skill.name}`;
          const descId = `${inputId}-desc`;
          return (
            <label
              key={skill.name}
              htmlFor={inputId}
              className={cn(
                "border-border flex min-w-0 cursor-pointer items-start gap-2 rounded-md border px-2.5 py-2 text-xs",
                on && "border-primary bg-primary/10",
              )}
            >
              <Checkbox
                id={inputId}
                checked={on}
                aria-describedby={descId}
                onCheckedChange={(checked) =>
                  onChange(
                    checked === true ? [...selected, skill.name] : selected.filter((name) => name !== skill.name),
                  )
                }
                className="mt-0.5"
              />
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="truncate font-medium">{skill.name}</span>
                <span id={descId} className="text-muted-foreground line-clamp-2 leading-snug">
                  {skill.description ?? t("experts.editor.skills.noDescription")}
                </span>
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

export function McpSelect({
  servers,
  selected,
  onChange,
}: {
  servers: readonly McpServer[];
  selected: string[];
  onChange: (next: string[]) => void;
}) {
  const { t } = useTranslation("chat");

  if (servers.length === 0) {
    return <p className="text-muted-foreground text-xs">{t("experts.editor.mcp.empty")}</p>;
  }

  return (
    <fieldset className="min-w-0">
      <legend className="sr-only">{t("experts.editor.field.mcp")}</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {servers.map((server) => {
          const on = selected.includes(server.id);
          const inputId = `mcp-${server.id}`;
          return (
            <label
              key={server.id}
              htmlFor={inputId}
              className={cn(
                "border-border flex min-w-0 cursor-pointer items-center gap-2 rounded-md border px-2.5 py-2 text-xs",
                on && "border-primary bg-primary/10",
              )}
            >
              <Checkbox
                id={inputId}
                checked={on}
                onCheckedChange={(checked) =>
                  onChange(
                    checked === true ? [...selected, server.id] : selected.filter((value) => value !== server.id),
                  )
                }
              />
              <span className="min-w-0 truncate font-medium">{server.name}</span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
