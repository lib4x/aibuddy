import { useMemo, useState } from "react";
import { ArrowRight, Plus, ShieldCheck } from "lucide-react";
import { motion } from "motion/react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { usePlatform } from "@/context/platform-context";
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
  ["lead", avatarUri("#8b5cf6", "#d946ef", "<path d='M20 12l1.9 4.4 4.4 1.6-4.4 1.6L20 24l-1.9-4.4L13.7 18l4.4-1.6z'/>")],
]);

// Member avatars for the recommended-team stacks — reuse the DAG's gradient+glyph
// tiles (search / chart / pen / spark). Small and bold, so a stack of three reads as
// a cross-functional crew even at 28px (a detailed face would just smudge that small).
const AV_RESEARCH = avatarUri("#3b82f6", "#6366f1", "<circle cx='18' cy='18' r='6'/><path d='M22.5 22.5 27 27'/>");
const AV_DATA = avatarUri("#f59e0b", "#f97316", "<path d='M14 27V19M20 27V13M26 27V22'/>");
const AV_WRITE = avatarUri("#10b981", "#059669", "<path d='M24 10 l6 6 -13 13 -7 1 1 -7 z'/>");
const AV_LEAD = avatarUri("#8b5cf6", "#d946ef", "<path d='M20 12l1.9 4.4 4.4 1.6-4.4 1.6L20 24l-1.9-4.4L13.7 18l4.4-1.6z'/>");

// The chats homepage is a TEAM-BUILDING surface. There is no direct-message concept
// anymore — a "team" is a channel of multiple agents that a lead coordinates. Everything
// here is static onboarding; the only live action is "build a team" → the create-channel
// dialog. Real conversations are listed in the sidebar, not here.

// Static recommended TEAMS — pre-composed crews you spin up in one click (which creates
// the multi-agent channel and starts work). Copy (name / meta / desc) lives in i18n
// (chat.landing.teams.*); the member roster + per-team hue live here — presentation, not
// content. Full class strings only — Tailwind can't interpolate.
interface TeamCard {
  key: string;
  /** The crew — member avatar data-URIs rendered as an overlapping stack. */
  members: string[];
  /** Card body tint — the per-team accent hue. */
  tintClassName: string;
  /**
   * Secondary CTA: a SOFT hue pill (tint fill + hue text). Deliberately lighter than
   * the hero's solid-ink primary button — hierarchy comes from soft-vs-solid AND
   * hue-vs-ink. Hover only deepens the tint a step; it never floods to a solid color.
   */
  btnClassName: string;
}

const TEAMS: TeamCard[] = [
  {
    key: "research",
    members: [AV_RESEARCH, AV_DATA, AV_WRITE],
    tintClassName: "bg-blue-500/5",
    btnClassName: "bg-blue-500/10 text-blue-600 hover:bg-blue-500/20 dark:text-blue-400",
  },
  {
    key: "data",
    members: [AV_DATA, AV_LEAD, AV_RESEARCH],
    tintClassName: "bg-amber-500/5",
    btnClassName: "bg-amber-500/10 text-amber-600 hover:bg-amber-500/20 dark:text-amber-400",
  },
  {
    key: "content",
    members: [AV_WRITE, AV_LEAD, AV_RESEARCH],
    tintClassName: "bg-emerald-500/5",
    btnClassName: "bg-emerald-500/10 text-emerald-600 hover:bg-emerald-500/20 dark:text-emerald-400",
  },
];

