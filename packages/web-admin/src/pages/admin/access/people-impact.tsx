import { ArrowDownLeft, ArrowUpRight, ShieldCheck } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Badge } from "@aibuddy/app/components/ui/badge";

import { useAccessText } from "./access-ui";
import type { MemberImpact } from "./people-model";

export function OrganizationImpact({ items }: { items: MemberImpact[] }) {
  const text = useAccessText(),
    { t } = useTranslation("rbac");
  const permissionName = (key: string) => t(`capability.${key.replaceAll(":", "_")}`, key);
  return (
    <div className="mt-4 space-y-3" aria-live="polite">
      <p className="text-muted-foreground text-xs">{text("people.previewNote")}</p>
      {items.map((item) => (
        <div key={item.user.id} className="bg-background/60 rounded-md p-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <strong className="text-xs font-medium">{item.user.name}</strong>
            <span className="text-muted-foreground text-[10px]">
              {text("people.manualRetained", { count: item.manual })}
            </span>
          </div>
          {!item.added.length && !item.removed.length ? (
            <p className="text-muted-foreground flex items-center gap-1.5 text-xs">
              <ShieldCheck className="size-3.5" />
              {text("people.accessUnchanged")}
            </p>
          ) : (
            <div className="space-y-2">
              {item.added.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <ArrowUpRight className="size-3.5 text-[var(--token-success)]" />
                  {item.added.map((key) => (
                    <Badge variant="secondary" key={key}>
                      {permissionName(key)}
                    </Badge>
                  ))}
                </div>
              )}
              {item.removed.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <ArrowDownLeft className="text-destructive size-3.5" />
                  {item.removed.map((key) => (
                    <Badge variant="secondary" className="bg-destructive/10 text-destructive" key={key}>
                      {permissionName(key)}
                    </Badge>
                  ))}
                </div>
              )}
            </div>
          )}
          {item.retained.length > 0 && (
            <p className="text-muted-foreground mt-2 text-[10px]">
              {text("people.retainedCapabilities", { count: item.retained.length })}
            </p>
          )}
        </div>
      ))}
    </div>
  );
}
