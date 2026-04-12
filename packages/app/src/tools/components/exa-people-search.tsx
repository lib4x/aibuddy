"use client";

import { ExternalLink, FileText, Globe, MapPin, User } from "lucide-react";

import type { ToolComponentProps, ToolInlineComponentProps } from "@zapvol/common";
import type { SearchPeopleOutput, SearchPeopleResult } from "@zapvol/common/tools/exa-search.tool";

import { ToolInlineComponent } from "@/components/ai-elements/tool-inline";
import { ToolBarHeader, ToolRoot, ToolScrollArea, ToolStatusBar } from "@/components/ai-elements/tool-view";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";

// ── Helpers ──

function getInitials(name: string): string {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join("")
    .toUpperCase();
}

// ── People Result Item ──

function PersonResultItem({ result }: { result: SearchPeopleResult }) {
  const person = result.person;
  const currentJob = person?.workHistory?.find((w) => !w.dates?.to);
  const pastJobs = person?.workHistory?.filter((w) => w.dates?.to).slice(0, 2);

  return (
    <div className="hover:bg-muted/30 rounded-lg border px-3.5 py-3 transition-colors">
      <div className="flex gap-3">
        {/* Avatar */}
        <Avatar size="default" className="mt-0.5 shrink-0">
          <AvatarFallback className="bg-primary/10 text-primary text-xs">
            {person?.name ? getInitials(person.name) : <User className="size-4" />}
          </AvatarFallback>
        </Avatar>

        {/* Content */}
        <div className="min-w-0 flex-1">
          {/* Name + Link */}
          <div className="flex items-center gap-1.5">
            <a
              href={result.url}
              target="_blank"
              rel="noreferrer"
              className="text-foreground truncate text-sm font-semibold hover:underline"
            >
              {person?.name || result.title}
            </a>
            <ExternalLink className="text-muted-foreground/40 size-3 shrink-0" />
          </div>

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
              <Badge variant="secondary" className="h-5 gap-0.5 px-1.5 text-[10px] font-normal">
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
                  <div className="text-muted-foreground min-w-0 pb-1.5 text-[11px] leading-tight">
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
            <p className="text-muted-foreground/80 mt-1.5 line-clamp-2 text-[11px] leading-relaxed">{result.summary}</p>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Loading Skeleton ──

function PeopleSearchSkeleton() {
  return (
    <div className="flex flex-col gap-2 p-3">
      {Array.from({ length: 3 }, (_, i) => (
        <div key={i} className="flex gap-3 rounded-lg border px-3.5 py-3">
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
  const input = part.input as { query?: string } | undefined;
  const output = (part.state === "output-available" ? part.output : null) as SearchPeopleOutput | null;
  const isLoading = part.state === "input-streaming" || part.state === "input-available";

  return (
    <ToolRoot>
      <ToolBarHeader state={part.state}>
        <div className="bg-background flex min-w-0 flex-1 items-center gap-2 rounded-full border px-3 py-1">
          <User className="text-muted-foreground size-3.5 shrink-0" />
          <span className="min-w-0 truncate text-xs">{input?.query || "Searching people..."}</span>
          <Badge variant="secondary" className="ml-auto h-4 px-1.5 text-[9px] font-normal">
            people
          </Badge>
        </div>
      </ToolBarHeader>

      <ToolScrollArea>
        {isLoading ? (
          <PeopleSearchSkeleton />
        ) : output ? (
          output.results && output.results.length > 0 ? (
            <div className="flex flex-col gap-2 p-3">
              {output.results.map((result, i) => (
                <PersonResultItem key={i} result={result} />
              ))}
            </div>
          ) : (
            <div className="text-muted-foreground py-12 text-center text-sm">No results found</div>
          )
        ) : part.state === "output-error" ? (
          <div className="p-4">
            <div className="bg-destructive/10 text-destructive border-destructive/20 rounded-md border p-3 text-sm">
              Search failed
            </div>
          </div>
        ) : null}
      </ToolScrollArea>

      <ToolStatusBar>
        <div className="flex items-center gap-3">
          {output?.results && (
            <span className="flex items-center gap-1">
              <User className="size-3" />
              {output.results.length} people
            </span>
          )}
          {!output && <span>Loading...</span>}
        </div>
        <span className="flex items-center gap-1">
          <Globe className="size-3" />
          Exa
        </span>
      </ToolStatusBar>
    </ToolRoot>
  );
}

// ── Inline Component ──

export function SearchPeopleInline({ part, isSelected }: ToolInlineComponentProps) {
  const input = part.input as { query?: string } | undefined;
  const query = input?.query ?? "";

  const description = (() => {
    switch (part.state) {
      case "input-streaming":
        return query ? `Searching people "${query}"` : "Preparing search...";
      case "input-available":
      case "approval-requested":
      case "approval-responded":
        return query ? `About to search people "${query}"` : "About to search...";
      case "output-available": {
        const output = part.output as SearchPeopleOutput | undefined;
        const count = output?.results?.length;
        return count != null ? `Found ${count} people for "${query}"` : `Searched people "${query}"`;
      }
      case "output-error":
        return query ? `People search "${query}" failed` : "Search failed";
      case "output-denied":
        return query ? `People search "${query}" denied` : "Search denied";
      default:
        return query ? `Search people "${query}"` : "Waiting...";
    }
  })();

  return (
    <ToolInlineComponent
      part={part}
      icon={<User className="size-4" />}
      title="People Search"
      description={description}
      isSelected={isSelected}
    />
  );
}
