import { Icon } from "@iconify/react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";

import type { FeedEventKind } from "../data";
import { feedEvents } from "../data";

const FEED_STYLE: Record<FeedEventKind, { icon: string; tone: string; bg: string }> = {
  taskStarted: { icon: "mdi:play-circle-outline", tone: "text-cyan-500", bg: "bg-cyan-500/10" },
  taskCompleted: { icon: "mdi:check-circle-outline", tone: "text-emerald-500", bg: "bg-emerald-500/10" },
  taskFailed: { icon: "mdi:alert-circle-outline", tone: "text-rose-500", bg: "bg-rose-500/10" },
  toolInvoked: { icon: "mdi:hammer-wrench", tone: "text-violet-500", bg: "bg-violet-500/10" },
  sessionGranted: { icon: "mdi:shield-key-outline", tone: "text-amber-500", bg: "bg-amber-500/10" },
};

export function ActivityFeed() {
  const { t } = useTranslation("analytics");

  return (
    <div className="col-span-12 lg:col-span-4">
      <Card className="flex h-full max-h-[480px] min-h-[360px] flex-col overflow-hidden xl:max-h-[560px] 2xl:max-h-[640px]">
        <CardHeader>
          <div className="flex min-w-0 items-center justify-between">
            <CardTitle className="text-base">{t("realtime.feed.title")}</CardTitle>
            <Button variant="link" className="h-auto p-0 text-xs">
              {t("realtime.feed.viewAll")}
            </Button>
          </div>
        </CardHeader>
        <CardContent className="min-h-0 flex-1 p-0">
          <ScrollAreaShadow orientation="vertical" scrollBarSize={6} className="h-full">
            <ul className="divide-border divide-y">
              {feedEvents.map((event) => {
                const style = FEED_STYLE[event.kind];
                return (
                  <li key={event.id} className="flex items-start gap-3 px-4 py-3">
                    <div
                      className={cn(
                        "flex size-8 shrink-0 items-center justify-center rounded-full",
                        style.bg,
                      )}
                    >
                      <Icon icon={style.icon} className={cn("size-4", style.tone)} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-muted-foreground text-[11px] font-medium tracking-wide uppercase">
                        {t(`realtime.feed.${event.kind}`)}
                      </p>
                      <p className="text-foreground mt-0.5 truncate text-sm">{event.primary}</p>
                      <p className="text-muted-foreground mt-0.5 truncate text-xs">{event.secondary}</p>
                    </div>
                    <span className="text-muted-foreground shrink-0 text-[11px] tabular-nums">
                      {event.relativeTime}
                    </span>
                  </li>
                );
              })}
            </ul>
          </ScrollAreaShadow>
        </CardContent>
      </Card>
    </div>
  );
}
