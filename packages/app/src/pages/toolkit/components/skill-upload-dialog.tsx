import { useRef, useState } from "react";
import { CloudUpload } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useUploadSkill } from "@/hooks/queries/use-skill";

import { useSkillStore } from "../store/skill-store";

interface SkillUploadDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * Upload a skill bundled as a `.zip` archive.
 *
 * The zip must contain `SKILL.md` at the root (or inside a single top-level
 * directory which we strip). All path / size / frontmatter validation lives
 * on the server — this dialog wires the file into `useUploadSkill` and
 * surfaces the structured error message on failure. After a successful
 * upload the new skill becomes the selection so the user sees its content
 * immediately.
 */
export function SkillUploadDialog({ open, onOpenChange }: SkillUploadDialogProps) {
  const { t } = useTranslation("toolkit");
  const upload = useUploadSkill();
  const selectSkill = useSkillStore((s) => s.selectSkill);

  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);

  const reset = () => {
    setFile(null);
    upload.reset();
    if (inputRef.current) inputRef.current.value = "";
  };

  const onSelectClick = () => {
    inputRef.current?.click();
  };

  const onFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0] ?? null;
    setFile(f);
    upload.reset();
  };

  const onSubmit = () => {
    if (!file) return;
    upload.mutate(file, {
      onSuccess: (result) => {
        reset();
        onOpenChange(false);
        // Reveal the new skill in the detail panel so the upload feels
        // tangible — a list-refresh-only experience hides the artifact.
        selectSkill(result.name, "user");
      },
    });
  };

  const errorMessage = upload.error instanceof Error ? upload.error.message : null;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) reset();
        onOpenChange(next);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("skills.upload.title")}</DialogTitle>
          <DialogDescription>{t("skills.upload.description")}</DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <button
            type="button"
            onClick={onSelectClick}
            className="border-input hover:border-foreground/30 hover:bg-accent/30 flex w-full flex-col items-center justify-center gap-2 rounded-md border border-dashed px-4 py-8 text-sm transition-colors"
          >
            <CloudUpload className="text-muted-foreground size-6" />
            <span className="text-foreground/80">{file ? file.name : t("skills.upload.choose")}</span>
            {file && <span className="text-muted-foreground text-xs">{(file.size / 1024).toFixed(1)} KB</span>}
          </button>
          <input
            ref={inputRef}
            type="file"
            accept=".zip,application/zip,application/x-zip-compressed"
            className="hidden"
            onChange={onFileChange}
          />

          {errorMessage && (
            <p className="text-destructive bg-destructive/10 rounded-md px-3 py-2 text-xs">{errorMessage}</p>
          )}

          <p className="text-muted-foreground text-xs">{t("skills.upload.overwriteHint")}</p>
        </div>

        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            {t("skills.upload.cancel")}
          </Button>
          <Button size="sm" onClick={onSubmit} disabled={!file || upload.isPending}>
            {upload.isPending ? t("skills.upload.uploading") : t("skills.upload.submit")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
