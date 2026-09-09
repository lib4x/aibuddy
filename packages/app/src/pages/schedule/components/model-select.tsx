/**
 * Model picker for schedules — the schedule binds the model its fired task runs
 * on (the task is the execution carrier). Value is the `{ slug, provider }` pair
 * the task-create path consumes.
 *
 * Same picker UX as the composer's AgentInput (ai-elements ModelSelector: search
 * + provider groups + tier gating), and when unset it defaults to whatever model
 * the composer currently has selected — so a schedule inherits the operator's
 * working choice instead of forcing a fresh pick.
 *
 * Shared by the schedule edit form and the draft_schedule HITL card.
 */

import { useEffect, useMemo, useState } from "react";
import { ChevronDown } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import {
  ModelSelector,
  ModelSelectorContent,
  ModelSelectorEmpty,
  ModelSelectorGroup,
  ModelSelectorInput,
  ModelSelectorItem,
  ModelSelectorList,
  ModelSelectorLogo,
  ModelSelectorName,
  ModelSelectorTrigger,
} from "@/components/ai-elements/model-selector";
import {
  isModelAccessible,
  modelDisplayName,
  modelPickerValue,
  modelProviderOf,
  useSelectableModels,
} from "@/hooks/use-selectable-models";
import { useSelectedModelId } from "@/stores/task-ui-store";

export interface ScheduleModel {
  slug: string;
  provider: string;
}

export function ScheduleModelSelect({
  value,
  onChange,
  className,
}: {
  value: ScheduleModel | null;
  onChange: (v: ScheduleModel) => void;
  className?: string;
}) {
  const { t } = useTranslation("schedule");
  const [open, setOpen] = useState(false);

  const { models, availableModels, modelGroups, userTier, loaded: modelsLoaded } = useSelectableModels();
  const isAccessible = (m: (typeof models)[number]) => isModelAccessible(m, userTier);

  // Composer's current global selection — the default a new schedule inherits.
  const composerModelId = useSelectedModelId();

  const selected = useMemo(
    () => models.find((m) => value && m.slug === value.slug && modelProviderOf(m) === value.provider) ?? null,
    [models, value],
  );

  // Default from the composer's current selection when unset — falls back to the
  // first accessible model. Guarded on `value` so it fires once, never a loop.
  useEffect(() => {
    if (value || !modelsLoaded) return;
    const fromComposer = availableModels.find((m) => m.id === composerModelId && isAccessible(m));
    const pick = fromComposer ?? availableModels.find((m) => isAccessible(m));
    if (pick) onChange({ slug: pick.slug, provider: modelProviderOf(pick) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, modelsLoaded, availableModels, composerModelId]);

  return (
    <ModelSelector open={open} onOpenChange={setOpen}>
      <ModelSelectorTrigger asChild>
        <button
          type="button"
          className={cn(
            "border-input bg-background hover:bg-accent/40 flex h-9 w-full items-center gap-2 rounded-md border px-3 text-sm transition-colors",
            className,
          )}
        >
          {selected ? (
            <>
              <ModelSelectorLogo className="size-4 shrink-0" provider={selected.provider} />
              <span className="truncate">{modelDisplayName(selected.name)}</span>
            </>
          ) : (
            <span className="text-muted-foreground">{t("form.modelPlaceholder")}</span>
          )}
          <ChevronDown className="ml-auto size-4 shrink-0 opacity-60" />
        </button>
      </ModelSelectorTrigger>
      <ModelSelectorContent align="start" activeValue={selected ? modelPickerValue(selected) : undefined}>
        <ModelSelectorInput placeholder={t("form.modelSearch")} />
        <ModelSelectorList>
          <ModelSelectorEmpty>{t("form.modelEmpty")}</ModelSelectorEmpty>
          {modelGroups.map(({ provider, models: groupModels }) => (
            <ModelSelectorGroup
              key={provider}
              heading={
                <span className="flex items-center gap-1.5">
                  <ModelSelectorLogo provider={provider} className="size-3.5" />
                  <span className="capitalize">{provider}</span>
                </span>
              }
            >
              {groupModels.map((m) => {
                const accessible = isAccessible(m);
                const isSelected = selected?.id === m.id;
                return (
                  <ModelSelectorItem
                    key={m.id}
                    disabled={!accessible}
                    onSelect={() => {
                      if (!accessible) return;
                      onChange({ slug: m.slug, provider: modelProviderOf(m) });
                      setOpen(false);
                    }}
                    value={modelPickerValue(m)}
                    className={cn(!accessible && "opacity-50", isSelected && "bg-primary/5")}
                  >
                    <ModelSelectorName className={cn(isSelected && "text-primary font-medium")}>
                      {modelDisplayName(m.name)}
                    </ModelSelectorName>
                  </ModelSelectorItem>
                );
              })}
            </ModelSelectorGroup>
          ))}
        </ModelSelectorList>
      </ModelSelectorContent>
    </ModelSelector>
  );
}
