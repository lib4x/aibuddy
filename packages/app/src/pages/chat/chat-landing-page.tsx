import { useMemo, useState } from "react";
import { Icon } from "@iconify/react";
import type { TFunction } from "i18next";
import { ArrowUpRight, Hash, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ChatConversation } from "@zapvol/common";

import { cn } from "@/lib/utils";
import { AgentAvatar } from "@/components/agent-avatar";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { usePlatform } from "@/context/platform-context";
import { useRouter } from "@/context/router-context";
import { useAgentList } from "@/hooks/queries/use-agent";
import { useChatList, useCreateChat } from "@/hooks/queries/use-chat";
import { useSession } from "@/hooks/use-auth";

import { CreateChannelDialog } from "./components/create-channel-dialog";

// The chats homepage is the BRIDGE — an instrument console for the operator's
// AI crew, not a conversation directory (that's the sidebar). Design language:
// a console "stage" with depth, monospaced telemetry labels paired with a sans
// display greeting, crew "stations" you deploy, and one restrained live pulse.
const JUMP_BACK_LIMIT = 3;

function getGreetingKey() {
  const hour = new Date().getHours();
  if (hour < 12) return "landing.greetingMorning";
  if (hour < 18) return "landing.greetingAfternoon";
  return "landing.greetingEvening";
}

function formatRelative(dateStr: string | null, t: TFunction): string {
  if (!dateStr) return "";
  const diffMs = Date.now() - new Date(dateStr).getTime();
  const min = Math.floor(diffMs / 60_000);
  if (min < 1) return t("landing.time.justNow");
  if (min < 60) return t("landing.time.minute", { n: min });
  const h = Math.floor(min / 60);
  if (h < 24) return t("landing.time.hour", { n: h });
  const d = Math.floor(h / 24);
  if (d === 1) return t("landing.time.yesterday");
  if (d < 7) return t("landing.time.day", { n: d });
  return new Date(dateStr).toLocaleDateString([], { month: "short", day: "numeric" });
}

// Live indicator — one restrained pulse. The console is "on", not a disco.
function LivePulse({ className }: { className?: string }) {
  return (
    <span className={cn("relative flex size-1.5", className)}>
      <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-500/70" />
      <span className="relative inline-flex size-1.5 rounded-full bg-emerald-500" />
    </span>
  );
}

// Hairline corner brackets — the HUD tick that frames the console stage.
function CornerTicks() {
  const base = "border-border/70 pointer-events-none absolute size-3.5";
  return (
    <>
      <span className={cn(base, "top-3 left-3 border-t border-l")} aria-hidden />
      <span className={cn(base, "top-3 right-3 border-t border-r")} aria-hidden />
      <span className={cn(base, "bottom-3 left-3 border-b border-l")} aria-hidden />
      <span className={cn(base, "right-3 bottom-3 border-r border-b")} aria-hidden />
    </>
  );
}

