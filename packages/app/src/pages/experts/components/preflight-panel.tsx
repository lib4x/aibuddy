import { Check, TriangleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

import type { InstructionStructure } from "../instruction-structure";
import { computePreflight } from "../preflight";
import { CardHeading, InsetPanel } from "./editor-primitives";

/**
 * Pre-flight step — the last step, because it can only judge the three parts once
 * they exist.
 *
 * It REPORTS, it does not edit. Every finding names the step that owns it and
 * links back there, so the instruction document keeps exactly one place it can be
 * changed (step 02). Nothing here calls a model either: a fabricated transcript
 * would be worse than no transcript, so the findings are derived from the
 * configuration itself.
 */

export interface PreflightPanelProps {
  structure: InstructionStructure;
  toolCount: number;
  highRiskToolCount: number;
  onJumpToStep: (stepIndex: number) => void;
}

export function PreflightPanel({ structure, toolCount, highRiskToolCount, onJumpToStep }: PreflightPanelProps) {
  const { t } = useTranslation("chat");
  const report = computePreflight({ structure, toolCount, highRiskToolCount });

  return (
    <div className="flex flex-col gap-6">
      <div className="bg-card flex flex-col gap-4 rounded-xl border p-5 shadow-xs">
        <CardHeading
          title={t("experts.editor.preflight.title")}
          hint={
            report.riskCount === 0
              ? t("experts.editor.preflight.allReady")
              : t("experts.editor.preflight.openCount", { count: report.riskCount })
          }
        />

        <ol aria-label={t("experts.editor.preflight.title")} className="flex flex-col gap-3">
          {report.findings.map((finding) => {
            const ready = finding.status === "ready";
            const Icon = ready ? Check : TriangleAlert;
            return (
              <li key={finding.id} className="flex items-start gap-3">
                <Icon
                  aria-hidden="true"
                  className={cn("mt-0.5 size-4 shrink-0", ready ? "text-emerald-600" : "text-amber-600")}
                />
                <div className="flex min-w-0 flex-col items-start gap-1">
                  <p className="text-sm leading-relaxed text-pretty">
                    {t(`experts.editor.preflight.${finding.id}.${ready ? "ready" : "risk"}`)}
                  </p>
                  {!ready && (
                    <Button
                      type="button"
                      variant="link"
                      size="sm"
                      className="h-auto p-0 text-xs"
                      onClick={() => onJumpToStep(finding.stepIndex)}
                    >
                      {t("experts.editor.preflight.fixIn", {
                        step: t(
                          `experts.editor.step.${finding.stepIndex === 2 ? "capabilities" : "instructions"}.title`,
                        ),
                      })}
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      </div>

      <InsetPanel className="flex items-start gap-3">
        <span className="text-muted-foreground shrink-0 pt-0.5 text-[11px]">
          {t("experts.editor.preflight.noteLabel")}
        </span>
        <p className="text-muted-foreground text-xs leading-relaxed text-pretty">
          {t("experts.editor.preflight.note")}
        </p>
      </InsetPanel>
    </div>
  );
}
