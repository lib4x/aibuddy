import { useTranslation } from "react-i18next";

import { Label } from "@aibuddy/app/components/ui/label";
import { Textarea } from "@aibuddy/app/components/ui/textarea";

import { composeInstructions, INSTRUCTION_SECTIONS, parseInstructions } from "../instruction-sections";

export function StudioMethod({
  value,
  raw,
  onChange,
}: {
  value: string;
  raw: boolean;
  onChange: (value: string) => void;
}) {
  const { t } = useTranslation("studio");
  const sections = parseInstructions(value);
  return (
    <div className="space-y-6">
      {raw || !sections ? (
        <div className="space-y-2">
          <Label htmlFor="studio-instructions">{t("workbench.instructionLabel")}</Label>
          <Textarea
            id="studio-instructions"
            value={value}
            maxLength={10000}
            className="min-h-96 font-mono text-sm leading-7"
            onChange={(e) => onChange(e.target.value)}
          />
          <div className="text-muted-foreground flex items-start justify-between gap-3 text-xs leading-5">
            <p>{t("design.customInstructions")}</p>
            <p className="shrink-0 tabular-nums">{value.length.toLocaleString()} / 10,000</p>
          </div>
        </div>
      ) : (
        INSTRUCTION_SECTIONS.map((key, index) => (
          <div key={key} className="space-y-2">
            <Label htmlFor={`method-${key}`}>
              <span className="text-muted-foreground mr-2 font-mono text-xs">{String(index + 1).padStart(2, "0")}</span>
              {t(`design.method.${key}.label`)}
            </Label>
            <Textarea
              id={`method-${key}`}
              rows={key === "process" ? 5 : 3}
              value={sections[key]}
              placeholder={t(`design.method.${key}.placeholder`)}
              onChange={(e) => {
                const next = composeInstructions({ ...sections, [key]: e.target.value });
                if (next.length <= 10000) onChange(next);
              }}
            />
          </div>
        ))
      )}
      {!raw && sections && (
        <p className="text-muted-foreground text-right text-xs tabular-nums">
          {value.length.toLocaleString()} / 10,000
        </p>
      )}
    </div>
  );
}
