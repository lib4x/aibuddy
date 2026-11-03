import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Check, ChevronDown, ChevronRight, ChevronsUpDown, Network } from "lucide-react";

import type { RbacOrg } from "@aibuddy/common";
import { Button } from "@aibuddy/app/components/ui/button";
import { useFieldId } from "@aibuddy/app/components/ui/field";
import { Popover, PopoverContent, PopoverTrigger } from "@aibuddy/app/components/ui/popover";

import { ScrollArea, SearchField, selectedClass, useAccessText } from "./access-ui";
import { computeOrganizationPickerRows } from "./organization-picker-model";
import { getOrganizationPath } from "./people-model";

interface OrganizationPickerProps {
  orgs: RbacOrg[];
  value: string;
  onChange: (id: string) => void;
  label: string;
  disabled?: boolean;
  disabledIds?: string[];
  disabledReason?: string;
  allowRoot?: boolean;
  inline?: boolean;
}

/** Single organization selection. Descendant scope remains a separate business option. */
export function OrganizationPicker({
  orgs,
  value,
  onChange,
  label,
  disabled = false,
  disabledIds = [],
  disabledReason,
  allowRoot = false,
  inline = false,
}: OrganizationPickerProps) {
  const text = useAccessText(),
    fieldId = useFieldId(),
    treeId = useId();
  const [open, setOpen] = useState(false),
    [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState<string[]>([]);
  const content = useRef<HTMLDivElement>(null);
  const current = orgs.find((org) => org.id === value);
  useEffect(() => {
    if (!inline && !open) return;
    const ancestors =
      current?.path.split("/").filter((id) => id && (inline || id !== value)) ??
      orgs.filter((org) => !org.parentId).map((org) => org.id);
    setExpanded((previous) => [...new Set([...previous, ...ancestors])]);
    const frame = requestAnimationFrame(() =>
      content.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" }),
    );
    return () => cancelAnimationFrame(frame);
  }, [inline, open, value, current?.path, orgs]);
  const rows = computeOrganizationPickerRows(orgs, expanded, search);
  const options =
    allowRoot && (!search.trim() || text("rootOrg").toLowerCase().includes(search.trim().toLowerCase()))
      ? [{ id: "", name: text("rootOrg"), path: text("rootOrg"), parentId: null, depth: 0, children: false }, ...rows]
      : rows;
  function select(id: string) {
    if (disabled || disabledIds.includes(id)) return;
    onChange(id);
    if (!inline) setOpen(false);
  }
  function toggle(id: string) {
    setExpanded((previous) => (previous.includes(id) ? previous.filter((key) => key !== id) : [...previous, id]));
  }
  function focus(id: string) {
    const items = content.current?.querySelectorAll<HTMLElement>('[role="treeitem"]');
    Array.from(items ?? [])
      .find((item) => item.dataset.orgId === id)
      ?.focus();
  }
  function keyDown(event: KeyboardEvent<HTMLDivElement>, row: (typeof options)[number]) {
    if (event.target !== event.currentTarget) return;
    const index = options.findIndex((item) => item.id === row.id);
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      select(row.id);
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = options[Math.max(0, Math.min(options.length - 1, index + (event.key === "ArrowDown" ? 1 : -1)))];
      if (next) focus(next.id);
    }
    if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      const next = event.key === "Home" ? options[0] : options[options.length - 1];
      if (next) focus(next.id);
    }
    if (!search && event.key === "ArrowRight" && row.children) {
      event.preventDefault();
      if (!expanded.includes(row.id)) toggle(row.id);
      else {
        const child = options.find((item) => item.parentId === row.id);
        if (child) focus(child.id);
      }
    }
    if (!search && event.key === "ArrowLeft") {
      event.preventDefault();
      if (row.children && expanded.includes(row.id)) toggle(row.id);
      else if (row.parentId) focus(row.parentId);
    }
  }
  const body = (
    <div ref={content} className="min-w-0 space-y-2" data-testid="organization-picker">
      <SearchField value={search} onChange={setSearch} placeholder={text("organizationPicker.search")} />
      <ScrollArea
        memory={`organization-picker:${treeId}:${search}`}
        className={inline ? "h-52 flex-none" : "flex-none"}
        viewportClassName={
          inline ? undefined : "max-h-[min(15rem,calc(var(--radix-popover-content-available-height)-5rem))]"
        }
        orientation="vertical"
      >
        <div id={treeId} role="tree" aria-label={label} className="space-y-0.5 pr-1">
          {options.map((row, index) => {
            const unavailable = disabled || disabledIds.includes(row.id),
              selected = row.id === value;
            return (
              <div
                key={row.id}
                role="treeitem"
                aria-label={row.name}
                aria-description={search.trim() ? row.path : unavailable ? disabledReason : undefined}
                aria-level={row.depth + 1}
                aria-selected={selected}
                aria-expanded={!search && row.children ? expanded.includes(row.id) : undefined}
                aria-disabled={unavailable}
                tabIndex={selected || (!options.some((item) => item.id === value) && index === 0) ? 0 : -1}
                data-org-id={row.id}
                className={`focus-visible:ring-ring flex min-h-9 items-center gap-1 rounded-md px-2 py-1.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-inset ${selected ? selectedClass : "hover:bg-muted/40"} ${unavailable ? "text-muted-foreground cursor-not-allowed" : "cursor-pointer"}`}
                title={`${row.path}${unavailable && disabledReason ? ` · ${disabledReason}` : ""}`}
                onClick={(event) => {
                  event.currentTarget.focus();
                  select(row.id);
                }}
                onKeyDown={(event) => keyDown(event, row)}
              >
                {Array.from({ length: row.depth }, (_, depth) => (
                  <span key={depth} className="w-3 shrink-0" aria-hidden />
                ))}
                {!search && (
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-disabled={false}
                    className={`flex size-5 shrink-0 items-center justify-center ${row.children ? "" : "invisible"}`}
                    aria-label={`${text(expanded.includes(row.id) ? "collapse" : "expand")} ${row.name}`}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={(event) => {
                      event.stopPropagation();
                      toggle(row.id);
                    }}
                  >
                    {expanded.includes(row.id) ? (
                      <ChevronDown className="size-3.5" />
                    ) : (
                      <ChevronRight className="size-3.5" />
                    )}
                  </button>
                )}
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{row.name}</span>
                  {search.trim() && (
                    <span className="text-muted-foreground mt-0.5 block truncate text-[10px]">{row.path}</span>
                  )}
                  {unavailable && disabledReason && (
                    <span className="text-muted-foreground block text-[10px] leading-relaxed">{disabledReason}</span>
                  )}
                </span>
                {selected && <Check className="size-3.5 shrink-0" />}
              </div>
            );
          })}
          {!options.length && (
            <p className="text-muted-foreground px-2 py-8 text-center text-xs">{text("organizationPicker.empty")}</p>
          )}
        </div>
      </ScrollArea>
      <p
        className="text-muted-foreground truncate text-[10px]"
        title={current ? getOrganizationPath(orgs, value) : undefined}
      >
        {current
          ? getOrganizationPath(orgs, value)
          : allowRoot && !value
            ? text("rootOrg")
            : text("chooseOrganization")}
      </p>
    </div>
  );
  if (inline) return body;
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setSearch("");
      }}
    >
      <PopoverTrigger asChild>
        <Button
          id={fieldId}
          type="button"
          role="combobox"
          aria-label={label}
          aria-haspopup="tree"
          aria-expanded={open}
          aria-controls={treeId}
          disabled={disabled}
          variant="outline"
          className="h-9 w-full min-w-0 justify-start text-xs font-normal"
          title={current ? getOrganizationPath(orgs, value) : undefined}
        >
          <Network className="text-muted-foreground size-3.5 shrink-0" />
          <span className="min-w-0 flex-1 truncate text-left">
            {current?.name ?? (allowRoot && !value ? text("rootOrg") : text("chooseOrganization"))}
          </span>
          <ChevronsUpDown className="text-muted-foreground size-3.5 shrink-0" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-[max(18rem,var(--radix-popover-trigger-width))] max-w-[calc(100vw-2rem)] p-2"
      >
        {body}
      </PopoverContent>
    </Popover>
  );
}
