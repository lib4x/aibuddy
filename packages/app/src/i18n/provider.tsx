import { useEffect } from "react";
import { I18nextProvider } from "react-i18next";

import { createI18n, type Language } from "./i18n";

const i18n = createI18n();

export function I18nProvider({ children, lng }: { children: React.ReactNode; lng?: Language }) {
  useEffect(() => {
    if (lng && i18n.language !== lng) {
      void i18n.changeLanguage(lng);
    }
  }, [lng]);

  return <I18nextProvider i18n={i18n}>{children}</I18nextProvider>;
}
