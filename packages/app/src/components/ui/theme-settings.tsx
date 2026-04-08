"use client";

import { CheckCheck } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";

import { Button } from "./button";
import { Separator } from "./separator";

// ─── 配置常量 ────────────────────────────────────────────────────────────────

export type ThemeMode = "light" | "dark" | "system";
export type PrimaryColor = "blue" | "indigo" | "purple" | "rose" | "amber" | "green";
export type LightColor = "slate" | "gray" | "neutral";
export type DarkColor = "zinc" | "slate" | "neutral" | "stone" | "gray";
export type CardSkin = "bordered" | "shadow";
export type FontFamily = "geist" | "exo";

// ─── Props 接口 ──────────────────────────────────────────────────────────────

export interface ThemeSettingsProps {
  themeMode: ThemeMode;
  setThemeMode: (mode: ThemeMode) => void;
  primaryColor: PrimaryColor;
  setPrimaryColor: (color: PrimaryColor) => void;
  lightColor: LightColor;
  setLightColor: (color: LightColor) => void;
  darkColor: DarkColor;
  setDarkColor: (color: DarkColor) => void;
  cardSkin: CardSkin;
  setCardSkin: (skin: CardSkin) => void;
  fontFamily?: FontFamily;
  setFontFamily?: (font: FontFamily) => void;
  fontClassNames?: { geist?: string; exo?: string };
  isMonochrome?: boolean;
  setMonochrome?: (v: boolean) => void;
  isDark: boolean;
  onReset?: () => void;
}

// ─── 主组件 ──────────────────────────────────────────────────────────────────

