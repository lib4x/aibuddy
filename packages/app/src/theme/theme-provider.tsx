import { createContext, useContext, useEffect, useState, type PropsWithChildren } from "react";

type ThemeMode = "light" | "dark" | "system";
type DarkColor = "zinc" | "slate" | "neutral" | "stone" | "gray";
type LightColor = "slate" | "gray" | "neutral";
type PrimaryColor = "blue" | "indigo" | "green" | "amber" | "purple" | "rose";
type CardSkin = "bordered" | "shadow";
type LayoutMode = "main-layout" | "sidebar-layout";
type FontFamily = "geist" | "exo";

interface ThemeConfig {
  themeMode: ThemeMode;
  darkColor: DarkColor;
  lightColor: LightColor;
  primaryColor: PrimaryColor;
  cardSkin: CardSkin;
  layoutMode: LayoutMode;
  fontFamily: FontFamily;
  isMonochrome: boolean;
}

interface ThemeContextValue extends ThemeConfig {
  setThemeMode: (mode: ThemeMode) => void;
  setDarkColor: (color: DarkColor) => void;
  setLightColor: (color: LightColor) => void;
  setPrimaryColor: (color: PrimaryColor) => void;
  setCardSkin: (skin: CardSkin) => void;
  setLayoutMode: (mode: LayoutMode) => void;
  setFontFamily: (font: FontFamily) => void;
  setIsMonochrome: (mono: boolean) => void;
  isDark: boolean;
}

const STORAGE_KEY = "zapvol-theme";

const defaults: ThemeConfig = {
  themeMode: "system",
  darkColor: "zinc",
  lightColor: "slate",
  primaryColor: "blue",
  cardSkin: "bordered",
  layoutMode: "sidebar-layout",
  fontFamily: "geist",
  isMonochrome: false,
};

function loadConfig(): ThemeConfig {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) return { ...defaults, ...JSON.parse(stored) };
  } catch {
    /* ignore */
  }
  return defaults;
}

function saveConfig(config: ThemeConfig) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  } catch {
    /* ignore */
  }
}

const ThemeContext = createContext<ThemeContextValue>({
  ...defaults,
  isDark: false,
  setThemeMode: () => {},
  setDarkColor: () => {},
  setLightColor: () => {},
  setPrimaryColor: () => {},
  setCardSkin: () => {},
  setLayoutMode: () => {},
  setFontFamily: () => {},
  setIsMonochrome: () => {},
});

export function ThemeProvider({ children }: PropsWithChildren) {
  const [config, setConfig] = useState<ThemeConfig>(loadConfig);
  const [isDark, setIsDark] = useState(false);

  useEffect(() => {
    saveConfig(config);
  }, [config]);

  useEffect(() => {
    const root = document.documentElement;
    const body = document.body;
    const mq = matchMedia("(prefers-color-scheme: dark)");

    const apply = () => {
      const dark = config.themeMode === "system" ? mq.matches : config.themeMode === "dark";
      setIsDark(dark);

      // dark/light class
      root.classList.toggle("dark", dark);
      root.classList.toggle("light", !dark);

      // theme variants
      root.setAttribute("data-theme-dark", config.darkColor);
      root.setAttribute("data-theme-gray", config.lightColor);
      root.setAttribute("data-theme-primary", config.primaryColor);
      root.setAttribute("data-card-skin", config.cardSkin);
      root.setAttribute("data-font-family", config.fontFamily);

      // layout
      body.setAttribute("data-layout", config.layoutMode);

      // monochrome
      body.classList.toggle("is-monochrome", config.isMonochrome);
    };

    apply();

    if (config.themeMode === "system") {
      mq.addEventListener("change", apply);
      return () => mq.removeEventListener("change", apply);
    }
  }, [config]);

  const update = (partial: Partial<ThemeConfig>) => setConfig((prev) => ({ ...prev, ...partial }));

  return (
    <ThemeContext.Provider
      value={{
        ...config,
        isDark,
        setThemeMode: (themeMode) => update({ themeMode }),
        setDarkColor: (darkColor) => update({ darkColor }),
        setLightColor: (lightColor) => update({ lightColor }),
        setPrimaryColor: (primaryColor) => update({ primaryColor }),
        setCardSkin: (cardSkin) => update({ cardSkin }),
        setLayoutMode: (layoutMode) => update({ layoutMode }),
        setFontFamily: (fontFamily) => update({ fontFamily }),
        setIsMonochrome: (isMonochrome) => update({ isMonochrome }),
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export const useTheme = () => useContext(ThemeContext);
