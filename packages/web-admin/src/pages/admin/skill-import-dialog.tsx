import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { SkillUploadDialog } from "@aibuddy/app/components/skill-viewer";
import { useAdminUploadSystemSkill } from "@aibuddy/web-admin/hooks/use-admin";

export function SkillImportDialog({
  open,
  onOpenChange,
  replaceName,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  replaceName?: string | null;
}) {
  const { t } = useTranslation("admin");
  const upload = useAdminUploadSystemSkill();
  return (
    <SkillUploadDialog
      open={open}
      onOpenChange={onOpenChange}
      upload={upload}
      onUploaded={(name) => toast.success(t("skills.import.success", { name }))}
      labels={{
        title: replaceName ? t("skills.import.titleReplace") : t("skills.import.title"),
        description: t("skills.import.subtitle"),
        choose: t("skills.import.choose"),
        cancel: t("skills.import.cancel"),
        submit: replaceName ? t("skills.import.submitReplace") : t("skills.import.submit"),
        uploading: t("skills.import.importing"),
        hint: replaceName ? t("skills.import.replacing", { name: replaceName }) : t("skills.import.hint"),
      }}
    />
  );
}