export function ThemeSettingsContent(props: ThemeSettingsProps) {
  const { t } = useTranslation("settings");
  const {
    themeMode,
    setThemeMode,
    primaryColor,
    setPrimaryColor,
    lightColor,
    setLightColor,
    darkColor,
    setDarkColor,
    cardSkin,
    setCardSkin,
    fontFamily,
    setFontFamily,
    fontClassNames,
    isMonochrome,
    setMonochrome,
    isDark,
    onReset,
  } = props;

  const PRIMARY_COLORS: { name: PrimaryColor; label: string; color: string }[] = [
    { name: "blue", label: t("appearance.colors.blue", "Blue"), color: "var(--token-blue-500)" },
    { name: "indigo", label: t("appearance.colors.indigo", "Indigo"), color: "var(--token-indigo-500)" },
    { name: "purple", label: t("appearance.colors.purple", "Purple"), color: "var(--token-purple-500)" },
    { name: "rose", label: t("appearance.colors.rose", "Rose"), color: "var(--token-rose-500)" },
    { name: "amber", label: t("appearance.colors.amber", "Amber"), color: "var(--token-amber-500)" },
    { name: "green", label: t("appearance.colors.green", "Green"), color: "var(--token-green-500)" },
  ];

  const LIGHT_COLORS: { name: LightColor; label: string; bg: string; sidebar: string; nav: string }[] = [
    {
      name: "slate",
      label: t("appearance.lightColors.slate", "Cool"),
      bg: "var(--token-slate-50)",
      sidebar: "var(--token-slate-100)",
      nav: "var(--token-slate-300)",
    },
    {
      name: "gray",
      label: t("appearance.lightColors.gray", "Neutral"),
      bg: "var(--token-gray-50)",
      sidebar: "var(--token-gray-100)",
      nav: "var(--token-gray-300)",
    },
    {
      name: "neutral",
      label: t("appearance.lightColors.neutral", "Warm"),
      bg: "var(--token-neutral-50)",
      sidebar: "var(--token-neutral-100)",
      nav: "var(--token-neutral-300)",
    },
  ];

  const DARK_COLORS: { name: DarkColor; label: string; bg: string; sidebar: string; nav: string }[] = [
    {
      name: "zinc",
      label: t("appearance.darkColors.zinc", "Cool"),
      bg: "var(--token-zinc-900)",
      sidebar: "var(--token-zinc-800)",
      nav: "var(--token-zinc-975)",
    },
    {
      name: "neutral",
      label: t("appearance.darkColors.neutral", "Neutral"),
      bg: "var(--token-neutral-900)",
      sidebar: "var(--token-neutral-800)",
      nav: "var(--token-neutral-975)",
    },
    {
      name: "stone",
      label: t("appearance.darkColors.stone", "Warm"),
      bg: "var(--token-stone-900)",
      sidebar: "var(--token-stone-800)",
      nav: "var(--token-stone-975)",
    },
  ];

  return (
    <div className="space-y-5">
      <Section
        title={t("appearance.themeMode", "Theme Mode")}
        desc={t("appearance.themeModeDesc", "Choose your preferred appearance")}
      >
        <div className="grid grid-cols-3 gap-3">
          {(["light", "dark", "system"] as const).map((mode) => (
            <ThemeModeCard
              key={mode}
              mode={mode}
              active={themeMode === mode}
              onClick={() => setThemeMode(mode)}
              label={t(`appearance.mode.${mode}`, mode === "light" ? "Light" : mode === "dark" ? "Dark" : "System")}
            />
          ))}
        </div>
      </Section>

      <Separator className="bg-border/50" />

      <Section
        title={t("appearance.accentColor", "Accent Color")}
        desc={t("appearance.accentColorDesc", "Customize the primary interaction color")}
      >
        <div className="grid grid-cols-6 gap-4">
          {PRIMARY_COLORS.map((c) => (
            <ColorSwatch
              key={c.name}
              color={c.color}
              active={primaryColor === c.name}
              onClick={() => setPrimaryColor(c.name)}
              label={c.label}
            />
          ))}
        </div>
      </Section>

      <Separator className="bg-border/50" />

      {isDark ? (
        <Section
          title={t("appearance.darkBackground", "Dark Background")}
          desc={t("appearance.darkBackgroundDesc", "Choose the dark mode background tone")}
        >
          <div className="grid grid-cols-3 gap-3">
            {DARK_COLORS.map((item) => (
              <PreviewCard
                key={item.name}
                active={darkColor === item.name}
                onClick={() => setDarkColor(item.name)}
                label={item.label}
                color={item.bg}
                sidebarColor={item.sidebar}
                navColor={item.nav}
                isDark
              />
            ))}
          </div>
        </Section>
      ) : (
        <Section
          title={t("appearance.lightBackground", "Light Background")}
          desc={t("appearance.lightBackgroundDesc", "Fine-tune the light mode background warmth")}
        >
          <div className="grid grid-cols-3 gap-3">
            {LIGHT_COLORS.map((item) => (
              <PreviewCard
                key={item.name}
                active={lightColor === item.name}
                onClick={() => setLightColor(item.name)}
                label={item.label}
                color={item.bg}
                sidebarColor={item.sidebar}
                navColor={item.nav}
                isDark={false}
              />
            ))}
          </div>
        </Section>
      )}

      <Separator className="bg-border/50" />

      <Section
        title={t("appearance.cardStyle", "Card Style")}
        desc={t("appearance.cardStyleDesc", "Choose how cards are displayed")}
      >
        <div className="grid grid-cols-2 gap-4">
          <CardSkinOption
            skin="bordered"
            active={cardSkin === "bordered"}
            onClick={() => setCardSkin("bordered")}
            previewLabel={t("appearance.cardBordered", "Bordered")}
            label={t("appearance.cardBorderedLabel", "Clean Border")}
          />
          <CardSkinOption
            skin="shadow"
            active={cardSkin === "shadow"}
            onClick={() => setCardSkin("shadow")}
            previewLabel={t("appearance.cardShadow", "Shadow")}
            label={t("appearance.cardShadowLabel", "Soft Shadow")}
          />
        </div>
      </Section>

      {setFontFamily && fontClassNames && (
        <>
          <Separator className="bg-border/50" />
          <Section
            title={t("appearance.typography", "Typography")}
            desc={t("appearance.typographyDesc", "Choose your preferred reading font")}
          >
            <div className="grid grid-cols-2 gap-3">
              <FontOption
                active={fontFamily === "geist"}
                onClick={() => setFontFamily("geist")}
                label="Geist"
                fontClassName={fontClassNames.geist ?? ""}
              />
              <FontOption
                active={fontFamily === "exo"}
                onClick={() => setFontFamily("exo")}
                label="Exo 2"
                fontClassName={fontClassNames.exo ?? ""}
              />
            </div>
          </Section>
        </>
      )}

      {setMonochrome != null && (
        <>
          <Separator className="bg-border/50" />
          <Section title={t("appearance.moreOptions", "More Options")}>
            <MonochromeToggle
              active={!!isMonochrome}
              onClick={() => setMonochrome!(!isMonochrome)}
              title={t("appearance.monochromeTitle", "Monochrome Reading Mode")}
              desc={t("appearance.monochromeDesc", "Desaturate filter, focus on content")}
            />
          </Section>
        </>
      )}

      {onReset && (
        <div className="mt-6">
          <Button onClick={onReset} variant="outline" className="h-10 rounded-xl">
            {t("appearance.resetAll", "Reset All Settings")}
          </Button>
        </div>
      )}
    </div>
  );
}

