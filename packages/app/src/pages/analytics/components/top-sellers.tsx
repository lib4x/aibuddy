import { Icon } from "@iconify/react";
import { useTranslation } from "react-i18next";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";

import { sellersData, type Seller } from "../data";

export function TopSellers() {
  const { t } = useTranslation("analytics");

  return (
    <div className="bg-muted/40 rounded-xl py-5">
      <div className="grid grid-cols-12 gap-5">
        <div className="col-span-12 flex flex-col px-6 lg:col-span-3 lg:pr-0">
          <h2 className="text-foreground text-base font-semibold lg:text-lg">{t("topSellers.title")}</h2>
          <p className="text-muted-foreground mt-2 grow text-sm">{t("topSellers.description")}</p>
          <div className="mt-4">
            <p className="text-muted-foreground text-xs">{t("topSellers.salesGrowth")}</p>
            <div className="mt-1.5 flex items-center gap-2">
              <div className="flex size-7 items-center justify-center rounded-full bg-emerald-500/10">
                <Icon icon="mdi:arrow-up" className="size-4 text-emerald-500" />
              </div>
              <p className="text-foreground text-base font-semibold">$2,225.22</p>
            </div>
          </div>
        </div>

        <div className="col-span-12 px-6 lg:col-span-9 lg:pl-0">
          <ScrollAreaShadow orientation="horizontal" shadowSize={32} scrollBarSize={8} showNavButtons>
            <div className="flex gap-4 px-2 pb-3">
              {sellersData.map((seller) => (
                <SellerCard key={seller.uid} seller={seller} />
              ))}
            </div>
          </ScrollAreaShadow>
        </div>
      </div>
    </div>
  );
}

function SellerCard({ seller }: { seller: Seller }) {
  const { t } = useTranslation("analytics");
  const initials = seller.name.charAt(0);

  return (
    <Card className="w-64 shrink-0">
      <CardContent className="space-y-4">
        {/* Header */}
        <div className="flex justify-between gap-2">
          <div className="flex items-center gap-3">
            <Avatar size="lg">
              {seller.avatar ? <AvatarImage src={seller.avatar} alt={seller.name} /> : null}
              <AvatarFallback>{initials}</AvatarFallback>
            </Avatar>
            <div>
              <p className="text-foreground text-sm font-medium">{seller.name}</p>
              <p className="text-muted-foreground text-xs">{t("topSellers.employee")}</p>
            </div>
          </div>
          <div className="flex gap-1">
            <div className="relative">
              <Button variant="secondary" size="icon-xs">
                <Icon icon="mdi:message-outline" className="size-3.5" />
              </Button>
              {seller.messages ? (
                <span
                  className="bg-primary pointer-events-none absolute -top-1 -right-1 flex size-4 items-center justify-center rounded-full text-[10px] font-medium text-white"
                  aria-label={t("topSellers.unreadMessages", { count: seller.messages })}
                >
                  {seller.messages}
                </span>
              ) : null}
            </div>
            <div className="relative">
              <Button variant="secondary" size="icon-xs">
                <Icon icon="mdi:email-outline" className="size-3.5" />
              </Button>
              {seller.mails ? (
                <span
                  className="bg-primary pointer-events-none absolute -top-1 -right-1 flex size-4 items-center justify-center rounded-full text-[10px] font-medium text-white"
                  aria-label={t("topSellers.unreadMails", { count: seller.mails })}
                >
                  {seller.mails}
                </span>
              ) : null}
            </div>
          </div>
        </div>

        {/* Stats */}
        <div className="bg-muted/50 flex justify-between gap-2 rounded-lg p-3">
          <div className="text-center">
            <p className="text-foreground text-lg font-semibold">{seller.sells}</p>
            <p className="text-muted-foreground text-[10px]">{t("topSellers.sells")}</p>
          </div>
          <div className="text-center">
            <p className="text-foreground text-lg font-semibold">{seller.target}</p>
            <p className="text-muted-foreground text-[10px]">{t("topSellers.target")}</p>
          </div>
          <div className="text-center">
            <p className="text-foreground text-lg font-semibold">{seller.clients}</p>
            <p className="text-muted-foreground text-[10px]">{t("topSellers.clients")}</p>
          </div>
        </div>

        {/* Relations bar */}
        <div>
          <div className="flex w-full gap-0.5">
            {seller.relations.calls > 0 && (
              <div className="h-1.5 rounded-full bg-blue-500" style={{ width: `${seller.relations.calls * 100}%` }} />
            )}
            {seller.relations.chatMessages > 0 && (
              <div
                className="h-1.5 rounded-full bg-emerald-500"
                style={{ width: `${seller.relations.chatMessages * 100}%` }}
              />
            )}
            {seller.relations.emails > 0 && (
              <div className="h-1.5 rounded-full bg-cyan-500" style={{ width: `${seller.relations.emails * 100}%` }} />
            )}
          </div>
          <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
            {seller.relations.calls > 0 && (
              <div className="flex items-center gap-1 text-[11px]">
                <div className="size-1.5 rounded-full bg-blue-500" />
                <span className="text-muted-foreground">
                  {t("topSellers.calls")} {(seller.relations.calls * 100).toFixed(0)}%
                </span>
              </div>
            )}
            {seller.relations.chatMessages > 0 && (
              <div className="flex items-center gap-1 text-[11px]">
                <div className="size-1.5 rounded-full bg-emerald-500" />
                <span className="text-muted-foreground">
                  {t("topSellers.chat")} {(seller.relations.chatMessages * 100).toFixed(0)}%
                </span>
              </div>
            )}
            {seller.relations.emails > 0 && (
              <div className="flex items-center gap-1 text-[11px]">
                <div className="size-1.5 rounded-full bg-cyan-500" />
                <span className="text-muted-foreground">
                  {t("topSellers.emails")} {(seller.relations.emails * 100).toFixed(0)}%
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Awards */}
        <div className="flex items-center justify-between">
          <div className="flex gap-1.5">
            {seller.awards.map((award) => (
              <img key={award.uid} className="size-5" src={award.image} alt={award.label} title={award.label} />
            ))}
          </div>
          <Button variant="ghost" size="icon-xs" className="rounded-full">
            <Icon icon="mdi:cog-outline" className="size-3.5" />
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
