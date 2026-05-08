import { useMemo, useState } from "react";
import { Icon } from "@iconify/react";
import { ArrowRight, Hash, Plus } from "lucide-react";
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

const RECENT_LIMIT = 5;
const SUGGESTED_AGENT_LIMIT = 6;

function getGreetingKey() {
  const hour = new Date().getHours();
  if (hour < 12) return "landing.greetingMorning";
  if (hour < 18) return "landing.greetingAfternoon";
  return "landing.greetingEvening";
}

function formatRelative(dateStr: string | null): string {
  if (!dateStr) return "";
  const diffMs = Date.now() - new Date(dateStr).getTime();
  const min = Math.floor(diffMs / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min}m`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}h`;
  const d = Math.floor(h / 24);
  if (d === 1) return "yesterday";
  if (d < 7) return `${d}d`;
  return new Date(dateStr).toLocaleDateString([], { month: "short", day: "numeric" });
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

  const recentChats = useMemo<ChatConversation[]>(
    () =>
      [...chatList]
        .filter((c) => !c.isArchived && c.lastMessageAt)
        .sort((a, b) => (b.lastMessageAt ?? "").localeCompare(a.lastMessageAt ?? ""))
        .slice(0, RECENT_LIMIT),
    [chatList],
  );

  const suggestedAgents = useMemo(() => agents.filter((a) => a.isActive).slice(0, SUGGESTED_AGENT_LIMIT), [agents]);

  const greetingName = user?.name?.split(" ")[0] ?? user?.username ?? "there";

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
      <NavPanelHeader />

      <div className="flex flex-1 flex-col items-center overflow-y-auto px-6 py-12">
        <div className="flex w-full max-w-2xl flex-col">
          {/* Greeting — visual focal point */}
          <div className="mb-10">
            <h2 className="text-foreground text-3xl font-semibold tracking-tight">
              {t(getGreetingKey(), { name: greetingName })}
            </h2>
            <p className="text-muted-foreground mt-2 text-sm">{t("landing.greetingHint")}</p>
          </div>

          {/* Primary CTA — accent-tinted, single focused action */}
          {channelsEnabled && (
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="group from-primary/10 to-primary/5 hover:from-primary/15 hover:to-primary/10 mb-12 flex items-center gap-4 rounded-xl border bg-gradient-to-br p-5 text-left transition-colors"
            >
              <div className="bg-primary text-primary-foreground flex size-10 shrink-0 items-center justify-center rounded-md shadow-sm">
                <Plus className="size-5" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-foreground text-sm font-semibold">{t("landing.createChannel")}</p>
                <p className="text-muted-foreground mt-0.5 text-xs">{t("landing.createChannelHint")}</p>
              </div>
              <ArrowRight className="text-muted-foreground size-4 shrink-0 transition-transform group-hover:translate-x-0.5" />
            </button>
          )}

          {/* Recent activity — borderless, denser, no card chrome */}
          {recentChats.length > 0 && (
            <section className="mb-10">
              <p className="text-muted-foreground mb-3 text-[11px] font-semibold tracking-wider uppercase">
                {t("landing.recent")}
              </p>
              <ul className="flex flex-col">
                {recentChats.map((chat) => {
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
                        <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
                          {formatRelative(chat.lastMessageAt)}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          {/* Suggested agents — visual cards, distinct from recent rows */}
          {suggestedAgents.length > 0 && (
            <section id="suggested-agents">
              <p className="text-muted-foreground mb-3 text-[11px] font-semibold tracking-wider uppercase">
                {t("landing.suggestedAgents")}
              </p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {suggestedAgents.map((agent) => (
                  <button
                    key={agent.id}
                    type="button"
                    onClick={() => void handleStart(agent.slug)}
                    disabled={loadingAgent !== null}
                    className={cn(
                      "bg-card hover:border-primary/30 hover:bg-muted/30 flex items-center gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors",
                      loadingAgent === agent.slug && "opacity-70",
                      loadingAgent !== null && loadingAgent !== agent.slug && "pointer-events-none opacity-50",
                    )}
                  >
                    {loadingAgent === agent.slug ? (
                      <div className="bg-primary/15 flex size-9 shrink-0 items-center justify-center rounded-md">
                        <Icon icon="mdi:loading" className="text-primary size-4 animate-spin" />
                      </div>
                    ) : (
                      <AgentAvatar size="default" name={agent.name} avatar={agent.avatar} />
                    )}
                    <div className="flex min-w-0 flex-1 flex-col">
                      <span className="text-foreground truncate text-sm font-medium">{agent.name}</span>
                      {agent.description && (
                        <span className="text-muted-foreground truncate text-xs">{agent.description}</span>
                      )}
                    </div>
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
      </div>

      {channelsEnabled && <CreateChannelDialog open={createOpen} onOpenChange={setCreateOpen} />}
    </div>
  );
}
