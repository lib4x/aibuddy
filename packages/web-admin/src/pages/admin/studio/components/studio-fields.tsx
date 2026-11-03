import { useState } from "react";
import { X } from "lucide-react";
import { useTranslation } from "react-i18next";

import { AGENT_CATEGORIES } from "@aibuddy/common";
import { Badge } from "@aibuddy/app/components/ui/badge";
import { Input } from "@aibuddy/app/components/ui/input";
import { Label } from "@aibuddy/app/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@aibuddy/app/components/ui/select";
import { useModelList } from "@aibuddy/app/hooks/queries/use-model";
import { AvatarUploader } from "@aibuddy/app/pages/experts/components/avatar-uploader";

import type { ExpertForm } from "../studio-form";

function HighlightsField({ value, onChange }: { value: string[]; onChange: (value: string[]) => void }) {
  const { t } = useTranslation("studio");
  const [text, setText] = useState("");
  function commit() {
    const tag = text.trim();
    if (tag && !value.includes(tag) && value.length < 3) onChange([...value, tag]);
    setText("");
  }
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap gap-1.5">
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
  section,
  isNew,
  change,
}: {
  form: ExpertForm;
  section: "identity" | "model";
  isNew: boolean;
  change: <K extends keyof ExpertForm>(key: K, value: ExpertForm[K]) => void;
}) {
  const { t } = useTranslation("studio");
  const models = useModelList();
  if (section === "identity")
    return (
      <>
        <div className="flex items-center gap-3">
          <AvatarUploader value={form.avatar} name={form.name} onChange={(value) => change("avatar", value)} />
          <div className="min-w-0 flex-1 space-y-1.5">
            <Label htmlFor="studio-name">{t("identity.displayName")}</Label>
            <Input
              id="studio-name"
              autoFocus={isNew}
              value={form.name}
              maxLength={100}
              placeholder={t("workbench.namePlaceholder")}
              onChange={(event) => change("name", event.target.value)}
            />
            <p className="text-muted-foreground text-xs leading-5">{t("identity.nameHint")}</p>
          </div>
        </div>
        <div className="space-y-1.5">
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
          <p id="studio-slug-hint" className="text-muted-foreground text-xs leading-5">
            {t(isNew ? "identity.identifierHint" : "identity.identifierLocked")}
          </p>
          {isNew && !/^[a-z0-9-]{2,50}$/.test(form.slug) && (
            <p role="alert" className="text-destructive text-xs">
              {t("identity.identifierInvalid")}
            </p>
          )}
        </div>
        <section className="@container/details space-y-3 border-t pt-3" aria-labelledby="studio-optional-title">
          <h3 id="studio-optional-title" className="text-muted-foreground text-xs font-medium">
            {t("workbench.optional")}
          </h3>
          <div className="grid items-start gap-3 @md/details:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="studio-persona">{t("identity.nickname")}</Label>
              <Input
                id="studio-persona"
                value={form.persona}
                maxLength={50}
                onChange={(event) => change("persona", event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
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
            <div className="space-y-1.5 @md/details:col-span-2">
              <Label>{t("editor.settings.highlights")}</Label>
              <HighlightsField value={form.highlights} onChange={(value) => change("highlights", value)} />
            </div>
          </div>
        </section>
      </>
    );
  if (section === "model")
    return (
      <>
        <div className="w-full max-w-sm space-y-1.5">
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
      </>
    );
  return null;
}
