import { useState } from "react";
import { ChevronRight, X } from "lucide-react";
import { useTranslation } from "react-i18next";

import { AGENT_CATEGORIES } from "@aibuddy/common";
import { Badge } from "@aibuddy/app/components/ui/badge";
import { Input } from "@aibuddy/app/components/ui/input";
import { Label } from "@aibuddy/app/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@aibuddy/app/components/ui/select";
import { Textarea } from "@aibuddy/app/components/ui/textarea";
import { useModelList } from "@aibuddy/app/hooks/queries/use-model";
import { AvatarUploader } from "@aibuddy/app/pages/experts/components/avatar-uploader";

import type { ExpertForm, StudioSection } from "../studio-form";
import { StudioMethod } from "./studio-method";
import { ToolsConfig } from "./tools-config";

function HighlightsField({ value, onChange }: { value: string[]; onChange: (value: string[]) => void }) {
  const { t } = useTranslation("studio");
  const [text, setText] = useState("");
  function commit() {
    const tag = text.trim();
    if (tag && !value.includes(tag) && value.length < 3) onChange([...value, tag]);
    setText("");
  }
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {value.map((tag) => (
          <Badge key={tag} variant="secondary" className="gap-1">
            {tag}
            <button
              type="button"
              aria-label={t("editor.settings.highlightsRemove", { tag })}
              onClick={() => onChange(value.filter((v) => v !== tag))}
            >
              <X className="size-3" />
            </button>
          </Badge>
        ))}
      </div>
      {value.length < 3 && (
        <Input
          aria-label={t("editor.settings.highlights")}
          value={text}
          maxLength={24}
          placeholder={t("editor.settings.highlightsPlaceholder")}
          onChange={(event) => setText(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (!event.nativeEvent.isComposing && event.key === "Enter") {
              event.preventDefault();
              commit();
            }
          }}
        />
      )}
    </div>
  );
}

export function StudioFields({
  form,
  step,
  isNew,
  methodRaw,
  change,
}: {
  form: ExpertForm;
  step: StudioSection;
  isNew: boolean;
  methodRaw: boolean;
  change: <K extends keyof ExpertForm>(key: K, value: ExpertForm[K]) => void;
}) {
  const { t } = useTranslation("studio");
  const models = useModelList();
  if (step === "profile")
    return (
      <>
        <div className="flex items-end gap-4">
          <AvatarUploader value={form.avatar} name={form.name} onChange={(value) => change("avatar", value)} />
          <div className="min-w-0 flex-1 space-y-2">
            <Label htmlFor="studio-name">{t("identity.displayName")}</Label>
            <Input
              id="studio-name"
              autoFocus={isNew}
              value={form.name}
              maxLength={100}
              placeholder={t("workbench.namePlaceholder")}
              onChange={(event) => change("name", event.target.value)}
            />
            <p className="text-muted-foreground text-xs leading-relaxed">{t("identity.nameHint")}</p>
          </div>
        </div>
        <div className="space-y-2">
          <Label htmlFor="studio-slug">{t("identity.identifier")}</Label>
          <Input
            id="studio-slug"
            value={form.slug}
            readOnly={!isNew}
            maxLength={50}
            spellCheck={false}
            autoCapitalize="none"
            autoCorrect="off"
            className="font-mono text-sm"
            aria-describedby="studio-slug-hint"
            aria-invalid={isNew && !/^[a-z0-9-]{2,50}$/.test(form.slug)}
            onChange={(event) => change("slug", event.target.value)}
          />
          <p id="studio-slug-hint" className="text-muted-foreground text-xs leading-relaxed">
            {t(isNew ? "identity.identifierHint" : "identity.identifierLocked")}
          </p>
          {isNew && !/^[a-z0-9-]{2,50}$/.test(form.slug) && (
            <p role="alert" className="text-destructive text-xs">
              {t("identity.identifierInvalid")}
            </p>
          )}
        </div>
        <div className="space-y-2">
          <Label htmlFor="studio-description">{t("design.mission")}</Label>
          <Textarea
            id="studio-description"
            rows={4}
            maxLength={500}
            value={form.description}
            placeholder={t("design.missionPlaceholder")}
            onChange={(event) => change("description", event.target.value)}
          />
          <p className="text-muted-foreground text-xs leading-relaxed">{t("workbench.descriptionHint")}</p>
        </div>
        <details className="group/details @container/details border-t pt-4">
          <summary className="text-muted-foreground inline-flex cursor-pointer list-none items-center gap-2 text-sm [&::-webkit-details-marker]:hidden">
            <ChevronRight
              aria-hidden="true"
              className="size-4 shrink-0 transition-transform group-open/details:rotate-90"
            />
            <span>{t("workbench.optional")}</span>
          </summary>
          <div className="mt-4 grid items-start gap-x-5 gap-y-4 @md/details:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="studio-persona">{t("identity.nickname")}</Label>
              <Input
                id="studio-persona"
                value={form.persona}
                maxLength={50}
                onChange={(event) => change("persona", event.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="studio-category">{t("editor.settings.category")}</Label>
              <Select value={form.category} onValueChange={(value) => change("category", value)}>
                <SelectTrigger id="studio-category" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {[...new Set([...AGENT_CATEGORIES, form.category])].map((category) => (
                    <SelectItem key={category} value={category}>
                      {t(`agentCategory.${category}`, { ns: "common", defaultValue: category })}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>{t("editor.settings.highlights")}</Label>
              <HighlightsField value={form.highlights} onChange={(value) => change("highlights", value)} />
            </div>
          </div>
        </details>
      </>
    );
  if (step === "instructions")
    return (
      <>
        <div className="w-full max-w-sm space-y-2">
          <Label htmlFor="studio-model">{t("editor.model.label")}</Label>
          <Select
            value={form.modelId ?? "__default"}
            onValueChange={(value) => change("modelId", value === "__default" ? null : value)}
          >
            <SelectTrigger id="studio-model" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__default">{t("editor.model.default")}</SelectItem>
              {form.modelId && !models.data?.some((model) => model.id === form.modelId) && (
                <SelectItem value={form.modelId}>
                  {models.data?.find((model) => model.slug === form.modelId)?.name ?? form.modelId}
                </SelectItem>
              )}
              {models.data?.map((model) => (
                <SelectItem key={model.id} value={model.id}>
                  {model.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-muted-foreground text-xs">
            {t(models.isError ? "workbench.modelsError" : "workbench.modelHint")}
          </p>
        </div>
        <StudioMethod raw={methodRaw} value={form.instructions} onChange={(value) => change("instructions", value)} />
      </>
    );
  if (step === "capabilities")
    return (
      <>
        <div className="space-y-3">
          <Label>{t("editor.tools.label")}</Label>
          <ToolsConfig tools={form.tools} onChange={(value) => change("tools", value)} />
        </div>
        <p className="text-muted-foreground text-xs leading-5">{t("design.knowledgeHint")}</p>
      </>
    );
  return null;
}
