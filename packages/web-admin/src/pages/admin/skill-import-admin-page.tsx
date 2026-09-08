import { useRef, useState } from "react";
import { ArrowDownToLine, Check, CloudUpload, Loader2, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";

import { NavPanelHeader } from "@aibuddy/app/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@aibuddy/app/components/layout/page-breadcrumb";
import { Button } from "@aibuddy/app/components/ui/button";
import { humanizeSkillName } from "@aibuddy/app/lib/skill-category";
import { cn } from "@aibuddy/app/lib/utils";
import { useAdminUploadSystemSkill } from "@aibuddy/web-admin/hooks/use-admin";

/**
 * Admin skill import — a dedicated full-screen route (`/admin/skills/import`),
 * not a modal. The drop area fills the viewport; a footer bar carries the hint +
 * actions. `replaceName` (from `?replace=`) ⇒ new-version upload of an existing
 * skill (same-name overwrite). On success the route navigates to the new skill's
 * detail page.
 */
export function SkillImportAdminPage({ replaceName }: { replaceName: string | null }) {
  const { t } = useTranslation("admin");
  const navigate = useNavigate();
  const upload = useAdminUploadSystemSkill();
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);

  const acceptFile = (f?: File | null) => {
    // Ignore non-zip so a stray drop doesn't queue a doomed upload.
    if (!f || !/\.zip$/i.test(f.name)) return;
    setFile(f);
    upload.reset();
  };

  const clearFile = () => {
    setFile(null);
    upload.reset();
    if (inputRef.current) inputRef.current.value = "";
  };

  const onSubmit = () => {
    if (!file) return;
    upload.mutate(file, { onSuccess: (r) => navigate(`/admin/skills/${r.name}`) });
  };

  const errorMessage = upload.error instanceof Error ? upload.error.message : null;

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <PageBreadcrumb
            items={[
              { label: t("sidebar.title", "Admin"), href: "/admin/users" },
              { label: t("skills.title", "System skills"), onClick: () => navigate("/admin/skills") },
              {
                label: replaceName
                  ? t("skills.import.newVersionCrumb", "New version")
                  : t("skills.import.crumb", "Import"),
              },
            ]}
          />
        }
      />

      <div className="flex min-h-0 flex-1 flex-col gap-4 p-6">
        {replaceName && (
          <div className="bg-muted/40 flex items-center gap-2 rounded-lg border px-3 py-2 text-sm">
            <ArrowDownToLine className="text-muted-foreground size-4 shrink-0" />
            <span>
              {t("skills.import.replacing", "This import overwrites “{{name}}” (same-name replace).", {
                name: humanizeSkillName(replaceName),
              })}
            </span>
          </div>
        )}

        {/* Drop area — fills the viewport */}
        <div className="flex min-h-0 flex-1">
          {file ? (
            <div className="border-input bg-muted/20 flex min-h-0 flex-1 flex-col items-center justify-center gap-4 rounded-xl border border-dashed p-6">
              <span className="bg-background grid size-14 place-items-center rounded-xl border">
                <Check className="size-7 text-emerald-600 dark:text-emerald-500" />
              </span>
              <div className="text-center">
                <div className="text-base font-semibold">{file.name}</div>
                <div className="text-muted-foreground mt-0.5 text-sm">{(file.size / 1024).toFixed(1)} KB</div>
              </div>
              <Button variant="outline" size="sm" onClick={clearFile} disabled={upload.isPending}>
                <X className="size-3.5" />
                {t("skills.import.choose_other", "Choose a different file")}
              </Button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                acceptFile(e.dataTransfer.files?.[0]);
              }}
              className={cn(
                "flex min-h-0 flex-1 flex-col items-center justify-center gap-3 rounded-xl border border-dashed transition-colors",
                dragging
                  ? "border-primary/50 bg-accent/40"
                  : "border-input hover:border-foreground/30 hover:bg-accent/20",
              )}
            >
              <CloudUpload className={cn("size-12", dragging ? "text-primary" : "text-muted-foreground")} />
              <span className="text-lg font-semibold">
                {replaceName
                  ? t("skills.import.titleReplace", "Upload new version")
                  : t("skills.import.title", "Import a system skill")}
              </span>
              <span className="text-foreground/70 text-sm">
                {t("skills.import.choose", "Click to choose, or drag a .zip here")}
              </span>
              <span className="text-muted-foreground text-xs">
                {t("skills.import.hint", "Must contain SKILL.md at the archive root")}
              </span>
            </button>
          )}
        </div>

        <input
          ref={inputRef}
          type="file"
          accept=".zip,application/zip,application/x-zip-compressed"
          className="hidden"
          onChange={(e) => acceptFile(e.target.files?.[0])}
        />

        {errorMessage && (
          <p className="text-destructive bg-destructive/10 rounded-md px-3 py-2 text-xs">{errorMessage}</p>
        )}

        {/* Footer bar — hint + actions */}
        <div className="flex items-center justify-between gap-3 border-t pt-4">
          <p className="text-muted-foreground text-xs">
            {t(
              "skills.import.subtitle",
              "Upload a .zip with SKILL.md at its root. A skill with the same name is replaced.",
            )}
          </p>
          <div className="flex shrink-0 items-center gap-2">
            <Button variant="ghost" size="sm" onClick={() => navigate("/admin/skills")} disabled={upload.isPending}>
              {t("skills.import.cancel", "Cancel")}
            </Button>
            <Button size="sm" onClick={onSubmit} disabled={!file || upload.isPending}>
              {upload.isPending && <Loader2 className="size-3.5 animate-spin" />}
              {upload.isPending
                ? t("skills.import.importing", "Importing…")
                : replaceName
                  ? t("skills.import.submitReplace", "Upload new version")
                  : t("skills.import.submit", "Import skill")}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
