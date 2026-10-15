import { useState } from "react";
import { Search, SlidersHorizontal, SquarePen, Wrench, X } from "lucide-react";
import { useTranslation } from "react-i18next";

import { TOOL_CONFIG_METAS, TOOL_KEY_TO_NAMES } from "@aibuddy/common";
import { Badge } from "@aibuddy/app/components/ui/badge";
import { Button } from "@aibuddy/app/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@aibuddy/app/components/ui/dialog";
import { Input } from "@aibuddy/app/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@aibuddy/app/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@aibuddy/app/components/ui/select";
import { cn } from "@aibuddy/app/lib/utils";
import { getToolIcon } from "@aibuddy/app/tools/tool-icons";

const METAS = TOOL_CONFIG_METAS.filter(
  (meta) => !TOOL_CONFIG_METAS.some((other) => other.alternates?.includes(meta.key)),
);
const CATEGORIES = {
  research: ["tavily_search", "exa_people_search", "exa_company_search", "knowledge"],
  files: ["filesystem", "execute"],
  collaboration: ["task", "team", "ask_user_question", "confirm", "gate", "suggest_actions"],
  workflow: ["write_todos", "complete", "reflect", "wait_and_resume", "draft_schedule"],
  expertise: ["workbench", "matching", "career_coach", "view_skill"],
  context: ["memory", "inherit_context", "view_tool_call", "tool_search"],
};
function keysFor(key: string) {
  const meta = METAS.find((meta) => meta.key === key);
  return [key, ...(meta?.alternates ?? [])];
}
function selectedRows(keys: string[]) {
  const known = METAS.filter((meta) => keysFor(meta.key).some((key) => keys.includes(key))).map((meta) => meta.key);
  const unknown = keys.filter((key) => !TOOL_CONFIG_METAS.some((meta) => meta.key === key));
  return [...new Set([...known, ...unknown])];
}

