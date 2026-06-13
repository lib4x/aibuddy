import { useTranslation } from "react-i18next";

import { PREFERENCES_NOTES_MAX, type Preferences } from "@zapvol/common";

import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";

// ---------------------------------------------------------------------------
// PreferencesControls — the shared form. The Preferences type, defaults, and the
// charter compiler now live in @zapvol/common (backend compiles the charter too).
// Used in: Settings → Preferences (global default) and the chat detail panel
// (per-conversation override).
// ---------------------------------------------------------------------------

export interface PreferencesControlsProps {
  value: Preferences;
  onChange: (next: Preferences) => void;
}

export function PreferencesControls({ value, onChange }: PreferencesControlsProps) {
  const { t } = useTranslation("settings");
  const set = <K extends keyof Preferences>(key: K, v: Preferences[K]) => onChange({ ...value, [key]: v });

  const structureOptions: Array<{ value: Preferences["structure"]; label: string }> = [
    { value: "conclusion", label: t("preferences.structureConclusion") },
    { value: "detailed", label: t("preferences.structureDetailed") },
    { value: "bullets", label: t("preferences.structureBullets") },
  ];

  return (
    <div className="flex flex-col gap-4">
      <div className="space-y-1.5">
        <Label className="text-xs">{t("preferences.language")}</Label>
        <Select value={value.language} onValueChange={(v) => set("language", v as Preferences["language"])}>
          <SelectTrigger className="h-8 w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent matchTriggerWidth>
            <SelectItem value="auto">{t("preferences.languageAuto")}</SelectItem>
            <SelectItem value="zh">{t("preferences.languageZh")}</SelectItem>
            <SelectItem value="en">{t("preferences.languageEn")}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-1.5">
        <Label className="text-xs">{t("preferences.tone")}</Label>
        <Select value={value.tone} onValueChange={(v) => set("tone", v as Preferences["tone"])}>
          <SelectTrigger className="h-8 w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent matchTriggerWidth>
            <SelectItem value="professional">{t("preferences.toneProfessional")}</SelectItem>
            <SelectItem value="friendly">{t("preferences.toneFriendly")}</SelectItem>
            <SelectItem value="concise">{t("preferences.toneConcise")}</SelectItem>
            <SelectItem value="direct">{t("preferences.toneDirect")}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* Answer structure — single-select radios (not tabs; the panel already
          has bubble tabs above, so a segmented control would read as nested). */}
      <div className="space-y-2">
        <Label className="text-xs">{t("preferences.structure")}</Label>
        <RadioGroup
          value={value.structure}
          onValueChange={(v) => set("structure", v as Preferences["structure"])}
          className="flex flex-wrap items-center gap-x-4 gap-y-2"
        >
          {structureOptions.map((opt) => {
            const id = `structure-${opt.value}`;
            return (
              <div key={opt.value} className="flex items-center gap-2">
                <RadioGroupItem value={opt.value} id={id} />
                <Label htmlFor={id} className="cursor-pointer text-xs font-normal">
                  {opt.label}
                </Label>
              </div>
            );
          })}
        </RadioGroup>
      </div>

      <div className="border-border/60 flex items-center justify-between rounded-lg border px-3 py-2.5">
        <div className="flex flex-col">
          <span className="text-foreground text-xs font-medium">{t("preferences.emoji")}</span>
          <span className="text-muted-foreground text-2xs">{t("preferences.emojiHint")}</span>
        </div>
        <Switch checked={value.emoji} onCheckedChange={(v) => set("emoji", v)} />
      </div>

      <div className="space-y-1.5">
        <div className="flex items-baseline gap-2">
          <Label className="text-xs">{t("preferences.notes")}</Label>
          <span className="text-muted-foreground text-2xs">{t("preferences.notesOptional")}</span>
        </div>
        <Textarea
          value={value.notes}
          onChange={(e) => set("notes", e.target.value.slice(0, PREFERENCES_NOTES_MAX))}
          placeholder={t("preferences.notesPlaceholder")}
          rows={3}
          className="resize-none text-xs"
        />
        <div className="flex justify-end">
          <span className="text-muted-foreground text-2xs tabular-nums">
            {value.notes.length} / {PREFERENCES_NOTES_MAX}
          </span>
        </div>
      </div>
    </div>
  );
}