// ─── 辅助组件 ────────────────────────────────────────────────────────────────

function Section({ title, desc, children }: { title: string; desc?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <h3 className="text-sm font-semibold tracking-tight">{title}</h3>
        {desc && <p className="text-muted-foreground text-xs">{desc}</p>}
      </div>
      {children}
    </div>
  );
}

function ThemeModeCard({
  mode,
  active,
  onClick,
  label,
}: {
  mode: ThemeMode;
  active: boolean;
  onClick: () => void;
  label: string;
}) {
  return (
    <div
      onClick={onClick}
      className={cn(
        "group relative flex cursor-pointer flex-col items-center gap-2",
        active ? "text-primary" : "text-muted-foreground hover:text-foreground",
      )}
    >
      <div
        className={cn(
          "relative h-24 w-full overflow-hidden rounded-lg border-2 transition-all duration-200",
          active ? "border-primary ring-primary/20 shadow-sm ring-1" : "group-hover:border-border border-transparent",
        )}
      >
        {mode === "system" ? (
          <div className="relative h-full w-full">
            <div className="absolute inset-0 bg-[#111113]">
              <MiniUIPreview mode="dark" />
            </div>
            <div className="absolute inset-0 bg-[#e2e8f0]" style={{ clipPath: "polygon(0 0, 100% 0, 0 100%)" }}>
              <MiniUIPreview mode="light" />
            </div>
          </div>
        ) : (
          <div className={cn("h-full w-full", mode === "light" ? "bg-[#e2e8f0]" : "bg-[#111113]")}>
            <MiniUIPreview mode={mode} />
          </div>
        )}
      </div>
      <span className={cn("text-xs font-medium transition-colors", active && "font-semibold")}>{label}</span>
    </div>
  );
}

