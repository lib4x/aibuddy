import { useMemo, useState } from "react";
import { ArrowRight, CheckCircle2, Layers3, Plus, ShieldCheck } from "lucide-react";
import { motion } from "motion/react";
import { useTranslation } from "react-i18next";

import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { useRouter } from "@/context/router-context";
import { TeamDag, type DagNode } from "@/tools/components/team-dag";

import { CreateChannelDialog } from "./components/create-channel-dialog";

const noop = () => {};

// Polished gradient+glyph avatars for the static showcase roles — self-contained
// data-URI SVGs (opaque, so they fully cover AgentAvatar's ink backing). Each role
// gets a distinct hue so the three specialists read as a real, differentiated team.
function avatarUri(from: string, to: string, glyph: string): string {
  const svg =
    `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 40 40'>` +
    `<defs><linearGradient id='g' x1='0' y1='0' x2='1' y2='1'>` +
    `<stop offset='0' stop-color='${from}'/><stop offset='1' stop-color='${to}'/></linearGradient></defs>` +
    `<rect width='40' height='40' fill='url(#g)'/>` +
    `<g fill='none' stroke='white' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'>${glyph}</g>` +
    `</svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

const SHOWCASE_AVATARS = new Map<string, string>([
  ["researcher", avatarUri("#3b82f6", "#6366f1", "<circle cx='18' cy='18' r='6'/><path d='M22.5 22.5 27 27'/>")],
  ["analyst", avatarUri("#f59e0b", "#f97316", "<path d='M14 27V19M20 27V13M26 27V22'/>")],
  [
    "lead",
    avatarUri("#8b5cf6", "#d946ef", "<path d='M20 12l1.9 4.4 4.4 1.6-4.4 1.6L20 24l-1.9-4.4L13.7 18l4.4-1.6z'/>"),
  ],
]);

// Member avatars for the recommended-team stacks — reuse the DAG's gradient+glyph
// tiles (search / chart / pen / spark). Small and bold, so a stack of three reads as
// a cross-functional crew even at 28px (a detailed face would just smudge that small).
const AV_RESEARCH = avatarUri("#3b82f6", "#6366f1", "<circle cx='18' cy='18' r='6'/><path d='M22.5 22.5 27 27'/>");
const AV_DATA = avatarUri("#f59e0b", "#f97316", "<path d='M14 27V19M20 27V13M26 27V22'/>");
const AV_WRITE = avatarUri("#10b981", "#059669", "<path d='M24 10 l6 6 -13 13 -7 1 1 -7 z'/>");
const AV_LEAD = avatarUri(
  "#8b5cf6",
  "#d946ef",
  "<path d='M20 12l1.9 4.4 4.4 1.6-4.4 1.6L20 24l-1.9-4.4L13.7 18l4.4-1.6z'/>",
);

// The chats homepage is a TEAM-BUILDING surface. There is no direct-message concept
// anymore — a "team" is a channel of multiple agents that a lead coordinates. Everything
// here is static onboarding; the only live action is "build a team" → the create-channel
// dialog. Real conversations are listed in the sidebar, not here.

// Static recommended TEAMS — pre-composed crews you spin up in one click (which creates
// the multi-agent channel and starts work). Copy (name / meta / desc) lives in i18n
// (chat.landing.teams.*); only the member roster lives here — presentation, not content.
// The cards are deliberately neutral (no per-team tint): hue is carried solely by the
// member avatars, and the single theme `primary` is the only accent — matching the DAG's
// "neutral chrome + one primary emphasis" grammar so the whole surface reads unified.
interface TeamCard {
  key: string;
  /** The crew — member avatar data-URIs rendered as an overlapping stack. */
  members: string[];
}

const TEAMS: TeamCard[] = [
  { key: "research", members: [AV_RESEARCH, AV_DATA, AV_WRITE] },
  { key: "data", members: [AV_DATA, AV_LEAD, AV_RESEARCH] },
  { key: "content", members: [AV_WRITE, AV_LEAD, AV_RESEARCH] },
];

export function ChatLandingPage() {
  const { t } = useTranslation("chat");
  const { navigate } = useRouter();
  // Channels (agent teams) now work on both web and desktop.
  const channelsEnabled = true;
  const [createOpen, setCreateOpen] = useState(false);

  // Static team-plan showcase, rendered through the real TeamDag so the hero uses the
  // exact same node-card + wave-DAG grammar as a live team run: two specialists in parallel
  // → a lead consolidates. Mirrors the subtitle's "拆解 → 并行 → 汇总交付".
  //
  // Deliberately a MID-RUN snapshot, not an all-"done" plan: one done + one working + one
  // queued. This gives the graph a primary-accented focal node (the working card carries
  // the theme hue + heartbeat), a live-vs-faint edge contrast, and — crucially — keeps most
  // cards opaque (done is the only translucent `opacity-70` state), so the blueprint grid
  // behind them doesn't bleed through. An all-done plan reads greyed-out and flimsy and
  // contradicts the subtitle's "并行推进".
  const showcase = useMemo<DagNode[]>(() => {
    const r = t("landing.showcase.t1name");
    const a = t("landing.showcase.t2name");
    return [
      {
        id: "t1",
        name: r,
        agentType: "researcher",
        title: t("landing.showcase.t1title"),
        status: "done",
        stepCount: 12,
      },
      {
        id: "t2",
        name: a,
        agentType: "analyst",
        title: t("landing.showcase.t2title"),
        status: "working",
        stepCount: 8,
      },
      {
        id: "t3",
        name: t("landing.showcase.t3name"),
        agentType: "lead",
        title: t("landing.showcase.t3title"),
        dependsOn: [r, a],
        status: "idle",
      },
    ];
  }, [t]);

  // Every "build / join a team" affordance resolves to the same action: open
  // the create-channel dialog. A team IS a multi-agent channel.
  const handleBuild = () => {
    if (channelsEnabled) setCreateOpen(true);
    else navigate("/admin/agents");
  };

  return (
    <div className="relative flex flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        right={
          channelsEnabled ? (
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              title={t("landing.createChannel")}
              aria-label={t("landing.createChannel")}
              className="text-muted-foreground hover:bg-muted hover:text-foreground flex size-8 cursor-pointer items-center justify-center rounded-md transition-colors"
            >
              <Plus className="size-5" />
            </button>
          ) : undefined
        }
      />

      <div className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-5 pt-2 pb-3 sm:px-6">
        <motion.div
          className="flex w-full max-w-3xl flex-col gap-4"
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, ease: "easeOut" }}
        >
          {/* ── Hero: product value + live team-plan showcase ─────────────── */}
          <section className="flex flex-col items-center gap-3.5 text-center">
            <div className="flex max-w-3xl flex-col items-center gap-2">
              <h1 className="font-heading text-foreground max-w-2xl text-3xl leading-tight font-bold tracking-tight text-balance sm:text-4xl">
                {t("landing.buildTeam.title")}
              </h1>
              <p className="text-muted-foreground max-w-2xl text-sm leading-relaxed text-pretty">
                {t("landing.buildTeam.subtitle")}
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={handleBuild}
                className="bg-foreground text-background hover:bg-foreground/90 focus-visible:ring-ring inline-flex cursor-pointer items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none"
              >
                <Plus className="size-4" />
                {t("landing.buildTeam.add")}
              </button>
              <button
                type="button"
                onClick={() => navigate("/teams/experts")}
                className="text-muted-foreground hover:text-foreground group inline-flex cursor-pointer items-center gap-1.5 px-2 py-2 text-sm font-medium transition-colors"
              >
                {t("landing.buildTeam.learn")}
                <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden />
              </button>
            </div>

            {/* Live team-plan showcase. Depth is theme-adaptive by construction:
                — surface is a top-lit gradient (from-muted → to-muted, lighter at top);
                — the shadow stacks a soft drop (below) with an inset top highlight, and
                  swaps ratios in dark (deeper drop, fainter highlight) so the panel reads
                  "raised" under both a light-from-above (light) and a glow-from-above
                  (dark) mental model. All hues are tokens (`muted`/`border`/`primary`), so
                  light/dark come for free — no per-theme branching. A one-time mount reveal
                  lets the diagram "arrive" a beat after the hero copy. */}
            <motion.div
              className="from-muted/45 to-muted/15 border-border/70 relative w-full max-w-3xl overflow-hidden rounded-xl border bg-gradient-to-b px-3 pt-3 pb-2.5 shadow-[0_1px_3px_0_rgb(0_0_0_/_0.06),inset_0_1px_0_0_rgb(255_255_255_/_0.55)] dark:shadow-[0_2px_10px_-2px_rgb(0_0_0_/_0.5),inset_0_1px_0_0_rgb(255_255_255_/_0.06)]"
              aria-label={t("landing.showcase.label")}
              initial={{ opacity: 0, y: 12, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{ duration: 0.5, ease: "easeOut", delay: 0.15 }}
            >
              {/* Blueprint dot-grid canvas — a diagram sits on a workspace, not floating on
                  a flat card. `--color-border` adapts per theme; a radial mask concentrates
                  the dots behind the graph and fades them at the panel edges so it reads as
                  intentional texture, not a hard tile. */}
              <div
                aria-hidden
                className="pointer-events-none absolute inset-0 [background-image:radial-gradient(var(--color-border)_1px,transparent_1px)] [mask-image:radial-gradient(ellipse_at_center,black_35%,transparent_100%)] [background-size:16px_16px] opacity-60"
              />

              <div className="relative">
                <div className="border-border/70 bg-background/85 mb-2 flex items-center justify-between rounded-lg border px-3 py-1.5">
                  <div className="flex min-w-0 items-center gap-2">
                    <Layers3 className="text-primary size-4 shrink-0" aria-hidden />
                    <span className="text-foreground truncate text-sm font-semibold">
                      {t("landing.showcase.title")}
                    </span>
                  </div>
                  <span className="text-muted-foreground hidden text-xs sm:inline">{t("landing.showcase.badge")}</span>
                </div>

                <div className="pointer-events-none min-h-[198px] select-none" aria-hidden>
                  <TeamDag nodes={showcase} avatarBySlug={SHOWCASE_AVATARS} canDrill={false} onSelect={noop} />
                </div>

                <div className="border-border/70 bg-background/80 mt-2 grid grid-cols-1 gap-1.5 rounded-lg border p-1.5 sm:grid-cols-3">
                  {["plan", "parallel", "handoff"].map((key) => (
                    <div key={key} className="flex min-w-0 items-center gap-2 px-1.5 py-1">
                      <CheckCircle2 className="text-primary size-4 shrink-0" aria-hidden />
                      <span className="text-muted-foreground truncate text-xs">
                        {t(`landing.showcase.metrics.${key}`)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </motion.div>
          </section>

          {/* ── Recommended teams (static) ───────────────────────────────── */}
          <section className="flex flex-col gap-3">
            <div className="flex items-baseline justify-between">
              <h2 className="text-foreground text-sm font-semibold">{t("landing.recommended.title")}</h2>
              <span className="text-muted-foreground/70 text-xs">{t("landing.recommended.hint")}</span>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {TEAMS.map((team) => (
                <div
                  key={team.key}
                  className="group surface-elevated bg-card flex flex-col overflow-hidden rounded-xl transition-transform hover:-translate-y-0.5"
                >
                  <div className="flex flex-1 flex-col gap-2.5 p-3">
                    <div className="flex items-center gap-3">
                      <div className="flex -space-x-2">
                        {team.members.map((src, i) => (
                          <img key={i} src={src} alt="" aria-hidden className="ring-card size-6 rounded-sm ring-2" />
                        ))}
                      </div>
                      <div className="flex min-w-0 flex-col">
                        <span className="text-foreground truncate text-sm font-semibold">
                          {t(`landing.teams.${team.key}.name`)}
                        </span>
                        <span className="text-muted-foreground flex items-center gap-1.5 text-xs">
                          <span className="size-1.5 rounded-full bg-emerald-500" aria-hidden />
                          {t(`landing.teams.${team.key}.meta`)}
                        </span>
                      </div>
                    </div>
                    <p className="text-muted-foreground line-clamp-1 text-xs leading-snug">
                      {t(`landing.teams.${team.key}.desc`)}
                    </p>

                    <button
                      type="button"
                      onClick={handleBuild}
                      className="text-primary hover:text-primary/80 focus-visible:ring-ring mt-auto inline-flex w-fit cursor-pointer items-center gap-1.5 rounded-md py-1 text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none"
                    >
                      {t("landing.recommended.action")}
                      <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </motion.div>

        {/* Trust footer — a page-level reassurance pinned to the bottom of the scroll
            area (mt-auto claims the slack on short viewports, pt-6 keeps a gap once the
            content grows tall enough to scroll). Mirrors the task landing's footer. */}
        <div className="text-muted-foreground/75 mt-auto flex items-center justify-center gap-1.5 pt-6 text-xs">
          <ShieldCheck className="size-3.5 text-emerald-500" aria-hidden />
          {t("landing.privacyNote")}
        </div>
      </div>

      {channelsEnabled && <CreateChannelDialog open={createOpen} onOpenChange={setCreateOpen} />}
    </div>
  );
}
