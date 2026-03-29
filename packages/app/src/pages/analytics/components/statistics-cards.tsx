import { Icon } from "@iconify/react";

import { statisticsData } from "../data";

export function StatisticsCards() {
  return (
    <div className="col-span-12 lg:col-span-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-2">
        {statisticsData.map((item) => (
          <div key={item.label} className="border-border flex items-center gap-3 rounded-xl border p-3">
            <div className={`flex size-10 shrink-0 items-center justify-center rounded-lg ${item.bg}`}>
              <Icon icon={item.icon} className={`size-5 ${item.color}`} />
            </div>
            <div className="min-w-0">
              <p className="text-foreground text-lg leading-tight font-semibold">{item.value}</p>
              <p className="text-muted-foreground text-xs">{item.label}</p>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
