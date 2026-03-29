import { Check, Globe } from "lucide-react";
import { useTranslation } from "react-i18next";

import { supportedLanguages, type Language } from "@zapvol/i18n";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

const FLAGS: Record<string, string> = {
  en: "/flags/usa.svg",
  zh: "/flags/china.svg",
};

export function LanguageMenu() {
  const { t, i18n } = useTranslation("common");
  const currentLang = i18n.language as Language;
  const currentFlag = FLAGS[currentLang];

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="text-muted-foreground h-8 w-8" title={t("language", "Language")}>
          {currentFlag ? (
            <img src={currentFlag} alt={currentLang} width={20} height={20} className="rounded-full" />
          ) : (
            <Globe className="size-4" />
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={8} className="min-w-40">
        <DropdownMenuLabel className="text-muted-foreground text-xs font-normal">
          {t("language", "Language")}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {supportedLanguages.map(({ code, label }) => (
          <DropdownMenuItem
            key={code}
            onClick={() => void i18n.changeLanguage(code)}
            className="flex items-center gap-2"
          >
            {FLAGS[code] ? (
              <img src={FLAGS[code]} alt={label} width={20} height={20} className="rounded-full" />
            ) : (
              <Globe className="size-4" />
            )}
            <span className="flex-1">{label}</span>
            {currentLang === code && <Check className="size-3.5" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
