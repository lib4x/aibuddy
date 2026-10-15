import { useTranslation } from "react-i18next";

import type { StudioDocument, StudioSpec } from "@aibuddy/common";
import { Button } from "@aibuddy/app/components/ui/button";
import { Label } from "@aibuddy/app/components/ui/label";
import { SaveButton } from "@aibuddy/app/components/ui/save-button";
import { Textarea } from "@aibuddy/app/components/ui/textarea";

interface StudioPublicationProps {
  document?: StudioDocument;
  form: StudioSpec;
  changes: (keyof StudioSpec)[];
  passed: number;
  total: number;
  busy: boolean;
  action: string | null;
  note: string;
  setNote: (note: string) => void;
  onVerify: () => void;
  onRestore: (spec: StudioSpec) => void;
  onDisable: () => void;
}
export function StudioPublication({
  document,
  form,
  changes,
  passed,
  total,
  busy,
  action,
  note,
  setNote,
  onVerify,
  onRestore,
  onDisable,
}: StudioPublicationProps) {
  const { t } = useTranslation("studio");
  return (
    <div className="grid items-start gap-10 @5xl:grid-cols-[minmax(0,1.4fr)_minmax(280px,0.6fr)]">
      <div className="min-w-0 space-y-8">
        <section className="space-y-4">
          <h2 className="text-base font-semibold">{t("workspace.releaseChanges")}</h2>
          <p className="text-muted-foreground text-sm">
            {t(document?.isActive ? "workspace.online" : "workspace.offline")}
          </p>
          {!changes.length ? (
            <p className="bg-muted/40 rounded-md p-4 text-sm">{t("workspace.noChanges")}</p>
          ) : (
            <div className="divide-y rounded-lg border">
              {changes.map((key) => (
                <details key={key} className="px-5 py-4">
                  <summary className="cursor-pointer text-sm font-medium">{t(`workspace.fields.${key}`)}</summary>
                  <div className="mt-4 grid gap-4 text-xs @3xl:grid-cols-2">
                    <div>
                      <p className="text-muted-foreground mb-2">{t("workspace.before")}</p>
                      <pre className="bg-muted/40 max-h-60 overflow-auto rounded-md p-3 font-sans leading-6 break-words whitespace-pre-wrap">
                        {formatValue(document?.live[key], t("workspace.defaultValue"))}
                      </pre>
                    </div>
                    <div>
                      <p className="text-muted-foreground mb-2">{t("workspace.after")}</p>
                      <pre className="bg-primary/5 max-h-60 overflow-auto rounded-md p-3 font-sans leading-6 break-words whitespace-pre-wrap">
                        {formatValue(form[key], t("workspace.defaultValue"))}
                      </pre>
                    </div>
                  </div>
                </details>
              ))}
            </div>
          )}
        </section>
        <section className="space-y-3">
          <h2 className="text-base font-semibold">{t("workspace.verification")}</h2>
          <p className="text-sm">{t("workspace.caseProgress", { passed, total: total })}</p>
          <p className="text-muted-foreground text-sm leading-6">
            {t(passed === total && total > 0 ? "workspace.checked" : "workspace.unverified")}
          </p>
          <Button size="sm" variant="outline" onClick={onVerify}>
            {t("workspace.goVerify")}
          </Button>
        </section>
        <div className="space-y-2">
          <Label htmlFor="release-note">{t("workspace.releaseNote")}</Label>
          <Textarea
            id="release-note"
            maxLength={1000}
            rows={3}
            value={note}
            disabled={busy}
            onChange={(e) => setNote(e.target.value)}
            placeholder={t("workspace.notePlaceholder")}
          />
        </div>
      </div>
      <aside className="min-w-0 space-y-7">
        <section className="card space-y-3 rounded-xl p-5">
          <h2 className="text-sm font-semibold">{t("workspace.publishEffect")}</h2>
          <p className="text-muted-foreground text-sm leading-7">{t("workspace.publishEffectHint")}</p>
          {document?.isActive && (
            <SaveButton
              size="sm"
              variant="outline"
              className="bg-background text-foreground hover:bg-muted"
              label={t("workspace.disable")}
              pending={action === "disable"}
              disabled={busy}
              onClick={onDisable}
            />
          )}
        </section>
        <section className="space-y-4">
          <h2 className="text-sm font-semibold">{t("workspace.history")}</h2>
          {!document?.versions.length ? (
            <p className="text-muted-foreground text-xs leading-6">{t("workspace.noVersions")}</p>
          ) : (
            [...document.versions].reverse().map((version) => (
              <div key={version.id} className="space-y-2 border-b pb-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium">v{version.number}</span>
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => onRestore(version.spec)}>
                    {t("workspace.restore")}
                  </Button>
                </div>
                <p className="text-muted-foreground text-xs">{new Date(version.createdAt).toLocaleString()}</p>
                <p className="text-sm leading-6 break-words">{version.note || t("workspace.noNote")}</p>
              </div>
            ))
          )}
        </section>
      </aside>
    </div>
  );
}
function formatValue(value: unknown, fallback: string): string {
  return value === null || value === undefined || value === ""
    ? fallback
    : Array.isArray(value)
      ? value.join(", ") || fallback
      : String(value);
}