export function ChatLandingPage() {
  const { t } = useTranslation("chat");
  const { navigate } = useRouter();
  const platform = usePlatform();
  const channelsEnabled = platform === "web";
  const { data: user } = useSession();
  const { data: agents = [] } = useAgentList();
  const { data: chatList = [] } = useChatList();
  const createChat = useCreateChat();

  const [loadingAgent, setLoadingAgent] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  const team = useMemo(() => agents.filter((a) => a.isActive), [agents]);

  const jumpBack = useMemo<ChatConversation[]>(
    () =>
      [...chatList]
        .filter((c) => !c.isArchived && c.lastMessageAt)
        .sort((a, b) => (b.lastMessageAt ?? "").localeCompare(a.lastMessageAt ?? ""))
        .slice(0, JUMP_BACK_LIMIT),
    [chatList],
  );

  const greetingName = user?.name?.split(" ")[0] ?? user?.username ?? t("landing.greetingFallbackName");

  const handleStart = async (agentSlug: string) => {
    if (loadingAgent) return;
    setLoadingAgent(agentSlug);
    try {
      const conversationId = await createChat.mutateAsync({ agentId: agentSlug });
      navigate(`/chats/${conversationId}`);
    } catch {
      setLoadingAgent(null);
    }
  };

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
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

      <div className="relative flex flex-1 flex-col items-center overflow-y-auto px-6 py-10">
        {/* Atmospheric backdrop — eases in below the pale header. */}
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          <div className="bg-primary/5 absolute top-24 left-1/2 size-[44rem] -translate-x-1/2 rounded-full blur-3xl" />
          <div className="from-background absolute inset-x-0 top-0 h-28 bg-gradient-to-b to-transparent" />
        </div>

        <div className="relative z-10 flex w-full max-w-3xl flex-col gap-10">
          {/* ── Console stage: the bridge viewport ──────────────────────────
              Depth (gradient + border + inner glow), HUD corner ticks, a mono
              telemetry eyebrow, the greeting at display scale, and a directive. */}
          <section className="border-border/60 from-card/70 to-card/20 relative overflow-hidden rounded-3xl border bg-gradient-to-b px-7 py-8 backdrop-blur-sm sm:px-10 sm:py-10">
            <div className="bg-primary/15 pointer-events-none absolute -top-16 -right-10 size-56 rounded-full blur-3xl" />
            <CornerTicks />

            <div className="relative flex flex-col">
              <div className="text-muted-foreground flex items-center gap-2 font-mono text-xs tracking-wider uppercase">
                <LivePulse />
                <span>{t("landing.crewStatus", { n: team.length })}</span>
              </div>

              <h2 className="text-foreground mt-4 text-4xl font-semibold tracking-tight text-balance sm:text-5xl">
                {t(getGreetingKey(), { name: greetingName })}
              </h2>
              <p className="text-muted-foreground mt-3 text-sm sm:text-base">{t("landing.directive")}</p>
            </div>
          </section>

          {/* ── Crew stations: deploy a specialist ──────────────────────────── */}
          {team.length > 0 && (
            <section>
              <p className="text-muted-foreground mb-3 font-mono text-xs tracking-wider uppercase">
                {t("landing.specialists")}
              </p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {team.map((agent) => {
                  const isLoading = loadingAgent === agent.slug;
                  return (
                    <button
                      key={agent.id}
                      type="button"
                      onClick={() => void handleStart(agent.slug)}
                      disabled={loadingAgent !== null}
                      className={cn(
                        "group border-border/60 bg-card/40 relative flex items-center gap-3.5 overflow-hidden rounded-2xl border p-4 text-left backdrop-blur-sm transition-all duration-200",
                        "hover:border-primary/40 hover:-translate-y-0.5",
                        "focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none",
                        isLoading && "opacity-70",
                        loadingAgent !== null && !isLoading && "pointer-events-none opacity-50",
                      )}
                    >
                      <span
                        className="bg-primary/25 pointer-events-none absolute -top-8 -right-8 size-24 rounded-full opacity-0 blur-2xl transition-opacity duration-300 group-hover:opacity-100"
                        aria-hidden
                      />
                      {isLoading ? (
                        <div className="bg-primary/15 flex size-10 shrink-0 items-center justify-center rounded-full">
                          <Icon icon="mdi:loading" className="text-primary size-5 animate-spin" />
                        </div>
                      ) : (
                        <div className="relative shrink-0">
                          <AgentAvatar size="lg" shape="square" name={agent.name} avatar={agent.avatar} />
                          <span className="border-card absolute right-0 bottom-0 flex size-3 items-center justify-center rounded-full border-2">
                            <span className="size-1.5 rounded-full bg-emerald-500" />
                          </span>
                        </div>
                      )}
                      <div className="relative flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="text-foreground truncate text-sm font-semibold">{agent.name}</span>
                        {agent.description && (
                          <span className="text-muted-foreground truncate text-xs">{agent.description}</span>
                        )}
                      </div>
                      {/* Mono status crossfades to a deploy affordance on hover.
                          Grid-stacked in one cell → container sizes to the wider
                          label, so the swap never reflows or flickers. */}
                      <span className="grid shrink-0 justify-items-end font-mono text-xs tracking-wider uppercase [&>*]:col-start-1 [&>*]:row-start-1">
                        <span className="text-muted-foreground/70 transition-opacity duration-200 group-hover:opacity-0">
                          {t("landing.ready")}
                        </span>
                        <span className="text-primary flex items-center gap-1 opacity-0 transition-opacity duration-200 group-hover:opacity-100">
                          {t("landing.deploy")}
                          <ArrowUpRight className="size-3.5" />
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* ── Jump back in — light shortcut, mono timestamps for the instrument feel ── */}
          {jumpBack.length > 0 && (
            <section>
              <p className="text-muted-foreground mb-3 font-mono text-xs tracking-wider uppercase">
                {t("landing.jumpBack")}
              </p>
              <ul className="flex flex-col">
                {jumpBack.map((chat) => {
                  const isChannel = chat.type === "channel";
                  const displayName = chat.name ?? (isChannel ? `#${chat.slug}` : (chat.otherMember?.name ?? "Chat"));
                  return (
                    <li key={chat.id}>
                      <button
                        type="button"
                        onClick={() => navigate(`/chats/${chat.id}`)}
                        className="hover:bg-muted/50 -mx-2 flex w-[calc(100%+1rem)] items-center gap-3 rounded-md px-2 py-2 text-left transition-colors"
                      >
                        {isChannel ? (
                          <div className="bg-muted text-muted-foreground flex size-8 shrink-0 items-center justify-center rounded-md">
                            <Hash className="size-4" />
                          </div>
                        ) : (
                          <AgentAvatar
                            size="default"
                            name={displayName}
                            avatar={chat.avatar ?? chat.otherMember?.avatar ?? null}
                            flat
                          />
                        )}
                        <div className="flex min-w-0 flex-1 flex-col">
                          <span className="text-foreground truncate text-sm font-medium">{displayName}</span>
                          {chat.lastMessageContent && (
                            <span className="text-muted-foreground truncate text-xs">{chat.lastMessageContent}</span>
                          )}
                        </div>
                        <span className="text-muted-foreground shrink-0 font-mono text-xs tabular-nums">
                          {formatRelative(chat.lastMessageAt, t)}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </div>
      </div>

      {channelsEnabled && <CreateChannelDialog open={createOpen} onOpenChange={setCreateOpen} />}
    </div>
  );
}
