import { useState } from "react";
import { ArrowLeft, Copy, Languages, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import type { RbacRoleTranslations } from "@aibuddy/common";
import { Button } from "@aibuddy/app/components/ui/button";
import { Input } from "@aibuddy/app/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@aibuddy/app/components/ui/tabs";
import { Textarea } from "@aibuddy/app/components/ui/textarea";

import { Field, useAccessText } from "./access-ui";

export interface RoleMetadata {
  id: string;
  name: string;
  purpose: string;
  description: string;
  translations: RbacRoleTranslations;
}
export function RoleMetadataFields({
  value,
  onChange,
}: {
  value: RoleMetadata;
  onChange: (patch: Partial<RoleMetadata>) => void;
}) {
  const text = useAccessText(),
    { i18n } = useTranslation("rbac");
  const [manage, setManage] = useState(false),
    [locale, setLocale] = useState<"en" | "zh">(
      (i18n.resolvedLanguage ?? i18n.language).startsWith("zh") ? "en" : "zh",
    );
  const translated = value.translations[locale] ?? {};
  const updateTranslation = (patch: Partial<typeof translated>) =>
    onChange({ translations: { ...value.translations, [locale]: { ...translated, ...patch } } });
  return (
    <div className="space-y-5">
      <div className="bg-muted/40 flex min-w-0 items-center gap-2 rounded-md px-3 py-2">
        <div className="min-w-0 flex-1">
          <p className="text-muted-foreground text-[10px]">{text("roleLanguages.identifier")}</p>
          <code className="block truncate text-[11px]" title={value.id}>
            {value.id}
          </code>
        </div>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={text("roleLanguages.copyIdentifier")}
          onClick={() => {
            void navigator.clipboard
              .writeText(value.id)
              .then(() => toast.success(text("roleLanguages.copied")))
              .catch(() => toast.error(text("roleLanguages.copyFailed")));
          }}
        >
          <Copy className="size-3.5" />
        </Button>
      </div>
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-xs font-medium">
          {text(manage ? "roleLanguages.translatedContent" : "roleLanguages.defaultContent")}
        </h3>
        <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setManage(!manage)}>
          {manage ? <ArrowLeft className="size-3.5" /> : <Languages className="size-3.5" />}
          {text(manage ? "roleLanguages.backDefault" : "roleLanguages.manage")}
        </Button>
      </div>
      {manage ? (
        <>
          <Tabs value={locale} onValueChange={(next) => setLocale(next as "en" | "zh")}>
            <TabsList>
              <TabsTrigger value="en">{text("roleLanguages.en")}</TabsTrigger>
              <TabsTrigger value="zh">{text("roleLanguages.zh")}</TabsTrigger>
            </TabsList>
            <TabsContent value={locale} className="space-y-5">
              <p className="text-muted-foreground text-xs leading-relaxed">
                {text("roleLanguages.fallbackHelp", { name: value.name || value.id })}
              </p>
              <Field label={text("roleLanguages.localizedName")}>
                <Input
                  maxLength={120}
                  placeholder={value.name}
                  value={translated.name ?? ""}
                  onChange={(event) => updateTranslation({ name: event.target.value })}
                />
              </Field>
              <Field label={text("roleLanguages.localizedPurpose")}>
                <Input
                  maxLength={240}
                  placeholder={value.purpose}
                  value={translated.purpose ?? ""}
                  onChange={(event) => updateTranslation({ purpose: event.target.value })}
                />
              </Field>
              <Field label={text("roleLanguages.localizedDescription")}>
                <Textarea
                  maxLength={1000}
                  placeholder={value.description}
                  value={translated.description ?? ""}
                  onChange={(event) => updateTranslation({ description: event.target.value })}
                />
              </Field>
              <Button
                variant="ghost"
                size="sm"
                className="text-destructive text-xs"
                disabled={!value.translations[locale]}
                onClick={() => {
                  const translations = { ...value.translations };
                  delete translations[locale];
                  onChange({ translations });
                }}
              >
                <Trash2 className="size-3.5" />
                {text("roleLanguages.removeLanguage")}
              </Button>
            </TabsContent>
          </Tabs>
        </>
      ) : (
        <>
          <Field label={text("roleStudio.roleName")}>
            <Input maxLength={120} value={value.name} onChange={(event) => onChange({ name: event.target.value })} />
          </Field>
          <Field label={text("roleStudio.purpose")}>
            <Input
              maxLength={240}
              value={value.purpose}
              onChange={(event) => onChange({ purpose: event.target.value })}
            />
          </Field>
          <Field label={text("roleStudio.boundary")}>
            <Textarea
              maxLength={1000}
              value={value.description}
              onChange={(event) => onChange({ description: event.target.value })}
            />
          </Field>
          <p className="text-muted-foreground bg-muted/40 rounded-md p-3 text-xs leading-relaxed">
            {text("roleStudio.descriptionHelp")}
          </p>
        </>
      )}
    </div>
  );
}
