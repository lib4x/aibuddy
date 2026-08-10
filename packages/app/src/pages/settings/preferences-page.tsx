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
import { useSaveUserPreferences, useUserPreferences } from "@/hooks/queries/use-user";

import { SettingsSection } from "./settings-ui";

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
          <div className="mx-auto max-w-3xl">
            <SettingsSection
              title={t("preferences.quickSetup")}
              description={t("preferences.description")}
              footer={
                <div className="flex items-center justify-between gap-3">
                  <p className="text-muted-foreground flex items-center gap-1.5 text-xs">
                    <Sparkles className="text-primary size-3.5 shrink-0" />
                    {t("preferences.appliesHint")}
                  </p>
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
              }
            >
              <PreferencesControls value={draft.value} onChange={draft.onChange} />
            </SettingsSection>
          </div>
        </div>
      </ScrollAreaShadow>
    </div>
  );
}
