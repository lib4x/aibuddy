import { Check, Plus, RotateCcw, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { StudioCase, StudioRun } from "@aibuddy/common";
import { Button } from "@aibuddy/app/components/ui/button";
import { Input } from "@aibuddy/app/components/ui/input";
import { Label } from "@aibuddy/app/components/ui/label";
import { SaveButton } from "@aibuddy/app/components/ui/save-button";
import { Textarea } from "@aibuddy/app/components/ui/textarea";
import { cn } from "@aibuddy/app/lib/utils";

import { StudioTrial } from "./studio-trial";

interface StudioVerificationProps {
  cases: StudioCase[];
  selected: string | null;
  run?: StudioRun;
  stale: boolean;
  passed: number;
  busy: boolean;
  action: string | null;
  setSelected: (id: string | null) => void;
  setCases: (cases: StudioCase[]) => void;
  addCase: () => void;
  changeCase: (patch: Partial<StudioCase>) => void;
  perform: (verdict: "pass" | "adjust") => Promise<void>;
}
export function StudioVerification({
  cases,
  selected,
  run,
  stale,
  passed,
  busy,
  action,
  setSelected,
  setCases,
  addCase,
  changeCase,
  perform,
}: StudioVerificationProps) {
  const { t } = useTranslation("studio");
  const test = cases.find((c) => c.id === selected);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-muted-foreground text-sm">{t("workspace.caseProgress", { passed, total: cases.length })}</p>
        <Button size="sm" variant="outline" disabled={busy || cases.length >= 50} onClick={addCase}>
          <Plus className="size-4" />
          {t("workspace.addCase")}
        </Button>
      </div>
      {!test ? (
        <div className="rounded-xl border border-dashed py-20 text-center">
          <h2 className="font-medium">{t("workspace.emptyCases")}</h2>
          <p className="text-muted-foreground mt-2 text-sm">{t("workspace.emptyCasesHint")}</p>
          <Button className="mt-5" onClick={addCase}>
            <Plus className="size-4" />
            {t("workspace.addCase")}
          </Button>
        </div>
      ) : (
        <div className="grid gap-7 @5xl:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
          <div className="min-w-0 space-y-6">
            <div className="flex flex-wrap gap-2">
              {cases.map((c) => (
                <Button
                  key={c.id}
                  size="sm"
                  variant={selected === c.id ? "secondary" : "ghost"}
                  className="max-w-full truncate"
                  onClick={() => setSelected(c.id)}
                >
                  {c.title}
                </Button>
              ))}
            </div>
            <fieldset disabled={busy} className="space-y-5">
              <div className="space-y-2">
                <Label htmlFor="case-title">{t("workspace.caseTitle")}</Label>
                <Input
                  id="case-title"
                  maxLength={100}
                  value={test.title}
                  onChange={(e) => changeCase({ title: e.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="case-input">{t("workspace.caseInput")}</Label>
                <Textarea
                  id="case-input"
                  rows={6}
                  maxLength={10000}
                  value={test.input}
                  placeholder={t("workspace.inputPlaceholder")}
                  onChange={(e) => changeCase({ input: e.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="case-expected">{t("workspace.caseExpected")}</Label>
                <Textarea
                  id="case-expected"
                  rows={5}
                  maxLength={5000}
                  value={test.expected}
                  placeholder={t("workspace.expectedPlaceholder")}
                  onChange={(e) => changeCase({ expected: e.target.value })}
                />
              </div>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setCases(cases.filter((c) => c.id !== selected));
                  setSelected(cases.find((c) => c.id !== selected)?.id ?? null);
                }}
              >
                <Trash2 className="size-4" />
                {t("workspace.removeCase")}
              </Button>
            </fieldset>
          </div>
          <div className="card flex min-w-0 flex-col overflow-hidden rounded-xl">
            <div className="flex items-center justify-between gap-3 border-b p-4">
              <h2 className="text-sm font-semibold">{t("workspace.actual")}</h2>
              <span className="text-muted-foreground text-xs">
                {t(
                  stale
                    ? "workspace.stale"
                    : run?.verdict
                      ? `workspace.${run.verdict}`
                      : run
                        ? "workspace.awaitingReview"
                        : "workspace.notRun",
                )}
              </span>
            </div>
            <div className="flex h-[460px] min-h-0 flex-col">
              {run ? (
                <StudioTrial
                  key={run.conversationId}
                  conversationId={run.conversationId}
                  input={stale ? undefined : test.input}
                />
              ) : (
                <div className="text-muted-foreground flex flex-1 items-center justify-center p-8 text-center text-sm leading-7">
                  {t("workspace.runHint")}
                </div>
              )}
            </div>
            <div className="space-y-3 border-t p-4">
              <p className="text-muted-foreground text-xs leading-6">{t("workspace.verdictHint")}</p>
              <div className="flex gap-2">
                {(["pass", "adjust"] as const).map((verdict) => (
                  <SaveButton
                    key={verdict}
                    size="sm"
                    variant="outline"
                    className={cn(
                      "bg-background text-foreground hover:bg-muted",
                      run?.verdict === verdict && !stale && "bg-muted",
                    )}
                    icon={verdict === "pass" ? Check : RotateCcw}
                    label={t(`workspace.${verdict}`)}
                    pending={action === verdict}
                    disabled={busy || !run || stale}
                    onClick={() => void perform(verdict)}
                  />
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
