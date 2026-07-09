"use client";

import { useState } from "react";
import { Briefcase, MapPin, User } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ToolComponentProps } from "@zapvol/common";
import type { SearchPeopleOutput, SearchPeopleResult } from "@zapvol/common/tools/exa-search.tool";

import { buildVerbWithTarget } from "@/components/ai-elements/tool-compact-row";
import { ToolEmptyResult, ToolErrorEmpty } from "@/components/ai-elements/tool-view";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { CollapsibleToolLine } from "@/tools/components/collapsible-tool-line";
import {
  DETAIL_SHEET_CONTENT_CLASS,
  DetailMetaFooter,
  DetailSection,
  getInitials,
  HighlightsSection,
  SummaryText,
} from "@/tools/components/exa-shared";

// ── Work history line ──

type WorkHistoryItem = NonNullable<NonNullable<SearchPeopleResult["person"]>["workHistory"]>[number];

function WorkHistoryEntry({
  entry,
  last,
  presentLabel,
}: {
  entry: WorkHistoryItem;
  last: boolean;
  presentLabel: string;
}) {
  return (
    <div className="flex items-start gap-2">
      <div className="flex flex-col items-center pt-1.5">
        <div className="bg-muted-foreground/30 size-1.5 shrink-0 rounded-full" />
        {!last && <div className="bg-muted-foreground/15 mt-0.5 w-px flex-1" />}
      </div>
      <div className="text-muted-foreground min-w-0 pb-2 text-xs leading-tight">
        <span className="text-foreground/80 font-medium">{entry.title}</span>
        {entry.company?.name && <span> · {entry.company.name}</span>}
        {entry.location && <span className="opacity-70"> · {entry.location}</span>}
        {entry.dates?.from && (
          <span className="mt-0.5 block opacity-60">
            {entry.dates.from} — {entry.dates.to || presentLabel}
          </span>
        )}
      </div>
    </div>
  );
}

// ── Detail sheet ──

