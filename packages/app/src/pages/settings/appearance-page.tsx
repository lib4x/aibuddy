import { useTranslation } from "react-i18next";

import { Island } from "@/components/layout/island";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@/components/layout/page-breadcrumb";
import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";
import { Separator } from "@/components/ui/separator";
import { ThemeSettingsContent } from "@/components/ui/theme-settings";
import { useTheme } from "@/theme/theme-provider";

export function AppearancePage() {
  const { t } = useTranslation("settings");
  const theme = useTheme();

  return (
    <Island className="flex flex-1 flex-col">
      <NavPanelHeader
        left={
          <PageBreadcrumb
            items={[
              { label: t("sidebar.title", "Settings"), href: "/settings" },
              { label: t("sidebar.appearance", "Appearance") },
            ]}
          />
        }
      />
      <ScrollAreaShadow className="flex-1">
        <div className="p-6">
          <div className="mx-auto max-w-3xl space-y-6">
            <div>
              <p className="text-muted-foreground text-sm">
                {t("appearance.description", "Customize the look and feel of the application.")}
              </p>
            </div>
            <Separator />
            <ThemeSettingsContent
              themeMode={theme.themeMode}
              setThemeMode={theme.setThemeMode}
              primaryColor={theme.primaryColor}
              setPrimaryColor={theme.setPrimaryColor}
              lightColor={theme.lightColor}
              setLightColor={theme.setLightColor}
              darkColor={theme.darkColor}
              setDarkColor={theme.setDarkColor}
              cardSkin={theme.cardSkin}
              setCardSkin={theme.setCardSkin}
              fontFamily={theme.fontFamily}
              setFontFamily={theme.setFontFamily}
              fontClassNames={{ geist: "font-[Geist]", exo: "font-[Exo_2]" }}
              isMonochrome={theme.isMonochrome}
              setMonochrome={theme.setIsMonochrome}
              isDark={theme.isDark}
            />
          </div>
        </div>
      </ScrollAreaShadow>
    </Island>
  );
}
