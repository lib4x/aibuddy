import { useLayoutEffect, useRef, useState, type ReactElement } from "react";
import { Search } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { Pagination } from "@/components/pagination";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { ScrollArea } from "@/components/ui/scroll-area";
import { SegmentedControl } from "@/components/ui/segmented-control";

export interface MemberPickerOption {
  id: string;
  name: string;
  email?: string | null;
  detail?: string;
  detailTitle?: string;
  searchText?: string;
  disabled?: boolean;
}

export interface MemberPickerProps {
  options: MemberPickerOption[];
  value: string[];
  onChange: (ids: string[]) => void;
  disabled?: boolean;
  className?: string;
}

/** Controlled selection surface. Candidate eligibility and persistence belong to the caller. */
export function MemberPicker({ options, value, onChange, disabled = false, className }: MemberPickerProps) {
  const { t } = useTranslation("common");
  const [search, setSearch] = useState(""),
    [filter, setFilter] = useState("all"),
    [page, setPage] = useState(1),
    [pageSize, setPageSize] = useState(20);
  const viewport = useRef<HTMLDivElement>(null);
  const selected = new Set(value);
  const candidates = options.filter(
    (member) =>
      (filter === "all" || selected.has(member.id)) &&
      `${member.name} ${member.email ?? ""} ${member.id} ${member.searchText ?? ""}`
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
  );
  const currentPage = Math.min(page, Math.max(1, Math.ceil(candidates.length / pageSize)));
  useLayoutEffect(() => {
    if (viewport.current) viewport.current.scrollTop = 0;
  }, [search, filter, currentPage, pageSize]);
  return (
    <div className={cn("flex h-96 min-h-0 min-w-0 flex-col", className)} data-testid="member-picker">
      <div className="shrink-0 space-y-2 px-3 pb-3">
        <InputGroup>
          <InputGroupAddon>
            <Search className="size-4" />
          </InputGroupAddon>
          <InputGroupInput
            value={search}
            aria-label={t("memberPicker.search")}
            placeholder={t("memberPicker.search")}
            disabled={disabled}
            onChange={(event) => {
              setSearch(event.target.value);
              setPage(1);
            }}
          />
        </InputGroup>
        <SegmentedControl
          value={filter}
          onChange={(next) => {
            setFilter(next);
            setPage(1);
          }}
          size="sm"
          options={[
            { value: "all", label: t("memberPicker.all"), badge: options.length },
            { value: "selected", label: t("memberPicker.selected"), badge: value.length },
          ]}
        />
      </div>
      <ScrollArea
        className="min-h-0 flex-1"
        viewportRef={viewport}
        viewportProps={{ className: "px-1 overscroll-contain" }}
      >
        {candidates.slice((currentPage - 1) * pageSize, currentPage * pageSize).map((member) => (
          <label
            key={member.id}
            className={`my-0.5 flex min-w-0 items-center gap-3 rounded-md px-2 py-2.5 ${disabled || member.disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer"} ${selected.has(member.id) ? "bg-primary/5" : "hover:bg-muted/30"}`}
          >
            <Checkbox
              aria-label={member.name}
              disabled={disabled || member.disabled}
              checked={selected.has(member.id)}
              onCheckedChange={(checked) => {
                if (!disabled && !member.disabled)
                  onChange(
                    checked === true ? [...new Set([...value, member.id])] : value.filter((id) => id !== member.id),
                  );
              }}
            />
            <Avatar className="size-7">
              <AvatarFallback className="text-[10px]">{member.name.slice(0, 2)}</AvatarFallback>
            </Avatar>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-xs font-medium">{member.name}</span>
              <span className="text-muted-foreground mt-0.5 block truncate text-[11px]">
                {member.email ?? member.id}
              </span>
            </span>
            {member.detail && (
              <span
                className="text-muted-foreground hidden max-w-32 truncate text-[10px] sm:block"
                title={member.detailTitle ?? member.detail}
              >
                {member.detail}
              </span>
            )}
          </label>
        ))}
        {!candidates.length && (
          <p className="text-muted-foreground py-10 text-center text-xs">{t("memberPicker.empty")}</p>
        )}
      </ScrollArea>
      <div className="bg-muted/25 shrink-0 px-3 py-3">
        <Pagination
          page={currentPage}
          pageSize={pageSize}
          total={candidates.length}
          onPageChange={setPage}
          onPageSizeChange={(size) => {
            setPageSize(size);
            setPage(1);
          }}
          simple
          disabled={disabled}
        />
      </div>
    </div>
  );
}

export interface MemberPickerDialogProps extends Omit<MemberPickerProps, "onChange" | "className"> {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: (ids: string[]) => void;
  title: string;
  description?: string;
  trigger?: ReactElement;
}

/** Transactional dialog wrapper: confirm commits to the caller, all dismissals discard local changes. */
export function MemberPickerDialog({
  open,
  onOpenChange,
  onConfirm,
  options,
  value,
  disabled = false,
  title,
  description,
  trigger,
}: MemberPickerDialogProps) {
  const { t } = useTranslation("common");
  const [selected, setSelected] = useState(value);
  const wasOpen = useRef(false);
  useLayoutEffect(() => {
    if (open && !wasOpen.current) setSelected([...value]);
    wasOpen.current = open;
  }, [open, value]);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next || !disabled) onOpenChange(next);
      }}
    >
      {trigger && <DialogTrigger asChild>{trigger}</DialogTrigger>}
      <DialogContent
        className="flex h-[min(640px,calc(100dvh-2rem))] min-h-0 flex-col gap-0 overflow-hidden p-0 sm:max-w-xl"
        data-testid="member-picker-dialog"
      >
        <DialogHeader className="shrink-0 px-5 pt-5 pb-3 text-left">
          <DialogTitle className="pr-8 text-base">{title}</DialogTitle>
          <DialogDescription className="text-xs">{description ?? t("memberPicker.help")}</DialogDescription>
        </DialogHeader>
        <MemberPicker
          options={options}
          value={selected}
          onChange={setSelected}
          disabled={disabled}
          className="h-auto flex-1 px-2"
        />
        <footer className="bg-muted/25 flex shrink-0 items-center justify-between gap-2 px-5 pb-3">
          <span className="text-muted-foreground text-xs">{t("memberPicker.count", { count: selected.length })}</span>
          <div className="flex gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
              {t("memberPicker.cancel")}
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={disabled}
              onClick={() => {
                if (!disabled) {
                  onConfirm(selected);
                  onOpenChange(false);
                }
              }}
            >
              {t("memberPicker.confirm")}
            </Button>
          </div>
        </footer>
      </DialogContent>
    </Dialog>
  );
}
