import dayjs from "dayjs";
import { Check, Minus } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { FieldDef, FieldValue } from "@zapvol/common";

import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";

import { badgeChipClasses } from "../colors";
import { fieldLabel, optionLabel } from "../i18n-helpers";

/**
 * Render a single field's value on a card. Returns null when the value is
 * empty/null so callers can filter out empty rows.
 */
export function FieldDisplay({ def, value }: { def: FieldDef; value: FieldValue }) {
  const { t } = useTranslation("kanban");
  if (value === null || value === undefined || value === "") return null;

  switch (def.type) {
    case "text":
      return <span className="text-muted-foreground truncate text-xs">{String(value)}</span>;

    case "single_select": {
      const opt = def.options.find((o) => o.value === value);
      if (!opt) return null;
      return (
        <Badge variant="secondary" className="text-xs">
          {optionLabel(def.key, opt, t)}
        </Badge>
      );
    }

    case "badge": {
      const opt = def.options.find((o) => o.value === value);
      if (!opt) return null;
      return (
        <Badge className={cn("text-xs", badgeChipClasses[opt.color])}>
          <span className="text-muted-foreground mr-1 text-[10px]">{fieldLabel(def, t)}</span>
          {optionLabel(def.key, opt, t)}
        </Badge>
      );
    }

    case "date":
      return (
        <span className="text-muted-foreground text-xs">
          {fieldLabel(def, t)}: {dayjs(String(value)).format("MMM D")}
        </span>
      );

    case "checkbox":
      return value ? (
        <Badge variant="secondary" className="gap-1 text-xs">
          <Check className="size-3" />
          {fieldLabel(def, t)}
        </Badge>
      ) : null;

    default:
      return null;
  }
}

export function FieldDisplayEmpty() {
  const { t } = useTranslation("kanban");
  return (
    <span className="text-muted-foreground inline-flex items-center gap-1 text-xs italic">
      <Minus className="size-3" />
      {t("card.noDetails")}
    </span>
  );
}
