import { useTranslation } from "react-i18next";

// Placeholder metrics — swap this block for real usage stats once the backend lands.
const MOCK = {
  skillsExplored: 6,
  skillsTotal: 16,
  chatsTotal: 146,
};

/** Label→value row. */
function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-4 py-2.5 first:pt-0 last:pb-0">
      <span className="text-muted-foreground min-w-0 text-sm">{label}</span>
      <span className="shrink-0 text-right text-sm font-medium whitespace-nowrap">{value}</span>
    </div>
  );
}

/** Activity insights panel: fast mode, reasoning effort, skills, chats. */
export function ProfileInsights() {
  const { t } = useTranslation("settings");

  const rows = [
    { label: t("profile.insights.fastMode", "Fast mode"), value: t("profile.insights.fastModeValue", "Not used") },
    {
      label: t("profile.insights.topEffort", "Most-used reasoning effort"),
      value: t("profile.insights.topEffortValue", "Medium · 65%"),
    },
    { label: t("profile.insights.skillsExplored", "Skills explored"), value: String(MOCK.skillsExplored) },
    { label: t("profile.insights.skillsTotal", "Skills used"), value: String(MOCK.skillsTotal) },
    { label: t("profile.insights.chatsTotal", "Total chats"), value: String(MOCK.chatsTotal) },
  ];

  return (
    <div className="card rounded-xl">
      <div className="border-b px-5 py-2.5">
        <p className="text-sm font-semibold">{t("profile.insights.title", "Activity insights")}</p>
      </div>
      <div className="divide-y px-5 py-2">
        {rows.map((row) => (
          <InfoRow key={row.label} label={row.label} value={row.value} />
        ))}
      </div>
    </div>
  );
}
