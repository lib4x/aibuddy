import { useTranslation } from "react-i18next";

import { SkillUploadDialog as SharedSkillUploadDialog } from "@/components/skill-viewer";
import { useUploadSkill } from "@/hooks/queries/use-skill";

import { useSkillStore } from "../store/skill-store";

interface SkillUploadDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * User-skill upload — wraps the shared {@link SharedSkillUploadDialog} with the
 * user upload mutation and toolkit copy. On success the new skill becomes the
 * selection so the upload feels tangible (a list-refresh-only experience hides
 * the artifact).
 */
export function SkillUploadDialog({ open, onOpenChange }: SkillUploadDialogProps) {
  const { t } = useTranslation("toolkit");
  const upload = useUploadSkill();
  const selectSkill = useSkillStore((s) => s.selectSkill);

  return (
    <SharedSkillUploadDialog
      open={open}
      onOpenChange={onOpenChange}
      upload={upload}
      onUploaded={(name) => selectSkill(name, "user")}
      labels={{
        title: t("skills.upload.title"),
        description: t("skills.upload.description"),
        choose: t("skills.upload.choose"),
        cancel: t("skills.upload.cancel"),
        submit: t("skills.upload.submit"),
        uploading: t("skills.upload.uploading"),
        hint: t("skills.upload.overwriteHint"),
      }}
    />
  );
}
