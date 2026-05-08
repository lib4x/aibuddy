import { useCallback, useEffect, useId, useState } from "react";
import { Icon } from "@iconify/react";
import { ArrowLeft, Key, Loader2, Plus, Puzzle, Settings } from "lucide-react";

import type { McpServer } from "@zapvol/common";

import { cn } from "@/lib/utils";
import { PromptInputButton } from "@/components/ai-elements/prompt-input";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Switch } from "@/components/ui/switch";
import { useRouter } from "@/context/router-context";
import { useInstallMcpServer, useMcpServerList, useSaveMcpCredential } from "@/hooks/queries/use-mcp";
import { useEnabledMcpServerIds, useTaskUIActions } from "@/stores/task-ui-store";

// ============================================================================
// Status helpers
// ============================================================================

type ServerStatus = "ready" | "needs-auth" | "not-installed";

function getServerStatus(server: McpServer): ServerStatus {
  if (server.installed && server.authorized) return "ready";
  if (server.installed && !server.authorized) return "needs-auth";
  return "not-installed";
}

const STATUS_CONFIG: Record<ServerStatus, { label: string; color: string; dotColor: string }> = {
  ready: { label: "Ready", color: "text-emerald-600 dark:text-emerald-400", dotColor: "bg-emerald-500" },
  "needs-auth": { label: "Needs authorization", color: "text-amber-600 dark:text-amber-400", dotColor: "bg-amber-500" },
  "not-installed": { label: "Not installed", color: "text-muted-foreground", dotColor: "bg-muted-foreground/40" },
};

// ============================================================================
// Inline credential form
// ============================================================================

