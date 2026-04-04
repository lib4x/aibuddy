import { useState } from "react";
import { Icon } from "@iconify/react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { AgentAvatar } from "@/components/agent-avatar";
import { Island } from "@/components/layout/island";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { Button } from "@/components/ui/button";
import { useRouter } from "@/context/router-context";
import { useAgentList } from "@/hooks/queries/use-agent";
import { useCreateChat } from "@/hooks/queries/use-chat";

export function ChatLandingPage() {
  const { t } = useTranslation("chat");
  const { navigate } = useRouter();
  const { data: agents = [] } = useAgentList();
  const createChat = useCreateChat();
  const [loadingAgent, setLoadingAgent] = useState<string | null>(null);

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
    <Island className="flex flex-1 flex-col">
      <NavPanelHeader />

      <div className="flex flex-1 flex-col items-center overflow-y-auto p-6">
        <div className="flex w-full max-w-2xl flex-col gap-8 py-6">
          {/* Hero text */}
          <div className="text-center">
            <p className="text-muted-foreground text-xs font-semibold tracking-widest uppercase">
              {t("landing.agentsLabel")}
            </p>
            <h2 className="text-foreground mt-2 text-2xl font-semibold tracking-tight">{t("landing.heroTitle")}</h2>
            <p className="text-muted-foreground mt-2 text-sm">{t("landing.heroSubtitle")}</p>
          </div>

          {/* Agent grid */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {agents.map((agent) => (
              <button
                key={agent.id}
                onClick={() => void handleStart(agent.slug)}
                disabled={loadingAgent !== null}
                className={cn(
                  "group bg-card relative flex flex-col gap-3 rounded-xl border p-4 text-left shadow-sm",
                  "hover:border-border/80 transition-all duration-150 hover:-translate-y-0.5 hover:shadow-md",
                  loadingAgent === agent.slug && "opacity-70",
                  loadingAgent !== null && loadingAgent !== agent.slug && "pointer-events-none opacity-50",
                )}
              >
                <div className="flex items-center gap-3">
                  {loadingAgent === agent.slug ? (
                    <div className="bg-primary/15 flex size-10 shrink-0 items-center justify-center rounded-md">
                      <Icon icon="mdi:loading" className="text-primary size-5 animate-spin" />
                    </div>
                  ) : (
                    <AgentAvatar size="lg" name={agent.name} avatar={agent.avatar} emoji={agent.emoji} />
                  )}
                  <div className="min-w-0">
                    <p className="text-foreground text-sm font-semibold">{agent.name}</p>
                    {agent.description && (
                      <p className="text-muted-foreground mt-0.5 line-clamp-1 text-xs">{agent.description}</p>
                    )}
                  </div>
                </div>
                <span className="text-primary absolute top-4 right-4 text-xs font-medium opacity-0 transition-opacity group-hover:opacity-100">
                  {t("landing.start")} →
                </span>
              </button>
            ))}
          </div>

          {/* Divider */}
          <div className="flex items-center gap-3">
            <div className="bg-border h-px flex-1" />
            <span className="text-muted-foreground text-xs">{t("landing.orContinue")}</span>
            <div className="bg-border h-px flex-1" />
          </div>

          {/* CTA */}
          <div className="flex justify-center">
            <Button variant="outline" size="sm" className="text-muted-foreground" onClick={() => {}}>
              {t("landing.browseAgents")}
            </Button>
          </div>
        </div>
      </div>
    </Island>
  );
}