export function ToolsConfig({
  tools,
  onChange,
}: {
  tools: string[] | null;
  onChange: (tools: string[] | null) => void;
}) {
  const { t } = useTranslation("studio");
  const { t: toolText } = useTranslation("tools");
  const [open, setOpen] = useState(false);
  const [selection, setSelection] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("all");
  const defaults = !tools?.length || tools.includes("*");
  const selected = defaults ? [] : selectedRows(tools);

  const [expanded, setExpanded] = useState(false);
  const visibleSelected = expanded ? selected : selected.slice(0, 6);
  const pending = selectedRows(selection);

  function label(key: string) {
    return t(`toolPicker.names.${key}`, { defaultValue: METAS.find((meta) => meta.key === key)?.label ?? key });
  }
  function description(key: string) {
    return t(`toolPicker.descriptions.${key}`, {
      defaultValue: toolText(`items.${key}.description`, { defaultValue: t("toolPicker.unknown") }),
    });
  }
  function includedTools(key: string) {
    return [...new Set(keysFor(key).flatMap((value) => TOOL_KEY_TO_NAMES[value] ?? []))];
  }
  function choose() {
    setSearch("");
    setCategory("all");
    setSelection(defaults ? [] : [...tools]);
    setOpen(true);
  }
  function toggle(key: string) {
    const keys = keysFor(key);
    setSelection((current) =>
      keys.some((value) => current.includes(value))
        ? current.filter((value) => !keys.includes(value))
        : [...new Set([...current, ...keys])],
    );
  }
  const query = search.trim().toLocaleLowerCase();
  const visible = [
    ...METAS.map((meta) => meta.key),
    ...selectedRows([...(defaults ? [] : tools), ...selection]).filter(
      (key) => !METAS.some((meta) => meta.key === key),
    ),
  ].filter((key) => {
    const matchesCategory =
      category === "all" ||
      (category === "selected" && pending.includes(key)) ||
      Object.entries(CATEGORIES).some(([name, keys]) => name === category && keys.includes(key));
    return (
      matchesCategory &&
      `${label(key)} ${description(key)} ${includedTools(key).join(" ")} ${keysFor(key).join(" ")}`
        .toLocaleLowerCase()
        .includes(query)
    );
  });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <div className="@container/selected space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-1">
            <h3 className="text-sm font-medium">
              {t(defaults ? "toolPicker.defaultTitle" : "toolPicker.selectedTitle", { count: selected.length })}
            </h3>
          </div>
          <DialogTrigger asChild>
            <Button type="button" size="sm" variant="outline" onClick={choose}>
              {defaults ? <SlidersHorizontal className="size-4" /> : <SquarePen className="size-4" />}
              {t(defaults ? "toolPicker.customize" : "toolPicker.edit")}
            </Button>
          </DialogTrigger>
        </div>
        {!defaults && (
          <>
            <ul
              aria-label={t("toolPicker.selectedTitle", { count: selected.length })}
              className="grid gap-2 @lg/selected:grid-cols-2 @3xl/selected:grid-cols-3"
            >
              {visibleSelected.map((key) => {
                const meta = METAS.find((meta) => meta.key === key);
                const Icon = getToolIcon(meta?.icon ?? "") ?? Wrench;
                return (
                  <li key={key} className="flex min-w-0 items-start gap-3 rounded-md border p-3">
                    <span className="bg-muted/50 flex size-8 shrink-0 items-center justify-center rounded-md">
                      <Icon aria-hidden="true" className="text-muted-foreground size-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium" title={label(key)}>
                        {label(key)}
                      </p>
                      <p className="text-muted-foreground mt-1 truncate text-xs leading-5" title={description(key)}>
                        {description(key)}
                      </p>
                    </div>
                    {selected.length > 1 && (
                      <button
                        type="button"
                        className="text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-ring flex size-6 shrink-0 items-center justify-center rounded-sm focus-visible:outline-2"
                        aria-label={t("toolPicker.remove", { name: label(key) })}
                        onClick={() => onChange(tools?.filter((value) => !keysFor(key).includes(value)) ?? null)}
                      >
                        <X className="size-3" />
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              {selected.length > 6 && (
                <Button
                  type="button"
                  variant="link"
                  className="h-auto p-0 text-xs"
                  aria-expanded={expanded}
                  onClick={() => setExpanded((value) => !value)}
                >
                  {t(expanded ? "toolPicker.collapseSelected" : "toolPicker.expandSelected", {
                    count: selected.length,
                  })}
                </Button>
              )}
              <Button
                type="button"
                variant="link"
                className="text-muted-foreground h-auto p-0 text-xs"
                onClick={() => onChange(null)}
              >
                {t("toolPicker.useDefault")}
              </Button>
            </div>
          </>
        )}
        <DialogContent className="@container/tools flex h-[min(760px,90dvh)] flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl">
          <DialogHeader className="shrink-0 px-5 pt-6 pr-12 pb-4 text-left sm:px-6 sm:pr-12">
            <DialogTitle>{t("toolPicker.title")}</DialogTitle>
            <DialogDescription className="text-xs leading-6">{t("toolPicker.hint")}</DialogDescription>
          </DialogHeader>
          <div className="shrink-0 space-y-3 border-b px-5 pb-4 sm:px-6">
            <div className="relative">
              <Search className="text-muted-foreground pointer-events-none absolute top-3 left-3 size-4" />
              <Input
                autoFocus
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-9"
                placeholder={t("toolPicker.search")}
                aria-label={t("toolPicker.search")}
              />
            </div>
            <div className="flex items-center justify-between gap-3">
              <Select value={category} onValueChange={setCategory}>
                <SelectTrigger className="w-44" aria-label={t("toolPicker.filter")}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {["all", "selected", ...Object.keys(CATEGORIES)].map((key) => (
                    <SelectItem key={key} value={key}>
                      {t(`toolPicker.categories.${key}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <span className="text-muted-foreground text-xs" role="status">
                {t("toolPicker.count", { count: pending.length })}
              </span>
            </div>
          </div>
          <div className="min-h-0 min-w-0 flex-1 overflow-y-auto p-5 sm:px-6">
            {!visible.length && (
              <div className="py-16 text-center">
                <Search className="text-muted-foreground mx-auto mb-3 size-6" />
                <p className="text-sm font-medium">{t("toolPicker.noResults")}</p>
                <p className="text-muted-foreground mt-2 text-xs">{t("toolPicker.noResultsHint")}</p>
              </div>
            )}
            <ul className="grid gap-2 @xl/tools:grid-cols-2">
              {visible.map((key) => {
                const meta = METAS.find((meta) => meta.key === key);
                const Icon = getToolIcon(meta?.icon ?? "") ?? Wrench;
                const checked = pending.includes(key);
                const members = includedTools(key);
                return (
                  <li key={key} className="relative min-w-0">
                    <button
                      type="button"
                      aria-pressed={checked}
                      aria-label={label(key)}
                      onClick={() => toggle(key)}
                      className={cn(
                        "hover:bg-muted/40 focus-visible:outline-ring flex h-full w-full items-start gap-3 rounded-sm border p-3 text-left transition-colors focus-visible:outline-2",
                        checked ? "border-foreground/70" : "border-border",
                      )}
                    >
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="flex h-5 items-center gap-2 text-sm font-medium">
                          <Icon aria-hidden="true" className="text-muted-foreground size-4 shrink-0" />
                          <span className="truncate" title={label(key)}>
                            {label(key)}
                          </span>
                          {meta?.riskLevel === "high" && (
                            <Badge variant="outline" className="text-2xs shrink-0">
                              {t("editor.tools.risk.high")}
                            </Badge>
                          )}
                        </span>
                        <span
                          className="text-muted-foreground mt-1 line-clamp-2 text-xs leading-5"
                          title={description(key)}
                        >
                          {description(key)}
                        </span>
                        {members.length > 0 && (
                          <span
                            className={cn(
                              "text-muted-foreground mt-2 block text-xs leading-5",
                              members.length > 2 && "pr-20",
                            )}
                          >
                            {members.slice(0, 2).map((name) => (
                              <span key={name} className="block truncate font-mono text-[11px]" title={name}>
                                {name}
                              </span>
                            ))}
                          </span>
                        )}
                      </span>
                    </button>
                    {members.length > 2 && (
                      <Popover>
                        <PopoverTrigger asChild>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="absolute right-2 bottom-2 h-7 px-2 text-xs"
                            aria-label={t("toolPicker.viewIncluded", { name: label(key) })}
                          >
                            {t("toolPicker.moreTools", { count: members.length - 2 })}
                          </Button>
                        </PopoverTrigger>
                        <PopoverContent align="end" className="max-w-[calc(100vw-2rem)] p-3">
                          <p className="mb-2 text-sm font-medium">
                            {label(key)} · {t("toolPicker.includes")}
                          </p>
                          <ul className="max-h-60 space-y-1 overflow-y-auto text-xs leading-5">
                            {members.map((name) => (
                              <li key={name} className="font-mono break-all">
                                {name}
                              </li>
                            ))}
                          </ul>
                        </PopoverContent>
                      </Popover>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
          <div className="shrink-0 space-y-3 border-t px-5 py-4 sm:px-6">
            <p className="text-muted-foreground text-xs leading-5">
              {t(selection.length ? "toolPicker.saveHint" : "toolPicker.emptyHint")}
            </p>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                {t("toolPicker.cancel")}
              </Button>
              <Button
                type="button"
                onClick={() => {
                  onChange(selection.length ? selection : null);
                  setOpen(false);
                }}
              >
                {t(selection.length ? "toolPicker.confirm" : "toolPicker.useDefault")}
              </Button>
            </div>
          </div>
        </DialogContent>
      </div>
    </Dialog>
  );
}
