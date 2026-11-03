import { ShieldAlert } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ToolComponentProps } from "@aibuddy/common";
import type { ReportSecurityViolationOutput } from "@aibuddy/common/tools/report-security-violation.tool";

export function ReportSecurityViolationComponent({ part }: ToolComponentProps<ReportSecurityViolationOutput>) {
  const { t } = useTranslation("tools");
  if (part.state !== "output-available" || part.output?.noticeCode !== "SECURITY_WARNING") return null;
  return (
    <div role="alert" className="surface-elevated-soft my-2 flex w-full items-start gap-3 rounded-xl p-4">
      <ShieldAlert aria-hidden="true" className="text-warning mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 space-y-1.5 text-sm leading-relaxed">
        <p className="text-foreground font-medium">{t("securityWarning.title")}</p>
        <p className="text-foreground/80">{t("securityWarning.message")}</p>
        <p className="text-muted-foreground">{t("securityWarning.guidance")}</p>
      </div>
    </div>
  );
}
