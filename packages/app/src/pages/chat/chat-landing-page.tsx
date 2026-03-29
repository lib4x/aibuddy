import { Icon } from "@iconify/react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { Island } from "@/components/layout/island";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useRouter } from "@/context/router-context";

interface Agent {
  id: string;
  name: string;
  tagline: string;
  tags: string[];
  icon: string;
  color: string;
  bg: string;
}

const agents: Agent[] = [
  {
    id: "agent-code",
    name: "landing.codeAssistant",
    tagline: "landing.codeTagline",
    tags: ["Coding", "Debug", "Review"],
    icon: "mdi:code-tags",
    color: "text-violet-500",
    bg: "bg-violet-500/10",
  },
  {
    id: "agent-write",
    name: "landing.writingCoach",
    tagline: "landing.writeTagline",
    tags: ["Writing", "Editing", "Content"],
    icon: "mdi:pencil",
    color: "text-sky-500",
    bg: "bg-sky-500/10",
  },
  {
    id: "agent-data",
    name: "landing.dataAnalyst",
    tagline: "landing.dataTagline",
    tags: ["Analysis", "Charts", "SQL"],
    icon: "mdi:chart-bar",
    color: "text-emerald-500",
    bg: "bg-emerald-500/10",
  },
  {
    id: "agent-general",
    name: "landing.generalAssistant",
    tagline: "landing.generalTagline",
    tags: ["Q&A", "Research", "Planning"],
    icon: "mdi:message-outline",
    color: "text-amber-500",
    bg: "bg-amber-500/10",
  },
];

export function ChatLandingPage() {
  const { t } = useTranslation("chat");
  const { navigate } = useRouter();

  const handleStart = (agentId: string) => {
    navigate(`/chats/${agentId}`);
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
                onClick={() => handleStart(agent.id)}
                className={cn(
                  "group bg-card relative flex flex-col gap-3 rounded-xl border p-4 text-left shadow-sm",
                  "hover:border-border/80 transition-all duration-150 hover:-translate-y-0.5 hover:shadow-md",
                )}
              >
                <div className="flex items-center gap-3">
                  <Avatar className={cn("size-10 rounded-xl", agent.bg)}>
                    <AvatarFallback className={cn("rounded-xl bg-transparent", agent.color)}>
                      <Icon icon={agent.icon} className="size-5" />
                    </AvatarFallback>
                  </Avatar>
                  <div className="min-w-0">
                    <p className="text-foreground text-sm font-semibold">{t(agent.name)}</p>
                    <div className="mt-0.5 flex flex-wrap gap-1">
                      {agent.tags.map((tag) => (
                        <Badge key={tag} variant="secondary" className="h-4 px-1.5 text-[10px] font-normal">
                          {tag}
                        </Badge>
                      ))}
                    </div>
                  </div>
                </div>
                <p className="text-muted-foreground text-xs leading-relaxed">{t(agent.tagline)}</p>
                <span
                  className={cn(
                    "absolute top-4 right-4 text-xs font-medium opacity-0 transition-opacity group-hover:opacity-100",
                    agent.color,
                  )}
                >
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
              {t("landing.browseContacts")}
            </Button>
          </div>
        </div>
      </div>
    </Island>
  );
}