function MiniUIPreview({ mode }: { mode: "light" | "dark" }) {
  const l = mode === "light";
  return (
    <div className="pointer-events-none flex h-full select-none">
      {/* Nav primary — ~3% width to match real 40px/1920px ratio */}
      <div
        className={cn(
          "flex h-full w-[3%] shrink-0 flex-col items-center gap-0.5 pt-1.5",
          l ? "bg-slate-300" : "bg-zinc-950",
        )}
      >
        <div className={cn("size-1 rounded-full", l ? "bg-slate-400" : "bg-zinc-600")} />
        <div className={cn("size-1 rounded-full", l ? "bg-slate-500" : "bg-zinc-500")} />
        <div className={cn("size-1 rounded-full", l ? "bg-slate-400" : "bg-zinc-600")} />
      </div>
      {/* Island container — islands float on the nav surface */}
      <div className={cn("flex flex-1 gap-px p-0.5", l ? "bg-slate-300" : "bg-zinc-950")}>
        {/* Secondary sidebar island */}
        <div className={cn("w-[18%] shrink-0 rounded-[1px] p-1.5", l ? "bg-slate-100" : "bg-zinc-800")}>
          <div className={cn("h-1 w-full rounded-full", l ? "bg-slate-300" : "bg-zinc-700")} />
          <div className={cn("mt-1 h-1 w-3/4 rounded-full", l ? "bg-slate-200" : "bg-zinc-700")} />
        </div>
        {/* Content island */}
        <div className={cn("flex flex-1 flex-col gap-1 rounded-[1px] p-1.5", l ? "bg-white" : "bg-zinc-900")}>
          <div className={cn("h-1 w-3/4 rounded-full", l ? "bg-slate-200" : "bg-zinc-800")} />
          <div className={cn("h-1 w-1/2 rounded-full", l ? "bg-slate-200" : "bg-zinc-800")} />
          <div className="flex-1" />
          <div className={cn("h-2 w-full rounded", l ? "bg-slate-100" : "bg-zinc-800")} />
        </div>
      </div>
    </div>
  );
}

function ColorSwatch({
  color,
  active,
  onClick,
  label,
}: {
  color: string;
  active: boolean;
  onClick: () => void;
  label: string;
}) {
  return (
    <div className="group flex cursor-pointer flex-col items-center gap-2" onClick={onClick}>
      <div
        className={cn(
          "relative flex h-8 w-8 items-center justify-center rounded-full shadow-sm transition-all group-hover:scale-110",
          active
            ? "ring-offset-background ring-2 ring-offset-2"
            : "group-hover:ring-offset-background group-hover:ring-2 group-hover:ring-offset-2",
        )}
        style={{ backgroundColor: color, "--tw-ring-color": color } as React.CSSProperties}
      >
        {active && <CheckCheck className="h-5 w-5 text-white drop-shadow-md" />}
      </div>
      <span
        className={cn(
          "text-[10px] font-medium transition-colors",
          active ? "text-foreground" : "text-muted-foreground group-hover:text-foreground",
        )}
      >
        {label}
      </span>
    </div>
  );
}

function PreviewCard({
  active,
  onClick,
  label,
  color,
  sidebarColor,
  navColor,
  isDark,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  color: string;
  sidebarColor?: string;
  navColor?: string;
  isDark?: boolean;
}) {
  return (
    <div
      className={cn(
        "cursor-pointer space-y-2 rounded-lg border-2 p-1 transition-all",
        active ? "border-primary bg-primary/5" : "hover:bg-secondary/50 border-transparent",
      )}
      onClick={onClick}
    >
      <div className="relative h-20 w-full overflow-hidden rounded-md shadow-sm" style={{ backgroundColor: navColor }}>
        <div className="absolute inset-0 flex">
          {/* Nav primary strip — ~3% width to match real proportions */}
          <div className="flex h-full w-[3%] shrink-0 flex-col items-center gap-0.5 pt-1.5">
            <div
              className="size-1 rounded-full"
              style={{ backgroundColor: isDark ? "rgba(255,255,255,0.25)" : "rgba(0,0,0,0.25)" }}
            />
            <div
              className="size-1 rounded-full"
              style={{ backgroundColor: isDark ? "rgba(255,255,255,0.4)" : "rgba(0,0,0,0.4)" }}
            />
            <div
              className="size-1 rounded-full"
              style={{ backgroundColor: isDark ? "rgba(255,255,255,0.25)" : "rgba(0,0,0,0.25)" }}
            />
          </div>
          {/* Island container */}
          <div className="flex flex-1 gap-px p-0.5">
            {/* Secondary sidebar island */}
            <div className="w-[20%] shrink-0 rounded-[1px] p-1.5" style={{ backgroundColor: sidebarColor }}>
              <div className={cn("h-1 w-full rounded-full", isDark ? "bg-white/8" : "bg-black/8")} />
              <div className={cn("mt-1 h-1 w-3/4 rounded-full", isDark ? "bg-white/6" : "bg-black/5")} />
            </div>
            {/* Content island */}
            <div className="flex flex-1 flex-col gap-1 rounded-[1px] p-1.5" style={{ backgroundColor: color }}>
              <div className={cn("h-1 w-3/4 rounded-full", isDark ? "bg-white/10" : "bg-black/8")} />
              <div className={cn("h-1 w-1/2 rounded-full", isDark ? "bg-white/8" : "bg-black/6")} />
              <div className="flex-1" />
              <div className={cn("h-2 w-full rounded", isDark ? "bg-white/5" : "bg-black/4")} />
            </div>
          </div>
        </div>
      </div>
      <div className="flex items-center justify-center gap-2 py-1">
        <div
          className={cn(
            "h-3 w-3 rounded-full border",
            active ? "bg-primary border-primary" : "border-muted-foreground",
          )}
        />
        <span className="text-xs font-medium">{label}</span>
      </div>
    </div>
  );
}