function CredentialForm({
  server,
  onBack,
  onSave,
  saving,
}: {
  server: McpServer;
  onBack: () => void;
  onSave: (credentials: Record<string, string>) => void;
  saving: boolean;
}) {
  const id = useId();
  const [values, setValues] = useState<Record<string, string>>({});
  const fields = server.authSchema ?? [];
  const allFilled = fields.filter((f) => f.required).every((f) => values[f.key]?.trim());

  return (
    <div className="flex flex-col gap-3 p-3">
      <button
        type="button"
        onClick={onBack}
        className="text-muted-foreground hover:text-foreground flex items-center gap-1.5 text-xs transition-colors"
      >
        <ArrowLeft className="size-3.5" />
        <span>Back</span>
      </button>

      <div className="flex items-center gap-2">
        <div className="bg-muted flex size-6 shrink-0 items-center justify-center rounded-md">
          {server.icon ? (
            <Icon icon={server.icon} className="size-3.5" />
          ) : (
            <Puzzle className="text-muted-foreground size-3.5" />
          )}
        </div>
        <div>
          <p className="text-[13px] font-medium">{server.displayName}</p>
          <p className="text-muted-foreground text-[11px]">Enter credentials to connect</p>
        </div>
      </div>

      {fields.map((field) => {
        const fieldId = `${id}-${field.key}`;
        return (
          <div key={field.key} className="space-y-1.5">
            <Label htmlFor={fieldId} className="text-xs">
              {field.label}
              {field.required && <span className="text-destructive ml-0.5">*</span>}
            </Label>
            <Input
              id={fieldId}
              type={field.type === "password" ? "password" : "text"}
              placeholder={field.placeholder}
              value={values[field.key] ?? ""}
              onChange={(e) => setValues((p) => ({ ...p, [field.key]: e.target.value }))}
              className="h-8 text-xs"
            />
            {field.helpUrl && (
              <a
                href={field.helpUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary text-[11px] hover:underline"
              >
                How to get this?
              </a>
            )}
          </div>
        );
      })}

      <div className="flex justify-end gap-2 pt-1">
        <Button variant="ghost" size="sm" onClick={onBack}>
          Cancel
        </Button>
        <Button size="sm" onClick={() => onSave(values)} disabled={!allFilled || saving}>
          {saving && <Loader2 className="size-3.5 animate-spin" />}
          Connect
        </Button>
      </div>
    </div>
  );
}

// ============================================================================
// Server item row
// ============================================================================

function McpServerItem({
  server,
  enabled,
  onToggle,
  onAction,
  installing,
}: {
  server: McpServer;
  enabled: boolean;
  onToggle: () => void;
  onAction: () => void;
  installing: boolean;
}) {
  const status = getServerStatus(server);
  const config = STATUS_CONFIG[status];

  return (
    <div className="hover:bg-accent/50 flex h-9 items-center gap-2 rounded-md px-2 transition-colors">
      <div className="bg-muted relative flex size-6 shrink-0 items-center justify-center rounded-md">
        {server.icon ? (
          <Icon icon={server.icon} className="size-3.5" />
        ) : (
          <Puzzle className="text-muted-foreground size-3.5" />
        )}
        <span
          className={cn(
            "ring-popover absolute -right-0.5 -bottom-0.5 size-1.5 rounded-full ring-[1.5px]",
            config.dotColor,
          )}
        />
      </div>

      <p className="min-w-0 flex-1 truncate text-[13px] leading-none font-medium">{server.displayName}</p>

      {status === "ready" ? (
        <Switch checked={enabled} onCheckedChange={onToggle} className="scale-90" />
      ) : status === "needs-auth" ? (
        <Button variant="outline" size="sm" onClick={onAction} className="h-6 shrink-0 px-2 text-[11px]">
          <Key className="size-3" />
          Authorize
        </Button>
      ) : (
        <Button
          variant="outline"
          size="sm"
          onClick={onAction}
          disabled={installing}
          className="h-6 shrink-0 px-2 text-[11px]"
        >
          {installing ? <Loader2 className="size-3 animate-spin" /> : <Plus className="size-3" />}
          Install
        </Button>
      )}
    </div>
  );
}

// ============================================================================
// Main component
// ============================================================================

export function McpSelector() {
  const [open, setOpen] = useState(false);
  const [credentialTarget, setCredentialTarget] = useState<McpServer | null>(null);
  const { data, isLoading } = useMcpServerList();
  const installMutation = useInstallMcpServer();
  const saveCredentialMutation = useSaveMcpCredential();
  const { navigate } = useRouter();

  const enabledIds = useEnabledMcpServerIds();
  const { toggleMcpServer, setMcpServerEnabled, syncMcpServers } = useTaskUIActions();

  const allServers = [...(data?.system ?? []), ...(data?.user ?? [])];
  const installedServers = allServers.filter((s) => s.installed);
  const availableServers = (data?.system ?? []).filter((s) => !s.installed);

  // Single sorted list — installed/available as group headings was redundant
  // because each row's right-side affordance already telegraphs its state
  // (Switch = ready, Authorize = needs-auth, Install = not-installed). Sort
  // by status precedence (ready first, then needs-auth, then not-installed)
  // so the most-likely-to-toggle servers stay near the top.
  const STATUS_RANK: Record<ServerStatus, number> = { ready: 0, "needs-auth": 1, "not-installed": 2 };
  const sortedServers = [...installedServers, ...availableServers].sort((a, b) => {
    const rankDiff = STATUS_RANK[getServerStatus(a)] - STATUS_RANK[getServerStatus(b)];
    if (rankDiff !== 0) return rankDiff;
    return a.displayName.localeCompare(b.displayName);
  });

  // Sync: auto-enable newly authorized servers, clean up removed ones
  const authorizedIds = installedServers.filter((s) => s.authorized).map((s) => s.id);
  useEffect(() => {
    if (authorizedIds.length > 0) {
      syncMcpServers(authorizedIds);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authorizedIds.join(",")]);

  const enabledCount = installedServers.filter((s) => s.authorized && enabledIds.has(s.id)).length;
  const totalReady = installedServers.filter((s) => s.authorized).length;

  const handleAction = useCallback(
    (server: McpServer) => {
      // OAuth servers → redirect to OAuth flow
      if (server.authType === "oauth") {
        window.location.href = `/api/mcp-oauth/authorize?provider=${server.name}&mcpServerId=${server.id}`;
        return;
      }
      if (server.authType !== "none" && server.authSchema?.length) {
        setCredentialTarget(server);
        return;
      }
      // authType === "none" → install directly
      installMutation.mutate(
        { mcpServerId: server.id },
        {
          onSuccess: () => {
            setMcpServerEnabled(server.id, true);
          },
        },
      );
    },
    [installMutation, setMcpServerEnabled],
  );

  const handleSaveCredentials = useCallback(
    (credentials: Record<string, string>) => {
      if (!credentialTarget) return;

      const target = credentialTarget;
      const mutation = target.installed ? saveCredentialMutation : installMutation;

      mutation.mutate({ mcpServerId: target.id, credentials } as never, {
        onSuccess: () => {
          setCredentialTarget(null);
          setMcpServerEnabled(target.id, true);
        },
      });
    },
    [credentialTarget, installMutation, saveCredentialMutation, setMcpServerEnabled],
  );

  // Hide button when no MCP data
  if (!isLoading && allServers.length === 0 && availableServers.length === 0) {
    return null;
  }

  return (
    <Popover
      open={open}
      onOpenChange={(v) => {
        setOpen(v);
        if (!v) setCredentialTarget(null);
      }}
    >
      <PopoverTrigger asChild>
        <PromptInputButton>
          <Icon icon="mdi:puzzle-outline" className={cn("size-4", enabledCount > 0 && "text-primary")} />
        </PromptInputButton>
      </PopoverTrigger>

      <PopoverContent side="top" align="start" className="w-96 p-0" onOpenAutoFocus={(e) => e.preventDefault()}>
        {credentialTarget ? (
          <CredentialForm
            server={credentialTarget}
            onBack={() => setCredentialTarget(null)}
            onSave={handleSaveCredentials}
            saving={installMutation.isPending || saveCredentialMutation.isPending}
          />
        ) : (
          <div className="flex flex-col">
            {/* Header — same shape as the skill picker for visual consistency
                across the three task-input popovers (icon + uppercase label
                + right-aligned count / action). */}
            <div className="flex items-center gap-2 border-b px-3 py-2.5">
              <Puzzle className="text-primary/70 size-3.5 shrink-0" aria-hidden />
              <span className="text-muted-foreground/90 text-[11px] font-medium tracking-[0.08em] uppercase">
                MCP Servers
              </span>
              {totalReady > 0 && (
                <span className="text-muted-foreground/60 text-[11px] tabular-nums">
                  {enabledCount}/{totalReady}
                </span>
              )}
              {totalReady > 1 && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-muted-foreground ml-auto h-6 px-1.5 text-[11px]"
                  onClick={() => {
                    const allEnabled = installedServers.filter((s) => s.authorized).every((s) => enabledIds.has(s.id));
                    for (const s of installedServers.filter((s) => s.authorized)) {
                      setMcpServerEnabled(s.id, !allEnabled);
                    }
                  }}
                >
                  {installedServers.filter((s) => s.authorized).every((s) => enabledIds.has(s.id))
                    ? "Disable all"
                    : "Enable all"}
                </Button>
              )}
            </div>

            <ScrollArea className={cn(sortedServers.length > 8 ? "h-80" : "")}>
              {sortedServers.length > 0 && (
                <div className="p-1">
                  {sortedServers.map((server) => (
                    <McpServerItem
                      key={server.id}
                      server={server}
                      enabled={enabledIds.has(server.id)}
                      onToggle={() => toggleMcpServer(server.id)}
                      onAction={() => handleAction(server)}
                      installing={installMutation.isPending}
                    />
                  ))}
                </div>
              )}

              {/* Loading */}
              {isLoading && (
                <div className="flex items-center justify-center py-6">
                  <Loader2 className="text-muted-foreground size-4 animate-spin" />
                </div>
              )}

              {/* Empty */}
              {!isLoading && sortedServers.length === 0 && (
                <div className="px-3 py-6 text-center">
                  <Puzzle className="text-muted-foreground/40 mx-auto mb-1.5 size-6" />
                  <p className="text-muted-foreground text-xs">No MCP servers configured</p>
                  <p className="text-muted-foreground/60 mt-0.5 text-[11px]">
                    Add servers in settings to extend agent capabilities
                  </p>
                </div>
              )}
            </ScrollArea>

            {/* Footer link */}
            <div className="border-t px-3 py-2">
              <button
                onClick={() => {
                  setOpen(false);
                  navigate("/toolkit/mcp");
                }}
                className="text-muted-foreground hover:text-foreground flex items-center gap-1.5 text-[11px] transition-colors"
              >
                <Settings className="size-3" />
                Manage MCP servers
              </button>
            </div>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
