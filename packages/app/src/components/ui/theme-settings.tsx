"use client";

import { CheckCheck } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";

import { Button } from "./button";
import { Separator } from "./separator";

// ─── 配置常量 ────────────────────────────────────────────────────────────────

export type ThemeMode = "light" | "dark" | "system";
export type PrimaryColor = "teal" | "blue" | "indigo" | "purple" | "rose" | "amber" | "green" | "mono";
export type LightColor = "slate" | "gray" | "neutral";
export type DarkColor = "zinc" | "slate" | "neutral" | "stone" | "gray";
export type CardSkin = "bordered" | "shadow";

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
    isMonochrome,
    setMonochrome,
    isDark,
    onReset,
  } = props;

  // `ring` overrides the focus/active ring color when the swatch fill itself is
  // not a single solid color (mono uses a black↔white split, so its ring falls
  // back to a neutral gray).
  const PRIMARY_COLORS: { name: PrimaryColor; label: string; color: string; ring?: string }[] = [
    {
      name: "mono",
      label: t("appearance.colors.mono", "Mono"),
      color:
        "linear-gradient(135deg, var(--token-zinc-900) 0%, var(--token-zinc-900) 50%, var(--token-zinc-100) 50%, var(--token-zinc-100) 100%)",
      ring: "var(--token-zinc-400)",
    },
    { name: "teal", label: t("appearance.colors.teal", "Teal"), color: "var(--color-teal-500)" },
    { name: "blue", label: t("appearance.colors.blue", "Blue"), color: "var(--token-blue-500)" },
    { name: "indigo", label: t("appearance.colors.indigo", "Indigo"), color: "var(--token-indigo-500)" },
    { name: "purple", label: t("appearance.colors.purple", "Purple"), color: "var(--token-purple-500)" },
    { name: "rose", label: t("appearance.colors.rose", "Rose"), color: "var(--token-rose-500)" },
    { name: "amber", label: t("appearance.colors.amber", "Amber"), color: "var(--token-amber-500)" },
    { name: "green", label: t("appearance.colors.green", "Green"), color: "var(--token-green-500)" },
  ];

  // Only two surfaces exist in the real layout: the sidebar (which shares its
  // color with the surrounding frame) and the floating content card. `frame`
  // maps to `--sidebar`, `content` maps to `--background`.
  const LIGHT_COLORS: { name: LightColor; label: string; frame: string; content: string }[] = [
    {
      name: "slate",
      label: t("appearance.lightColors.slate", "Cool"),
      frame: "var(--token-slate-100)",
      content: "var(--token-slate-50)",
    },
    {
      name: "gray",
      label: t("appearance.lightColors.gray", "Neutral"),
      frame: "var(--token-gray-100)",
      content: "var(--token-gray-50)",
    },
    {
      name: "neutral",
      label: t("appearance.lightColors.neutral", "Warm"),
      frame: "var(--token-neutral-100)",
      content: "var(--token-neutral-50)",
    },
  ];

  const DARK_COLORS: { name: DarkColor; label: string; frame: string; content: string }[] = [
    {
      name: "zinc",
      label: t("appearance.darkColors.zinc", "Cool"),
      frame: "var(--token-zinc-800)",
      content: "var(--token-zinc-900)",
    },
    {
      name: "neutral",
      label: t("appearance.darkColors.neutral", "Neutral"),
      frame: "var(--token-neutral-800)",
      content: "var(--token-neutral-900)",
    },
    {
      name: "stone",
      label: t("appearance.darkColors.stone", "Warm"),
      frame: "var(--token-stone-800)",
      content: "var(--token-stone-900)",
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
        <div className="grid grid-cols-7 gap-4">
          {PRIMARY_COLORS.map((c) => (
            <ColorSwatch
              key={c.name}
              color={c.color}
              ring={c.ring}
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
                frame={item.frame}
                content={item.content}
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
                frame={item.frame}
                content={item.content}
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

// Palettes for the theme-mode cards. Values mirror the real layout tokens:
// `frame` = --sidebar (the sidebar shares the frame color), `content` =
// --background (the floating card). Light card is lighter than its frame; dark
// card is darker than its frame — exactly as the tokens resolve.
const LIGHT_PALETTE = { frame: "#e2e8f0", content: "#ffffff", border: "rgba(0,0,0,0.06)" };
const DARK_PALETTE = { frame: "#27272a", content: "#18181b", border: "rgba(255,255,255,0.07)" };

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
            <div className="absolute inset-0">
              <LayoutMiniPreview {...DARK_PALETTE} isDark />
            </div>
            <div className="absolute inset-0" style={{ clipPath: "polygon(0 0, 100% 0, 0 100%)" }}>
              <LayoutMiniPreview {...LIGHT_PALETTE} isDark={false} />
            </div>
          </div>
        ) : mode === "light" ? (
          <LayoutMiniPreview {...LIGHT_PALETTE} isDark={false} />
        ) : (
          <LayoutMiniPreview {...DARK_PALETTE} isDark />
        )}
      </div>
      <span className={cn("text-xs font-medium transition-colors", active && "font-semibold")}>{label}</span>
    </div>
  );
}

/**
 * Miniature of the real application chrome, shared by the theme-mode cards and
 * the light/dark background cards.
 *
 * Mirrors `main-layout.tsx`: a single full-height drill-in sidebar flush to the
 * left — sharing the frame color so the two visually merge — and one floating
 * content card to its right (rounded + bordered, small top/right/bottom gap,
 * left edge flush so its rounded corner reveals the frame). No thin icon rail,
 * no separate sidebar island — those belong to the previous layout.
 */
function LayoutMiniPreview({
  frame,
  content,
  border,
  isDark,
}: {
  frame: string;
  content: string;
  border: string;
  isDark: boolean;
}) {
  const bar = isDark ? "rgba(255,255,255,0.16)" : "rgba(0,0,0,0.13)";
  const barSoft = isDark ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.06)";
  const dot = isDark ? "rgba(255,255,255,0.38)" : "rgba(0,0,0,0.32)";
  return (
    <div className="pointer-events-none flex h-full w-full select-none" style={{ backgroundColor: frame }}>
      {/* Single drill-in sidebar: brand at top, nav items, user avatar pinned
          to the bottom — same color as the frame, no border seam. */}
      <div className="flex h-full w-[20%] shrink-0 flex-col px-1 pt-2 pb-1.5">
        <div className="flex items-center gap-1">
          <div className="size-1 rounded-full" style={{ backgroundColor: dot }} />
          <div className="h-0.5 flex-1 rounded-full" style={{ backgroundColor: bar }} />
        </div>
        <div className="mt-2 flex flex-col gap-1">
          <div className="h-0.5 w-full rounded-full" style={{ backgroundColor: bar }} />
          <div className="h-0.5 w-3/4 rounded-full" style={{ backgroundColor: barSoft }} />
          <div className="h-0.5 w-4/5 rounded-full" style={{ backgroundColor: barSoft }} />
        </div>
        <div className="flex-1" />
        <div className="size-1.5 rounded-full" style={{ backgroundColor: dot }} />
      </div>
      {/* Floating content card: gap on top/right/bottom, flush left. */}
      <div className="flex flex-1 py-1 pr-1">
        <div
          className="flex flex-1 flex-col gap-1 rounded-sm p-2"
          style={{ backgroundColor: content, border: `1px solid ${border}` }}
        >
          <div className="h-1 w-1/2 rounded-full" style={{ backgroundColor: bar }} />
          <div className="h-0.5 w-3/4 rounded-full" style={{ backgroundColor: barSoft }} />
          <div className="flex-1" />
          <div className="h-2.5 w-full rounded" style={{ backgroundColor: barSoft }} />
        </div>
      </div>
    </div>
  );
}

function ColorSwatch({
  color,
  ring,
  active,
  onClick,
  label,
}: {
  color: string;
  ring?: string;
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
        style={{ background: color, "--tw-ring-color": ring ?? color } as React.CSSProperties}
      >
        {active && <CheckCheck className="h-5 w-5 text-white drop-shadow-md" />}
      </div>
      <span
        className={cn(
          "text-2xs font-medium transition-colors",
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
  frame,
  content,
  isDark,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  frame: string;
  content: string;
  isDark: boolean;
}) {
  return (
    <div
      className={cn(
        "cursor-pointer space-y-2 rounded-lg border-2 p-1 transition-all",
        active ? "border-primary bg-primary/5" : "hover:bg-secondary/50 border-transparent",
      )}
      onClick={onClick}
    >
      <div className="h-20 w-full overflow-hidden rounded-md shadow-sm">
        <LayoutMiniPreview
          frame={frame}
          content={content}
          border={isDark ? "rgba(255,255,255,0.07)" : "rgba(0,0,0,0.06)"}
          isDark={isDark}
        />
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