function CardSkinOption({
  skin,
  active,
  onClick,
  previewLabel,
  label,
}: {
  skin: CardSkin;
  active: boolean;
  onClick: () => void;
  previewLabel: string;
  label: string;
}) {
  return (
    <div
      className={cn(
        "cursor-pointer space-y-2 rounded-lg border-2 p-1 transition-all",
        active ? "border-primary bg-primary/5" : "hover:bg-secondary/50 border-transparent",
      )}
      onClick={onClick}
    >
      <div
        className={cn(
          "flex h-20 items-center justify-center rounded-lg shadow-sm",
          skin === "bordered"
            ? "border-border bg-background border border-dashed"
            : "bg-background border-none shadow-md",
        )}
      >
        <span className="text-muted-foreground text-xs">{previewLabel}</span>
      </div>
      <div className="flex items-center justify-center gap-2 py-1">
        <div
          className={cn(
            "h-3 w-3 rounded-full border",
            active ? "bg-primary border-primary" : "border-muted-foreground",
          )}
        />
        <span className="text-xs font-medium">{label}</span>
      </div>
    </div>
  );
}

function FontOption({
  active,
  onClick,
  label,
  fontClassName,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  fontClassName: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex h-auto cursor-pointer flex-col items-center gap-1 rounded-lg border px-4 py-3 transition-all",
        active
          ? "border-primary bg-primary text-primary-foreground scale-[1.02] shadow-md"
          : "border-input bg-background hover:bg-accent hover:text-accent-foreground",
      )}
    >
      <span className={cn("text-xl leading-none", fontClassName)}>Aa</span>
      <span className={cn("text-xs opacity-70", fontClassName)}>{label}</span>
    </button>
  );
}

function MonochromeToggle({
  active,
  onClick,
  title,
  desc,
}: {
  active: boolean;
  onClick: () => void;
  title: string;
  desc: string;
}) {
  return (
    <div
      className={cn(
        "flex cursor-pointer items-center justify-between rounded-xl border p-4 transition-all",
        active ? "border-primary bg-primary/5 ring-primary ring-1" : "border-border hover:bg-secondary/50",
      )}
      onClick={onClick}
    >
      <div className="flex items-center gap-3">
        <div
          className={cn(
            "flex h-10 w-10 items-center justify-center rounded-lg transition-colors",
            active ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground",
          )}
        >
          <div className="h-5 w-5 rounded-full bg-gradient-to-tr from-gray-700 to-gray-200 grayscale" />
        </div>
        <div>
          <div className="text-sm font-medium">{title}</div>
          <div className="text-muted-foreground text-xs">{desc}</div>
        </div>
      </div>
      <div
        className={cn(
          "flex h-5 w-5 items-center justify-center rounded border transition-colors",
          active ? "bg-primary border-primary text-primary-foreground" : "border-muted-foreground",
        )}
      >
        {active && <CheckCheck className="h-3.5 w-3.5" />}
      </div>
    </div>
  );
}
