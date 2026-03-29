import { Icon } from "@iconify/react";
import { useTranslation } from "react-i18next";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Timeline,
  TimelineConnector,
  TimelineContent,
  TimelineDescription,
  TimelineDot,
  TimelineItem,
  TimelineTitle,
} from "@/components/ui/timeline";

import { activityEvents } from "../data";

export function ActivityTimeline() {
  const { t } = useTranslation("analytics");

  return (
    <Card>
      <CardHeader>
        <div className="flex min-w-0 items-center justify-between">
          <CardTitle className="text-base">{t("activity.usersActivity")}</CardTitle>
          <Button variant="link" className="h-auto p-0 text-xs">
            {t("activity.viewAll")}
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        <Timeline variant="outlined" style={{ "--timeline-dot-size": "1.75rem" } as React.CSSProperties}>
          {activityEvents.map((event, index) => (
            <TimelineItem key={index}>
              <TimelineConnector />
              <TimelineDot color={event.color} className={event.iconColor}>
                <Icon icon={event.icon} className="size-3.5" />
              </TimelineDot>
              <TimelineContent>
                <TimelineTitle>{event.title}</TimelineTitle>
                <TimelineDescription>{event.description}</TimelineDescription>
                <p className="text-muted-foreground mt-1 text-[11px]">{event.time}</p>
                {event.tags && (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {event.tags.map((tag) => (
                      <Badge key={tag} variant="secondary" className="text-[10px]">
                        {tag}
                      </Badge>
                    ))}
                  </div>
                )}
              </TimelineContent>
            </TimelineItem>
          ))}
        </Timeline>
      </CardContent>
    </Card>
  );
}
