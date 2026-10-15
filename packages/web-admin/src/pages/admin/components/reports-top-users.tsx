import { useTranslation } from "react-i18next";

import { Card, CardContent, CardHeader, CardTitle } from "@aibuddy/app/components/ui/card";
import { Progress } from "@aibuddy/app/components/ui/progress";

import type { TopUser } from "../reports-data";

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

export function ReportsTopUsers({ data }: { data: TopUser[] }) {
  const { t } = useTranslation("admin");

  const maxTokens = Math.max(...data.map((u) => u.tokens), 1);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("reports.topUsers")}</CardTitle>
      </CardHeader>
      <CardContent>
        {data.length === 0 ? (
          <div className="text-muted-foreground flex h-40 items-center justify-center text-sm">
            {t("reports.noData")}
          </div>
        ) : (
          <div className="space-y-3">
            {data.map((user, i) => (
              <div key={user.email} className="flex items-center gap-3">
                <span className="text-muted-foreground w-5 text-center text-xs font-medium">{i + 1}</span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between">
                    <div className="min-w-0">
                      <p className="text-foreground truncate text-sm font-medium">{user.name}</p>
                      <p className="text-muted-foreground truncate text-xs">{user.email}</p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="text-foreground text-sm font-medium">{formatTokens(user.tokens)}</p>
                      <p className="text-muted-foreground text-xs">{user.tasks} tasks</p>
                    </div>
                  </div>
                  <Progress value={(user.tokens / maxTokens) * 100} className="mt-1.5 h-1" />
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
