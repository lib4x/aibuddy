import { useId, useState } from "react";
import { Upload, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import type { KnowledgeScope } from "@aibuddy/common";

import { formatFileSize } from "@/lib/file-format";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SaveButton } from "@/components/ui/save-button";
import { useUploadKnowledgeDocument } from "@/hooks/queries/use-knowledge";

import { FileTypeTile } from "./file-type-tile";

const ACCEPT = ".pdf,.png,.jpg,.jpeg,.md,.markdown,.txt";

/**
 * Batch upload — several files at once, one shared scope + category. Files upload
 * sequentially (each is one request; binaries are queued for conversion server-side,
 * so the dialog never waits on OCR). A per-file failure doesn't stop the batch.
 */
export function KnowledgeUploadDialog({
  open,
  onOpenChange,
  scope,
  categories,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  scope: KnowledgeScope;
  /** Existing library categories, offered as suggestions. */
  categories: string[];
}) {
  const { t } = useTranslation("knowledge");
  const upload = useUploadKnowledgeDocument();
  const listId = useId();
  const [files, setFiles] = useState<File[]>([]);
  const [category, setCategory] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);

  const addFiles = (picked: FileList | null) => {
    if (!picked?.length) return;
    setFiles((cur) => {
      const seen = new Set(cur.map((f) => `${f.name}:${f.size}`));
      return [...cur, ...[...picked].filter((f) => !seen.has(`${f.name}:${f.size}`))];
    });
  };

  const reset = () => {
    setFiles([]);
    setCategory("");
    setDragOver(false);
    setProgress(null);
  };

  const submit = async () => {
    let failed = 0;
    setProgress({ done: 0, total: files.length });
    for (const [i, file] of files.entries()) {
      try {
        await upload.mutateAsync({ file, scope, category: category.trim() || undefined });
      } catch (error) {
        failed += 1;
        toast.error(`${file.name}: ${error instanceof Error ? error.message : String(error)}`);
      }
      setProgress({ done: i + 1, total: files.length });
    }
    const succeeded = files.length - failed;
    if (succeeded > 0) toast.success(t("upload.done", { count: succeeded }), { description: t("upload.doneHint") });
    if (failed > 0) toast.error(t("upload.partialFailed", { count: failed }));
    onOpenChange(false);
    reset();
  };

  const busy = progress !== null;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (busy) return; // don't drop a batch half-way
        onOpenChange(next);
        if (!next) reset();
      }}
    >
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("upload.title")}</DialogTitle>
          <DialogDescription>{t("upload.description")}</DialogDescription>
        </DialogHeader>

        <label
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            addFiles(e.dataTransfer.files);
          }}
          className={cn(
            "flex cursor-pointer flex-col items-center gap-2 rounded-lg border border-dashed px-4 py-7 text-center transition-colors",
            dragOver ? "border-primary/50 bg-primary/5" : "border-border bg-muted/40 hover:bg-muted/60",
          )}
        >
          <Upload className="text-muted-foreground size-5" />
          <span className="text-sm font-medium">{t("upload.pick")}</span>
          <span className="text-muted-foreground text-xs">{t("upload.hint")}</span>
          <input
            type="file"
            multiple
            accept={ACCEPT}
            className="hidden"
            onChange={(e) => {
              addFiles(e.target.files);
              e.target.value = "";
            }}
          />
        </label>

        {files.length > 0 && (
          <ul className="max-h-64 divide-y overflow-y-auto rounded-lg border">
            {files.map((file) => (
              <li key={`${file.name}:${file.size}`} className="flex items-center gap-3 px-3 py-2.5">
                <FileTypeTile filename={file.name} className="size-8" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{file.name}</div>
                  <div className="text-muted-foreground text-xs tabular-nums">{formatFileSize(file.size)}</div>
                </div>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="text-muted-foreground"
                  aria-label={t("upload.remove")}
                  disabled={busy}
                  onClick={() => setFiles((cur) => cur.filter((f) => f !== file))}
                >
                  <X className="size-4" />
                </Button>
              </li>
            ))}
          </ul>
        )}

        <div className="space-y-1.5">
          <Label htmlFor={`${listId}-category`}>{t("upload.categoryLabel")}</Label>
          <Input
            id={`${listId}-category`}
            list={`${listId}-categories`}
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            placeholder={t("upload.categoryPlaceholder")}
            maxLength={64}
          />
          <datalist id={`${listId}-categories`}>
            {categories.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
          <p className="text-muted-foreground text-xs">{t("upload.categoryHint")}</p>
        </div>

        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
            {t("actions.cancel")}
          </Button>
          <SaveButton
            pending={busy}
            disabled={files.length === 0}
            icon={Upload}
            label={t("upload.submit", { count: files.length })}
            savingLabel={progress ? t("upload.uploading", progress) : undefined}
            onClick={() => void submit()}
          />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
