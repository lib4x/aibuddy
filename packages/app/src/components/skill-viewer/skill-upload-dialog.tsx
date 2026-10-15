import { useRef, useState } from "react";
import { CloudUpload } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { SaveButton } from "@/components/ui/save-button";

/**
 * Minimal structural shape of the upload mutation this dialog drives. Both
 * `useUploadSkill` (user skills) and `useAdminUploadSystemSkill` (official
 * skills) satisfy it — the dialog only needs to fire, know pending/error, and
 * reset. The mutation target is the sole behavioral difference between the
 * two upload surfaces.
 */
export interface SkillUploadMutation {
  mutate: (file: File, options: { onSuccess: (result: { name: string }) => void }) => void;
  isPending: boolean;
  error: unknown;
  reset: () => void;
}

/** Caller-resolved copy — each surface pulls from its own i18n namespace. */
export interface SkillUploadLabels {
  title: string;
  description: string;
  choose: string;
  cancel: string;
  submit: string;
  uploading: string;
  /** Optional hint shown below the dropzone (toolkit shows it; admin bakes it into `description`). */
  hint?: string;
}

export interface SkillUploadDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  upload: SkillUploadMutation;
  /** Called with the new skill's name after a successful upload. */
  onUploaded: (name: string) => void;
  labels: SkillUploadLabels;
}

/**
 * Upload a skill bundled as a `.zip` archive (must contain `SKILL.md` at the
 * root). Path / size / frontmatter validation lives on the server — this dialog
 * only wires the file into the provided mutation and surfaces its error.
 *
 * Shared by `/toolkit/skills` (user skills) and `/admin/skills` (official
 * skills); the two differ only in the injected `upload` mutation, the
 * `onUploaded` follow-up, and `labels`.
 */
export function SkillUploadDialog({ open, onOpenChange, upload, onUploaded, labels }: SkillUploadDialogProps) {
  const { t } = useTranslation("toolkit");
  const [fileError, setFileError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);

  const reset = () => {
    setFileError(null);
    setDragging(false);
    setFile(null);
    upload.reset();
    if (inputRef.current) inputRef.current.value = "";
  };

  const acceptFile = (f: File | null | undefined) => {
    if (!f || upload.isPending) return;
    // Reject non-ZIP drops before sending a request.
    if (!/\.zip$/i.test(f.name)) {
      setFileError(t("skills.upload.invalidFile"));
      return;
    }
    setFileError(null);
    setFile(f);
    upload.reset();
  };

  const onSubmit = () => {
    if (!file || upload.isPending || fileError) return;
    upload.mutate(file, {
      onSuccess: (result) => {
        reset();
        onOpenChange(false);
        onUploaded(result.name);
      },
    });
  };

  const errorMessage = upload.error instanceof Error ? upload.error.message : null;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (upload.isPending) return;
        if (!next) reset();
        onOpenChange(next);
      }}
    >
      <DialogContent showCloseButton={!upload.isPending} className="max-h-[85vh] overflow-y-auto [&_button]:rounded-sm">
        <DialogHeader>
          <DialogTitle>{labels.title}</DialogTitle>
          <DialogDescription>{labels.description}</DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <button
            type="button"
            disabled={upload.isPending}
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
              "flex w-full flex-col items-center justify-center gap-2 rounded-md border border-dashed px-4 py-8 text-sm transition-colors",
              dragging
                ? "border-primary/50 bg-accent/40"
                : "border-input hover:border-foreground/30 hover:bg-accent/30",
            )}
          >
            <CloudUpload className={cn("size-6", dragging ? "text-primary" : "text-muted-foreground")} />
            <span className="text-foreground/80">{file ? file.name : labels.choose}</span>
            {file && <span className="text-muted-foreground text-xs">{(file.size / 1024).toFixed(1)} KB</span>}
          </button>
          <input
            ref={inputRef}
            type="file"
            accept=".zip,application/zip,application/x-zip-compressed"
            className="hidden"
            onChange={(e) => {
              acceptFile(e.target.files?.[0]);
              e.target.value = "";
            }}
          />

          {(fileError || errorMessage) && (
            <p role="alert" className="text-destructive bg-destructive/10 rounded-md px-3 py-2 text-xs">
              {fileError || errorMessage}
            </p>
          )}

          {labels.hint && <p className="text-muted-foreground text-xs">{labels.hint}</p>}
        </div>

        <DialogFooter>
          <Button
            variant="outline"
            size="sm"
            disabled={upload.isPending}
            onClick={() => {
              reset();
              onOpenChange(false);
            }}
          >
            {labels.cancel}
          </Button>
          <SaveButton
            size="sm"
            onClick={onSubmit}
            disabled={!file || !!fileError}
            pending={upload.isPending}
            label={labels.submit}
            savingLabel={labels.uploading}
          />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
