import { Plus, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { McpAuthFieldDef } from "@aibuddy/common";
import { Button } from "@aibuddy/app/components/ui/button";
import { Input } from "@aibuddy/app/components/ui/input";

export function McpAuthFields({
  fields,
  onChange,
  disabled,
}: {
  fields: McpAuthFieldDef[];
  onChange: (fields: McpAuthFieldDef[]) => void;
  disabled: boolean;
}) {
  const { t } = useTranslation("admin");
  const change = (index: number, patch: Partial<McpAuthFieldDef>) =>
    onChange(fields.map((field, i) => (i === index ? { ...field, ...patch } : field)));
  return (
    <div className="space-y-4">
      <p className="text-muted-foreground text-sm">{t("mcpCatalog.mappingHint", { placeholder: "{{apiKey}}" })}</p>
      {fields.map((field, index) => (
        <fieldset disabled={disabled} key={index} className="space-y-3 rounded-md border p-4">
          <legend className="px-1 text-sm font-medium">{t("mcpCatalog.fieldNumber", { count: index + 1 })}</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-sm">
              <span>{t("mcpCatalog.fieldKey")}</span>
              <Input
                value={field.key}
                onChange={(event) => change(index, { key: event.target.value })}
                placeholder="apiKey"
              />
            </label>
            <label className="space-y-1 text-sm">
              <span>{t("mcpCatalog.fieldLabel")}</span>
              <Input value={field.label} onChange={(event) => change(index, { label: event.target.value })} />
            </label>
            <label className="space-y-1 text-sm">
              <span>{t("mcpCatalog.fieldPlaceholder")}</span>
              <Input
                value={field.placeholder ?? ""}
                onChange={(event) => change(index, { placeholder: event.target.value })}
              />
            </label>
            <label className="space-y-1 text-sm">
              <span>{t("mcpCatalog.helpUrl")}</span>
              <Input
                type="url"
                value={field.helpUrl ?? ""}
                onChange={(event) => change(index, { helpUrl: event.target.value })}
                placeholder="https://"
              />
            </label>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={field.required}
                onChange={(event) => change(index, { required: event.target.checked })}
              />
              {t("mcpCatalog.required")}
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={field.type === "password"}
                onChange={(event) => change(index, { type: event.target.checked ? "password" : "string" })}
              />
              {t("mcpCatalog.secret")}
            </label>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={t("mcpCatalog.removeField")}
              onClick={() => onChange(fields.filter((_, i) => i !== index))}
            >
              <Trash2 className="size-4" />
            </Button>
          </div>
        </fieldset>
      ))}
      <Button
        type="button"
        variant="outline"
        disabled={disabled || fields.length >= 20}
        onClick={() => onChange([...fields, { key: "", label: "", type: "password", required: true }])}
      >
        <Plus className="size-4" />
        {t("mcpCatalog.addField")}
      </Button>
    </div>
  );
}
