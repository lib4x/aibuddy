import { useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { cn } from "@/lib/utils";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SaveButton } from "@/components/ui/save-button";
import { Textarea } from "@/components/ui/textarea";
import { useCreateAgent } from "@/hooks/queries/use-agent";

const SLUG_RE = /^[a-z0-9-]{2,50}$/;

function slugify(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50);
}

export function CreateExpertDialog({
  open,
  onOpenChange,
  onSuccess,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess: (id: string) => void;
}) {
  const { t } = useTranslation("chat");
  const createAgent = useCreateAgent();

  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [description, setDescription] = useState("");

  useEffect(() => {
    if (!open) {
      setName("");
      setSlug("");
      setSlugTouched(false);
      setDescription("");
    }
  }, [open]);

  useEffect(() => {
    if (!slugTouched) setSlug(slugify(name));
  }, [name, slugTouched]);

  const validSlug = SLUG_RE.test(slug);
  const canSubmit = name.trim().length > 0 && validSlug;

  function handleSubmit() {
    if (!canSubmit || createAgent.isPending) return;
    createAgent.mutate(
      { slug, name: name.trim(), description: description.trim() || undefined },
      {
        onSuccess: (created) => {
          onOpenChange(false);
          onSuccess(created.id);
        },
        onError: () => toast.error(t("experts.editor.createError")),
      },
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent aria-describedby={undefined} className="sm:max-w-xl">
        <DialogTitle>{t("experts.editor.newTitle")}</DialogTitle>
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="create-expert-name">{t("experts.editor.field.name")}</Label>
            <Input
              id="create-expert-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && canSubmit) handleSubmit();
              }}
              placeholder={t("experts.editor.field.namePlaceholder")}
              autoFocus
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="create-expert-slug">{t("experts.editor.field.handle")}</Label>
            <Input
              id="create-expert-slug"
              value={slug}
              onChange={(e) => {
                setSlugTouched(true);
                setSlug(slugify(e.target.value));
              }}
              className={cn("font-mono text-sm", !validSlug && slug.length > 0 && "border-destructive")}
            />
            {!validSlug && slug.length > 0 && (
              <p className="text-destructive text-xs">{t("experts.editor.err.slug")}</p>
            )}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="create-expert-desc">
              {t("experts.editor.field.description")}
              <span className="text-muted-foreground ml-1.5 text-xs font-normal">
                — {t("experts.editor.field.descriptionHint")}
              </span>
            </Label>
            <Textarea
              id="create-expert-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
              className="resize-none text-sm"
              placeholder={t("experts.editor.field.descriptionPlaceholder")}
            />
          </div>
          <div className="flex justify-end pt-1">
            <SaveButton
              pending={createAgent.isPending}
              disabled={!canSubmit}
              onClick={handleSubmit}
              icon={Plus}
              label={t("experts.editor.create")}
              savingLabel={t("experts.editor.saving")}
            />
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