function PersonDetailSheet({
  result,
  open,
  onOpenChange,
}: {
  result: SearchPeopleResult | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation("common");
  const person = result?.person;
  const currentJob = person?.workHistory?.find((w) => !w.dates?.to);
  const history = person?.workHistory ?? [];

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className={DETAIL_SHEET_CONTENT_CLASS}>
        {result && (
          <>
            <SheetHeader className="border-b">
              <div className="flex items-start gap-3 pr-6">
                <Avatar size="lg" className="shrink-0">
                  <AvatarFallback className="bg-muted text-muted-foreground text-sm">
                    {person?.name ? getInitials(person.name) : <User className="size-5" />}
                  </AvatarFallback>
                </Avatar>
                <div className="min-w-0 flex-1">
                  <SheetTitle className="truncate text-base">{person?.name || result.title}</SheetTitle>
                  {currentJob && (
                    <SheetDescription className="text-xs">
                      {currentJob.title}
                      {currentJob.company?.name && ` · ${currentJob.company.name}`}
                    </SheetDescription>
                  )}
                  {person?.location && (
                    <Badge variant="secondary" className="text-2xs mt-1.5 h-5 gap-0.5 px-1.5 font-normal">
                      <MapPin className="size-2.5" />
                      {person.location}
                    </Badge>
                  )}
                </div>
              </div>
            </SheetHeader>

            <div className="flex-1 space-y-4 overflow-y-auto p-4">
              {result.summary && (
                <DetailSection title={t("tools.search.summary", { defaultValue: "Summary" })}>
                  <SummaryText text={result.summary} />
                </DetailSection>
              )}

              {history.length > 0 && (
                <DetailSection title={t("tools.search.workHistory", { defaultValue: "Work history" })}>
                  <div className="mt-0.5">
                    {history.map((entry, i) => (
                      <WorkHistoryEntry
                        key={i}
                        entry={entry}
                        last={i === history.length - 1}
                        presentLabel={t("tools.search.present", { defaultValue: "Present" })}
                      />
                    ))}
                  </div>
                </DetailSection>
              )}

              {result.highlights && result.highlights.length > 0 && (
                <HighlightsSection
                  highlights={result.highlights}
                  title={t("tools.search.highlights", { defaultValue: "Highlights" })}
                />
              )}
            </div>

            <SheetFooter className="border-t">
              <DetailMetaFooter
                url={result.url}
                source={person ? "exa" : undefined}
                publishedDate={result.publishedDate}
                author={result.author}
                openLabel={t("tools.search.viewSource", { defaultValue: "View original" })}
              />
            </SheetFooter>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

// ── People Result Item (compact, clickable) ──

function PersonResultItem({ result, onSelect }: { result: SearchPeopleResult; onSelect: () => void }) {
  const person = result.person;
  const currentJob = person?.workHistory?.find((w) => !w.dates?.to);
  const pastJobs = person?.workHistory?.filter((w) => w.dates?.to).slice(0, 2);

  return (
    <button
      type="button"
      onClick={onSelect}
      className="hover:bg-muted/50 w-full rounded-md px-2 py-2.5 text-left transition-colors"
    >
      <div className="flex gap-3">
        {/* Avatar */}
        <Avatar size="default" className="mt-0.5 shrink-0">
          <AvatarFallback className="bg-muted text-muted-foreground text-xs">
            {person?.name ? getInitials(person.name) : <User className="size-4" />}
          </AvatarFallback>
        </Avatar>

        {/* Content */}
        <div className="min-w-0 flex-1">
          {/* Name */}
          <p className="text-foreground truncate text-sm font-semibold">{person?.name || result.title}</p>

          {/* Current role */}
          {currentJob && (
            <p className="text-muted-foreground mt-0.5 truncate text-xs">
              {currentJob.title}
              {currentJob.company?.name && (
                <span>
                  {" "}
                  at <span className="text-foreground/80 font-medium">{currentJob.company.name}</span>
                </span>
              )}
            </p>
          )}

          {/* Location */}
          {person?.location && (
            <div className="mt-1">
              <Badge variant="secondary" className="text-2xs h-5 gap-0.5 px-1.5 font-normal">
                <MapPin className="size-2.5" />
                {person.location}
              </Badge>
            </div>
          )}

          {/* Work history timeline */}
          {pastJobs && pastJobs.length > 0 && (
            <div className="mt-2 space-y-0">
              {pastJobs.map((w, i) => (
                <div key={i} className="flex items-start gap-2">
                  {/* Timeline dot + line */}
                  <div className="flex flex-col items-center pt-1.5">
                    <div className="bg-muted-foreground/30 size-1.5 shrink-0 rounded-full" />
                    {i < pastJobs.length - 1 && <div className="bg-muted-foreground/15 mt-0.5 w-px flex-1" />}
                  </div>
                  {/* Entry */}
                  <div className="text-muted-foreground min-w-0 pb-1.5 text-xs leading-tight">
                    <span className="text-foreground/70 font-medium">{w.title}</span>
                    {w.company?.name && <span> · {w.company.name}</span>}
                    {w.dates?.from && (
                      <span className="opacity-60">
                        {" "}
                        ({w.dates.from} — {w.dates.to || "present"})
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Summary */}
          {result.summary && (
            <p className="text-muted-foreground/80 mt-1.5 line-clamp-2 text-xs leading-relaxed">{result.summary}</p>
          )}
        </div>
      </div>
    </button>
  );
}

// ── Loading Skeleton ──

function PeopleSearchSkeleton() {
  return (
    <div>
      {Array.from({ length: 3 }, (_, i) => (
        <div key={i} className="flex gap-3 px-2 py-2.5">
          <Skeleton className="size-8 shrink-0 rounded-full" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-3 w-56" />
            <Skeleton className="h-5 w-24 rounded-full" />
          </div>
        </div>
      ))}
    </div>
  );
}

// ── Main Component ──

export function SearchPeopleComponent({ part }: ToolComponentProps<SearchPeopleOutput>) {
  const { t } = useTranslation("common");
  const [selected, setSelected] = useState<SearchPeopleResult | null>(null);
  const input = part.input as { query?: string } | undefined;
  const output = (part.state === "output-available" ? part.output : null) as SearchPeopleOutput | null;
  const isLoading = part.state === "input-streaming" || part.state === "input-available";

  const query = input?.query;
  const verb = t("tools.search.people", { defaultValue: "People search" });
  const count = output?.results?.length;
  const primary = isLoading
    ? query
      ? `${verb} · ${query}`
      : t("tools.search.searching", { defaultValue: "Searching…" })
    : buildVerbWithTarget(verb, query);
  const secondary =
    !isLoading && count != null
      ? t("tools.search.foundPeople", { count, defaultValue: "{{count}} people" })
      : undefined;

  return (
    <>
      <CollapsibleToolLine part={part} icon={<User className="size-3.5" />} primary={primary} secondary={secondary}>
        {isLoading ? (
          <PeopleSearchSkeleton />
        ) : output ? (
          output.results && output.results.length > 0 ? (
            <div>
              {output.results.map((result, i) => (
                <PersonResultItem key={i} result={result} onSelect={() => setSelected(result)} />
              ))}
            </div>
          ) : (
            <ToolEmptyResult title={t("tools.search.noResults")} description={t("tools.search.emptyDescription")} />
          )
        ) : part.state === "output-error" ? (
          <ToolErrorEmpty part={part} title={t("tools.search.error", { defaultValue: "Search failed" })} />
        ) : null}
      </CollapsibleToolLine>

      <PersonDetailSheet result={selected} open={selected != null} onOpenChange={(o) => !o && setSelected(null)} />
    </>
  );
}
