import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { LucideIcon } from "lucide-react";
import {
  AlertTriangle,
  CheckCircle2,
  CircleDashed,
  Clock3,
  EllipsisVertical,
  FolderOpen,
  Loader2,
  Search,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import type { RbacChangeSet } from "@aibuddy/common";
import { TablePaginationFooter } from "@aibuddy/app/components/pagination";
import { Badge } from "@aibuddy/app/components/ui/badge";
import { Button } from "@aibuddy/app/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@aibuddy/app/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@aibuddy/app/components/ui/dropdown-menu";
import {
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  Empty as SystemEmpty,
} from "@aibuddy/app/components/ui/empty";
import { FieldLabel, Field as SystemField, useFieldId } from "@aibuddy/app/components/ui/field";
import { Input } from "@aibuddy/app/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@aibuddy/app/components/ui/input-group";
import { SaveButton } from "@aibuddy/app/components/ui/save-button";
import { ScrollArea as SystemScrollArea } from "@aibuddy/app/components/ui/scroll-area";
import { SegmentedControl } from "@aibuddy/app/components/ui/segmented-control";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@aibuddy/app/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@aibuddy/app/components/ui/sheet";
import { useRolePresentation } from "@aibuddy/app/hooks/use-role-presentation";
import { cn } from "@aibuddy/app/lib/utils";
import { useRbacClient } from "@aibuddy/web-admin/context/admin-clients";
import { useAdminAction } from "@aibuddy/web-admin/hooks/use-admin-action";

export const accent = "bg-primary text-primary-foreground hover:bg-primary/90";
export const selectedClass = "bg-primary/10 text-primary";
export const businessGroupMenuClass =
  "bg-muted/25 flex min-h-0 w-44 shrink-0 flex-col border-r px-2 py-3 max-md:h-16 max-md:w-full max-md:border-r-0 max-md:border-b max-md:py-2 xl:w-48";
export const businessGroupItemClass =
  "my-0.5 flex h-9 w-full items-center justify-between gap-2 rounded-md px-3 text-left text-xs max-md:my-0 max-md:w-auto max-md:shrink-0 max-md:whitespace-nowrap";
export const linkClass = "text-primary hover:underline underline-offset-4 text-left";
export function useAccessText() {
  const { t } = useTranslation("rbac");
  return (key: string, values?: Record<string, string | number>) => t(`studio.${key}`, values ?? {});
}
export function useAccessData() {
  const client = useRbacClient();
  const canManage = useAdminAction("rbac.manage");
  const directory = useQuery({
    queryKey: ["rbac", "directory"],
    staleTime: 5000,
    queryFn: () => client.getDirectory(),
  });
  const orgs = useQuery({ queryKey: ["rbac", "orgs"], staleTime: 5000, queryFn: () => client.listOrgs() });
  const roles = useQuery({ queryKey: ["rbac", "roles"], staleTime: 5000, queryFn: () => client.listRoles() });
  const catalog = useQuery({
    queryKey: ["rbac", "catalog"],
    staleTime: Infinity,
    queryFn: () => client.listPermissionGroups(),
  });
  const rules = useQuery({ queryKey: ["rbac", "rules"], staleTime: 5000, queryFn: () => client.listRules() });
  const draft = useQuery({ enabled: canManage, queryKey: ["rbac", "draft"], queryFn: () => client.getDraft() });
  return { client, canManage, directory, orgs, roles, catalog, rules, draft };
}
export function useAccessMutation<T = void>(action: (input: T) => Promise<unknown>, silent = false) {
  const qc = useQueryClient();
  const text = useAccessText();
  return useMutation({
    mutationFn: action,
    onSuccess: async () => {
      if (!silent)
        await Promise.all([
          qc.invalidateQueries({ queryKey: ["rbac"] }),
          qc.invalidateQueries({ queryKey: ["auth", "session"] }),
        ]);
      if (!silent) toast.success(text("saved"));
    },
    onError: async (error: Error) => {
      toast.error(error.message);
      await qc.invalidateQueries({ queryKey: ["rbac"] });
    },
  });
}
export function Workspace({ children }: { children: ReactNode }) {
  return (
    <section className="card bg-card text-card-foreground flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl">
      {children}
    </section>
  );
}
export function WorkspaceHeader({
  title,
  description,
  actions,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <header className={cn("flex h-20 shrink-0 items-center justify-between gap-4 border-b px-4", className)}>
      <div className="min-w-0">
        <h1 className="truncate text-xl font-semibold tracking-tight">{title}</h1>
        {description && <div className="text-muted-foreground mt-1.5 truncate text-xs">{description}</div>}
      </div>
      <div className="flex shrink-0 items-center gap-2">{actions}</div>
    </header>
  );
}
export function Toolbar({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        "flex h-16 shrink-0 items-center gap-2 border-b px-4 max-xl:h-24 max-xl:flex-wrap max-xl:content-center max-xl:gap-2 max-xl:[&>div:first-child]:basis-full",
        className,
      )}
    >
      {children}
    </div>
  );
}
export function SearchField({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  const text = useAccessText();
  return (
    <InputGroup className="h-8 min-w-40 flex-1">
      <InputGroupAddon>
        <Search className="size-4" />
      </InputGroupAddon>
      <InputGroupInput
        aria-label={placeholder ?? text("search")}
        placeholder={placeholder ?? text("search")}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-8 text-xs"
      />
    </InputGroup>
  );
}
export function Choice({
  value,
  onChange,
  options,
  label,
}: {
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
  label: string;
}) {
  const fieldId = useFieldId();
  return (
    <Select value={"option:" + value} onValueChange={(next) => onChange(next.slice(7))}>
      <SelectTrigger
        id={fieldId}
        aria-label={label}
        size={fieldId ? "default" : "sm"}
        className={fieldId ? "w-full min-w-0" : "w-44 shrink-0 text-xs"}
      >
        <SelectValue placeholder={label} />
      </SelectTrigger>
      <SelectContent matchTriggerWidth>
        {options.map((option) => (
          <SelectItem key={option.value} value={"option:" + option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
export function Segments({
  value,
  onChange,
  items,
}: {
  value: string;
  onChange: (value: string) => void;
  items: { value: string; label: string }[];
}) {
  return <SegmentedControl value={value} onChange={onChange} options={items} className="shrink-0" />;
}
const scrollPositions = new Map<string, { top: number; left: number }>();
export function ScrollArea({
  memory,
  children,
  className = "",
  viewportClassName,
  contentClassName,
  orientation = "both",
}: {
  memory: string;
  children: ReactNode;
  className?: string;
  viewportClassName?: string;
  contentClassName?: string;
  orientation?: "vertical" | "horizontal" | "both";
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const viewport = ref.current;
    if (!viewport) return;
    const position = scrollPositions.get(memory);
    viewport.scrollTop = position?.top ?? 0;
    viewport.scrollLeft = position?.left ?? 0;
  }, [memory]);
  return (
    <SystemScrollArea
      viewportRef={ref}
      orientation={orientation}
      type="auto"
      viewportProps={{
        ...{ "data-scroll-memory": memory },
        onScroll: (e) =>
          scrollPositions.set(memory, { top: e.currentTarget.scrollTop, left: e.currentTarget.scrollLeft }),
        className: cn("overscroll-contain [overflow-anchor:none]", viewportClassName),
      }}
      className={cn("min-h-0 min-w-0 flex-1", className)}
    >
      {contentClassName ? <div className={contentClassName}>{children}</div> : children}
    </SystemScrollArea>
  );
}
export function Footer({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <footer className={cn("h-16 shrink-0 max-md:h-20 [&>div]:h-full", className)}>
      <TablePaginationFooter>
        <div className="text-muted-foreground flex w-full min-w-0 items-center justify-between gap-3 text-xs">
          {children}
        </div>
      </TablePaginationFooter>
    </footer>
  );
}
export function Empty({
  loading = false,
  error,
  retry,
}: {
  loading?: boolean;
  error?: Error | null;
  retry?: () => void;
}) {
  const text = useAccessText(),
    Icon = loading ? Loader2 : error ? AlertTriangle : FolderOpen;
  return (
    <SystemEmpty role={error ? "alert" : "status"} className="min-h-40">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Icon className={cn("size-5", loading && "animate-spin", error && "text-destructive")} />
        </EmptyMedia>
        <EmptyDescription>{error?.message ?? text(loading ? "loading" : "empty")}</EmptyDescription>
      </EmptyHeader>
      {error && retry && (
        <EmptyContent>
          <Button variant="outline" size="sm" onClick={retry}>
            {text("retry")}
          </Button>
        </EmptyContent>
      )}
    </SystemEmpty>
  );
}
export function Modal({
  title,
  description,
  children,
  onClose,
  wide = false,
  footer,
  drawer = false,
  className,
  memory,
}: {
  title: ReactNode;
  description?: ReactNode;
  wide?: boolean;
  footer?: ReactNode;
  children: ReactNode;
  onClose: () => void;
  drawer?: boolean;
  className?: string;
  memory?: string;
}) {
  const text = useAccessText();
  if (drawer)
    return (
      <AccessDrawer title={title} description={description} onClose={onClose} footer={footer} memory={memory}>
        {children}
      </AccessDrawer>
    );
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        className={cn(
          "grid max-h-[85dvh] grid-rows-[auto_minmax(0,1fr)_auto] gap-0 overflow-hidden p-0",
          wide ? "sm:max-w-3xl" : "sm:max-w-xl",
          className,
        )}
      >
        <DialogHeader className="px-6 pt-6 pb-4 text-left">
          <DialogTitle className="pr-8 leading-relaxed break-words">{title}</DialogTitle>
          <DialogDescription className={description ? "line-clamp-2 break-words" : "sr-only"}>
            {description ?? text("dialogHelp")}
          </DialogDescription>
        </DialogHeader>
        <ScrollArea
          memory={memory ?? `dialog:${typeof title === "string" ? title : "details"}`}
          className="min-h-0"
          viewportClassName="px-6 py-4"
        >
          {children}
        </ScrollArea>
        <DialogFooter className="bg-muted/25 shrink-0 px-6 py-4">
          {footer || (
            <Button variant="outline" onClick={onClose}>
              {text("close")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
export function AccessDrawer({
  title,
  description,
  children,
  footer,
  onClose,
  memory = "member-panel",
}: {
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  onClose: () => void;
  memory?: string;
}) {
  const text = useAccessText();
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent variant="island" className="sm:max-w-[560px]">
        <SheetHeader className="shrink-0 px-6 pt-6 pb-4 text-left">
          <SheetDescription className="truncate pr-6 text-[11px]">
            {description ?? text("memberDetails")}
          </SheetDescription>
          <SheetTitle className="pr-6 text-base">{title}</SheetTitle>
        </SheetHeader>
        <ScrollArea memory={memory} orientation="vertical" viewportClassName="px-6 pb-5">
          {children}
        </ScrollArea>
        <footer className="bg-muted/25 flex min-h-16 shrink-0 items-center justify-end gap-2 px-6 py-3">
          {footer ?? (
            <Button variant="outline" onClick={onClose}>
              {text("close")}
            </Button>
          )}
        </footer>
      </SheetContent>
    </Sheet>
  );
}
export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <SystemField className="min-w-0 gap-2">
      <FieldLabel>{label}</FieldLabel>
      {children}
    </SystemField>
  );
}
export function Status({ value, label }: { value: string; label?: string }) {
  const text = useAccessText();
  const success = ["active", "enabled", "applied", "success"].includes(value);
  const danger = ["rejected", "failed"].includes(value);
  const pending = ["pending", "submitted", "conflict", "needs_review"].includes(value);
  const Icon = success ? CheckCircle2 : danger ? XCircle : pending ? Clock3 : CircleDashed;
  return (
    <Badge
      variant="secondary"
      className={`${success ? "bg-[var(--token-success)]/12 text-[var(--token-success-dark)] dark:text-[var(--token-success)]" : danger ? "bg-destructive/10 text-destructive" : pending ? "bg-[var(--token-warning)]/10 text-[var(--token-warning-dark)] dark:text-[var(--token-warning)]" : "bg-muted text-muted-foreground"}`}
    >
      <Icon className="size-3.5" />
      {label ?? text(`status.${value}`)}
    </Badge>
  );
}
export function MoreMenu({
  items,
}: {
  items: { label: string; onClick: () => void; icon?: LucideIcon; destructive?: boolean; disabled?: boolean }[];
}) {
  const text = useAccessText();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={text("more")}>
          <EllipsisVertical className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {items.map((item, i) => (
          <DropdownMenuItem
            key={i}
            disabled={item.disabled}
            onSelect={item.onClick}
            className={item.destructive ? "text-destructive" : ""}
          >
            {item.icon && <item.icon className="size-4" />}
            {item.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
export function countDraftChanges(draft?: RbacChangeSet): number {
  return (
    (draft?.createdRoles?.length ?? 0) +
    (draft?.createdPermissions?.length ?? 0) +
    (draft?.rolePermissions?.grant.length ?? 0) +
    (draft?.rolePermissions?.revoke.length ?? 0) +
    (draft?.manualGrants?.assign.length ?? 0) +
    (draft?.manualGrants?.unassign.length ?? 0) +
    (draft?.rules?.create.length ?? 0) +
    (draft?.rules?.update.length ?? 0) +
    (draft?.rules?.disable.length ?? 0)
  );
}

export function DraftFooter({
  draft,
  client,
  canManage,
  busy = false,
}: {
  draft?: RbacChangeSet;
  client: ReturnType<typeof useRbacClient>;
  canManage: boolean;
  busy?: boolean;
}) {
  const presentRole = useRolePresentation();
  const text = useAccessText();
  const version = useQuery({ queryKey: ["rbac", "directory"], queryFn: () => client.getDirectory() });
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const submit = useAccessMutation(() => client.submitDraft(reason));
  const clear = useAccessMutation(() => client.clearDraft());
  const count = countDraftChanges(draft);
  const { t } = useTranslation("rbac");
  const roles = useQuery({ queryKey: ["rbac", "roles"], queryFn: () => client.listRoles() });
  const roleName = (id: string) =>
    presentRole(
      roles.data?.find((role) => role.id === id) ??
        draft?.createdRoles?.find((role) => role.id === id) ?? { id, name: id },
    ).name;
  const userName = (id: string) => version.data?.users.find((user) => user.id === id)?.name ?? id;
  const permissionChanges = [...(draft?.rolePermissions?.grant ?? []), ...(draft?.rolePermissions?.revoke ?? [])];
  const affected = new Set([
    ...(version.data?.grants ?? [])
      .filter((grant) => permissionChanges.some((change) => change.roleId === grant.roleId))
      .map((grant) => grant.userId),
    ...(draft?.manualGrants?.assign ?? []).map((grant) => grant.userId),
    ...(draft?.manualGrants?.unassign ?? []).map((grant) => grant.userId),
  ]);
  const changes = [
    ...(draft?.createdRoles ?? []).map((role) => ({ kind: "createRole", label: roleName(role.id) })),
    ...(draft?.rolePermissions?.grant ?? []).map((change) => ({
      kind: "draftAdd",
      label: `${roleName(change.roleId)} · ${t(`capability.${change.permissionId.replaceAll(":", "_")}`, change.permissionId)}`,
    })),
    ...(draft?.rolePermissions?.revoke ?? []).map((change) => ({
      kind: "draftRemove",
      label: `${roleName(change.roleId)} · ${t(`capability.${change.permissionId.replaceAll(":", "_")}`, change.permissionId)}`,
    })),
    ...(draft?.manualGrants?.assign ?? []).map((grant) => ({
      kind: "draftAdd",
      label: `${userName(grant.userId)} · ${roleName(grant.roleId)}`,
    })),
    ...(draft?.manualGrants?.unassign ?? []).map((grant) => ({
      kind: "draftRemove",
      label: `${userName(grant.userId)} · ${roleName(grant.roleId)}`,
    })),
  ];
  const stale = count > 0 && draft?.baseVersion !== version.data?.version;
  return (
    <>
      <Footer>
        <span className="flex items-center gap-2">
          <ShieldCheck className="size-4" />
          {stale ? text("draftStale") : count ? text("draftCount", { count }) : text("draftEmpty")}
        </span>
        <div className="flex gap-2">
          <Button
            size="sm"
            variant="ghost"
            disabled={!count || clear.isPending || !canManage || busy}
            onClick={() => clear.mutate()}
          >
            {text("discard")}
          </Button>
          <Button
            size="sm"
            className={accent}
            disabled={!count || !canManage || stale || busy}
            onClick={() => setOpen(true)}
          >
            {text("submit")}
          </Button>
        </div>
      </Footer>
      {open && (
        <Modal
          title={text("submit")}
          onClose={() => setOpen(false)}
          footer={
            <>
              <Button variant="outline" onClick={() => setOpen(false)}>
                {text("cancel")}
              </Button>
              <SaveButton
                label={text("submit")}
                pending={submit.isPending}
                disabled={!reason.trim() || stale}
                onClick={() => submit.mutate(undefined, { onSuccess: () => setOpen(false) })}
              />
            </>
          }
        >
          <div className="space-y-5">
            <p className="text-muted-foreground text-sm">{text("submitHelp", { count })}</p>
            <p className="text-muted-foreground text-xs">{text("submitAffected", { count: affected.size })}</p>
            <div className="bg-muted/40 rounded-lg px-4">
              {changes.map((change, index) => (
                <div key={index} className="flex items-center gap-4 border-b py-3 text-xs last:border-0">
                  <span className="text-muted-foreground shrink-0">{text(change.kind)}</span>
                  <span>{change.label}</span>
                </div>
              ))}
            </div>
            <Field label={text("reason")}>
              <Input value={reason} onChange={(e) => setReason(e.target.value)} />
            </Field>
          </div>
        </Modal>
      )}
    </>
  );
}