export function ChatLandingPage() {
  const { t } = useTranslation("chat");
  const { navigate } = useRouter();
  const platform = usePlatform();
  const channelsEnabled = platform === "web";
  const [createOpen, setCreateOpen] = useState(false);

  // Static team-plan showcase, rendered through the real TeamDag so the hero
  // uses the exact same node-card + wave-DAG grammar as a live team run: two
  // researchers in parallel → a lead consolidates. Mirrors the subtitle's
  // "拆解 → 并行 → 汇总交付". All done; no drill.
  const showcase = useMemo<DagNode[]>(() => {
    const r = t("landing.showcase.t1name");
    const a = t("landing.showcase.t2name");
    return [
      { id: "t1", name: r, agentType: "researcher", title: t("landing.showcase.t1title"), status: "done", stepCount: 12 },
      { id: "t2", name: a, agentType: "analyst", title: t("landing.showcase.t2title"), status: "done", stepCount: 8 },
      {
        id: "t3",
        name: t("landing.showcase.t3name"),
        agentType: "lead",
        title: t("landing.showcase.t3title"),
        dependsOn: [r, a],
        status: "done",
        stepCount: 6,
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

      <div className="flex flex-1 flex-col items-center overflow-y-auto px-6 py-8">
        <motion.div
          className="my-auto flex w-full max-w-4xl flex-col gap-8"
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, ease: "easeOut" }}
        >
          {/* ── Hero: build your AI team (open, not boxed) ───────────────── */}
          <div className="flex flex-col items-center gap-6">
            <div className="pointer-events-none w-full max-w-xl select-none" aria-hidden>
              <TeamDag nodes={showcase} avatarBySlug={SHOWCASE_AVATARS} canDrill={false} onSelect={noop} />
            </div>

            <div className="flex flex-col items-center gap-3">
              <h1 className="font-prose text-foreground text-center text-3xl font-bold tracking-tight text-balance sm:text-4xl">
                {t("landing.buildTeam.title")}
              </h1>
              <p className="text-muted-foreground max-w-3xl text-center text-sm leading-relaxed text-pretty sm:text-base">
                {t("landing.buildTeam.subtitle")}
              </p>
            </div>

            <div className="mt-1 flex items-center gap-5">
              <button
                type="button"
                onClick={handleBuild}
                className="bg-primary text-primary-foreground hover:bg-primary/90 focus-visible:ring-ring inline-flex cursor-pointer items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium shadow-sm transition-colors focus-visible:ring-2 focus-visible:outline-none"
              >
                <Plus className="size-4" />
                {t("landing.buildTeam.add")}
              </button>
              <button
                type="button"
                onClick={() => navigate("/teams/experts")}
                className="text-muted-foreground hover:text-foreground group inline-flex cursor-pointer items-center gap-1 text-sm transition-colors"
              >
                {t("landing.buildTeam.learn")}
                <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden />
              </button>
            </div>
          </div>

          {/* ── Recommended teams (static) ───────────────────────────────── */}
          <section className="flex flex-col gap-4">
            <div className="flex items-baseline justify-between">
              <h2 className="text-foreground text-sm font-semibold">{t("landing.recommended.title")}</h2>
              <span className="text-muted-foreground/70 text-xs">{t("landing.recommended.hint")}</span>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              {TEAMS.map((team) => (
                <div
                  key={team.key}
                  // surface-elevated → border OR shadow per the global `data-card-skin`
                  // appearance setting; don't hardcode ring/shadow or it ignores the toggle.
                  className="group surface-elevated bg-card flex flex-col overflow-hidden rounded-2xl transition-transform hover:-translate-y-0.5"
                >
                  {/* Body: crew stack + team name + one-line remit + the CTA, on a
                      per-team tint. The CTA is a contained ink pill (uniform across
                      teams — matches the hero's primary button + the app's mono theme);
                      hue stays an accent in the avatars and the tint only. */}
                  <div className={cn("flex flex-1 flex-col gap-3 p-4", team.tintClassName)}>
                    <div className="flex items-center gap-3">
                      <div className="flex -space-x-2">
                        {team.members.map((src, i) => (
                          <img
                            key={i}
                            src={src}
                            alt=""
                            aria-hidden
                            className="ring-card size-7 rounded-md ring-2"
                          />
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
                    <p className="text-muted-foreground line-clamp-2 text-xs leading-snug">
                      {t(`landing.teams.${team.key}.desc`)}
                    </p>

                    {/* One click → create the multi-agent channel and start working.
                        Secondary weight: a soft hue pill (lighter than the hero's solid-ink
                        primary); hover only deepens the tint a step. mt-auto pins it to the
                        bottom so cards stay aligned. */}
                    <button
                      type="button"
                      onClick={handleBuild}
                      className={cn(
                        "focus-visible:ring-ring mt-auto flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg py-2.5 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none",
                        team.btnClassName,
                      )}
                    >
                      {t("landing.recommended.action")}
                      <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" aria-hidden />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* ── Enterprise-protection declaration ────────────────────────── */}
          <div className="text-muted-foreground/70 flex items-center justify-center gap-1.5 text-xs">
            <ShieldCheck className="size-3.5" aria-hidden />
            {t("landing.privacyNote")}
          </div>
        </motion.div>
      </div>

      {channelsEnabled && <CreateChannelDialog open={createOpen} onOpenChange={setCreateOpen} />}
    </div>
  );
}
