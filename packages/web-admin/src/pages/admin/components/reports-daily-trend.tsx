import { useTranslation } from "react-i18next";

import { Card, CardContent, CardHeader, CardTitle } from "@aibuddy/app/components/ui/card";
import { Progress } from "@aibuddy/app/components/ui/progress";

import type { DailyTaskTrend } from "../reports-data";

export function ReportsDailyTrend({ data }: { data: DailyTaskTrend[] }) {
  const { t } = useTranslation("admin");
  const maxTasks = Math.max(...data.map((d) => d.tasks), 1);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("reports.dailyTrend")}</CardTitle>
      </CardHeader>
      <CardContent>
        {data.length === 0 ? (
          <div className="text-muted-foreground flex h-40 items-center justify-center text-sm">
            {t("reports.noData")}
          </div>
        ) : (
          <div className="space-y-3">
            {data.map((row) => (
              <div key={row.date} className="flex items-center gap-3">
                <span className="text-muted-foreground w-11 shrink-0 text-xs tabular-nums">{row.date}</span>
                <div className="min-w-0 flex-1">
                  <div className="mb-1 flex items-center justify-between">
                    <span className="text-foreground text-sm font-medium">{row.tasks}</span>
                    <span className="text-muted-foreground text-xs">{row.users} users</span>
                  </div>
                  <Progress value={(row.tasks / maxTasks) * 100} className="h-1.5" />
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
