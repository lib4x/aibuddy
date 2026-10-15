import { useTranslation } from "react-i18next";

import { Card, CardContent, CardHeader, CardTitle } from "@aibuddy/app/components/ui/card";
import { Progress } from "@aibuddy/app/components/ui/progress";

import type { AgentTypeUsage } from "../reports-data";

export function ReportsAgentUsage({ data }: { data: AgentTypeUsage[] }) {
  const { t } = useTranslation("admin");
  const maxExec = Math.max(...data.map((d) => d.executions), 1);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("reports.agentUsage")}</CardTitle>
      </CardHeader>
      <CardContent>
        {data.length === 0 ? (
          <div className="text-muted-foreground flex h-40 items-center justify-center text-sm">
            {t("reports.noData")}
          </div>
        ) : (
          <div className="space-y-3">
            {data.map((item) => (
              <div key={item.agentType} className="flex items-center gap-3">
                <div className="min-w-0 flex-1">
                  <div className="mb-1 flex items-center justify-between">
                    <span className="text-foreground truncate text-sm font-medium">{item.agentType}</span>
                    <span className="text-muted-foreground ml-3 shrink-0 text-xs tabular-nums">
                      {item.executions}
                    </span>
                  </div>
                  <Progress value={(item.executions / maxExec) * 100} className="h-1.5" />
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
