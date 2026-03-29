import { useTranslation } from "react-i18next";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

import { satisfactionData } from "../data";
import { ActionMenu } from "./action-menu";

export function SatisfactionCard() {
  const { t } = useTranslation("analytics");

  return (
    <div className="col-span-12 lg:col-span-4">
      <Card>
        <CardHeader>
          <div className="flex min-w-0 items-center justify-between">
            <CardTitle className="min-w-0 text-base">{t("satisfaction.customerSatisfaction")}</CardTitle>
            <ActionMenu />
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div>
            <p>
              <span className="text-foreground text-3xl font-semibold">9.7</span>
              <span className="ml-1.5 text-xs font-medium text-emerald-500">+2.1%</span>
            </p>
            <p className="text-muted-foreground mt-0.5 text-xs">{t("satisfaction.performanceScore")}</p>
          </div>

          {/* Color bar */}
          <div className="flex w-full gap-1">
            {satisfactionData.map((item) => (
              <div
                key={item.label}
                className={`h-2 rounded-full ${item.color}`}
                style={{ width: `${item.percentage}%` }}
              />
            ))}
          </div>

          {/* Table */}
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">{t("satisfaction.tableCaption")}</caption>
              <thead className="sr-only">
                <tr>
                  <th>{t("satisfaction.rating")}</th>
                  <th>{t("satisfaction.count")}</th>
                  <th>{t("satisfaction.percentage")}</th>
                </tr>
              </thead>
              <tbody>
                {satisfactionData.map((item) => (
                  <tr key={item.label}>
                    <td className="py-1.5 whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <div className={`size-2.5 rounded-full ${item.color}`} />
                        <p className="text-foreground text-sm">{item.label}</p>
                      </div>
                    </td>
                    <td className="text-foreground py-1.5 text-end font-medium whitespace-nowrap">
                      {item.count.toLocaleString()}
                    </td>
                    <td className="text-muted-foreground py-1.5 text-end whitespace-nowrap">{item.percentage}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
