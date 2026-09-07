import { Puzzle } from "lucide-react";
import { useTranslation } from "react-i18next";

// Placeholder list — swap this block for real plugin-usage data once the backend lands.
const TOP_PLUGINS = [
  { id: "aibuddy-content-authoring", name: "$aibuddy-content-authoring", runs: 7 },
  { id: "browser", name: "@browser", runs: 3 },
  { id: "visualize", name: "@visualize", runs: 2 },
  { id: "openai-docs", name: "$openai-docs", runs: 2 },
  { id: "ai-scene-card", name: "$ai-scene-card", runs: 1 },
];

/** Top plugins panel: most-run plugins with their run counts. */
export function ProfilePlugins() {
  const { t } = useTranslation("settings");

  return (
    <div className="card rounded-xl">
      <div className="border-b px-5 py-2.5">
        <p className="text-sm font-semibold">{t("profile.plugins.title", "Top plugins")}</p>
      </div>
      <div className="divide-y px-5 py-2">
        {TOP_PLUGINS.map((p) => (
          <div key={p.id} className="flex items-center gap-3 py-2 first:pt-0 last:pb-0">
            <div className="bg-muted flex size-8 shrink-0 items-center justify-center rounded-md">
              <Puzzle className="text-muted-foreground size-4" />
            </div>
            <p className="min-w-0 flex-1 truncate text-sm">{p.name}</p>
            <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
              {t("profile.plugins.runs", { count: p.runs })}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
