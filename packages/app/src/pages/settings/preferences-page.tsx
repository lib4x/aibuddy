import { Sparkles } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@/components/layout/page-breadcrumb";
import { PreferencesControls } from "@/components/preferences/preferences-controls";
import { usePreferenceDraft } from "@/components/preferences/use-preference-draft";
import { Button } from "@/components/ui/button";
import { SaveButton } from "@/components/ui/save-button";
import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";
import { Separator } from "@/components/ui/separator";
import { useSaveUserPreferences, useUserPreferences } from "@/hooks/queries/use-user";

export function PreferencesPage() {
  const { t } = useTranslation("settings");

  // The user's GLOBAL DEFAULTS — each conversation inherits and can override in
  // the chat panel. Persisted append-only; save = one deliberate revision.
  const { data: savedPrefs } = useUserPreferences();
  const savePrefs = useSaveUserPreferences();
  const draft = usePreferenceDraft(savedPrefs);

  const handleSave = () => {
    savePrefs.mutate(draft.value, {
      onSuccess: () => {
        draft.markSaved();
        toast.success(t("preferences.savedToast"));
      },
    });
  };

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <PageBreadcrumb
            items={[{ label: t("sidebar.title"), href: "/settings" }, { label: t("sidebar.preferences") }]}
          />
        }
      />
      <ScrollAreaShadow className="flex-1">
        <div className="p-6">
          <div className="mx-auto max-w-2xl">
            <p className="text-muted-foreground mt-1 flex items-center gap-1.5 text-sm">
              <Sparkles className="text-primary size-4 shrink-0" />
              {t("preferences.description")}
            </p>
            <Separator className="my-5" />

            <p className="text-foreground mb-4 text-sm font-medium">{t("preferences.quickSetup")}</p>
            <PreferencesControls value={draft.value} onChange={draft.onChange} />

            <div className="mt-8 flex items-center justify-between gap-3">
              <p className="text-muted-foreground text-xs">{t("preferences.appliesHint")}</p>
              <div className="flex gap-3">
                <Button type="button" variant="outline" disabled={!draft.dirty} onClick={draft.reset}>
                  {t("preferences.cancel")}
                </Button>
                <SaveButton
                  type="button"
                  pending={savePrefs.isPending}
                  disabled={!draft.dirty}
                  onClick={handleSave}
                  label={t("preferences.save")}
                  savingLabel={t("preferences.saving")}
                />
              </div>
            </div>
          </div>
        </div>
      </ScrollAreaShadow>
    </div>
  );
}
