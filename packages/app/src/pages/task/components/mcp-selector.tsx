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

      <div className="flex items-center gap-2.5">
        <div className="bg-muted flex size-8 shrink-0 items-center justify-center rounded-lg">
          {server.icon ? (
            <Icon icon={server.icon} className="size-4" />
          ) : (
            <Puzzle className="text-muted-foreground size-4" />
          )}
        </div>
        <div>
          <p className="text-sm font-medium">{server.displayName}</p>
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
    <div className="hover:bg-accent/50 flex items-center gap-2.5 rounded-lg px-2 py-2 transition-colors">
      <div className="bg-muted relative flex size-8 shrink-0 items-center justify-center rounded-lg">
        {server.icon ? (
          <Icon icon={server.icon} className="size-4" />
        ) : (
          <Puzzle className="text-muted-foreground size-4" />
        )}
        <span
          className={cn("ring-popover absolute -right-0.5 -bottom-0.5 size-2 rounded-full ring-2", config.dotColor)}
        />
      </div>

      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] leading-tight font-medium">{server.displayName}</p>
        <p className={cn("text-[11px] leading-tight", config.color)}>
          {status === "ready" && enabled && "Enabled"}
          {status === "ready" && !enabled && "Disabled"}
          {status !== "ready" && config.label}
        </p>
      </div>

      {status === "ready" ? (
        <Switch checked={enabled} onCheckedChange={onToggle} />
      ) : status === "needs-auth" ? (
        <Button variant="outline" size="sm" onClick={onAction} className="h-7 shrink-0 text-xs">
          <Key className="size-3.5" />
          Authorize
        </Button>
      ) : (
        <Button variant="outline" size="sm" onClick={onAction} disabled={installing} className="h-7 shrink-0 text-xs">
          {installing ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />}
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
        <PromptInputButton className="relative">
          <Icon icon="mdi:puzzle-outline" className="size-4" />
          {enabledCount > 0 && (
            <span className="bg-primary text-primary-foreground absolute -top-0.5 -right-0.5 flex size-3.5 items-center justify-center rounded-full text-[9px] leading-none font-bold">
              {enabledCount}
            </span>
          )}
        </PromptInputButton>
      </PopoverTrigger>

      <PopoverContent side="top" align="start" className="w-80 p-0" onOpenAutoFocus={(e) => e.preventDefault()}>
        {credentialTarget ? (
          <CredentialForm
            server={credentialTarget}
            onBack={() => setCredentialTarget(null)}
            onSave={handleSaveCredentials}
            saving={installMutation.isPending || saveCredentialMutation.isPending}
          />
        ) : (
          <div className="flex flex-col">
            {/* Header */}
            <div className="flex items-center justify-between border-b px-3 py-2.5">
              <p className="text-sm font-medium">MCP Servers</p>
              <div className="flex items-center gap-2">
                <p className="text-muted-foreground text-xs">
                  {totalReady > 0 ? `${enabledCount} of ${totalReady} enabled` : "Connect external tools"}
                </p>
                {totalReady > 1 && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-muted-foreground h-6 px-1.5 text-xs"
                    onClick={() => {
                      const allEnabled = installedServers
                        .filter((s) => s.authorized)
                        .every((s) => enabledIds.has(s.id));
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
            </div>

            <ScrollArea className={cn(allServers.length > 6 ? "h-72" : "")}>
              {/* Installed */}
              {installedServers.length > 0 && (
                <div className="p-1.5">
                  {installedServers.map((server) => (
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

              {/* Available */}
              {availableServers.length > 0 && (
                <div className="p-1.5">
                  {installedServers.length > 0 && (
                    <div className="px-2 pt-1 pb-1.5">
                      <p className="text-muted-foreground text-[11px] font-medium tracking-wider uppercase">
                        Available
                      </p>
                    </div>
                  )}
                  {availableServers.map((server) => (
                    <McpServerItem
                      key={server.id}
                      server={server}
                      enabled={false}
                      onToggle={() => {}}
                      onAction={() => handleAction(server)}
                      installing={installMutation.isPending}
                    />
                  ))}
                </div>
              )}

              {/* Loading */}
              {isLoading && (
                <div className="flex items-center justify-center py-8">
                  <Loader2 className="text-muted-foreground size-5 animate-spin" />
                </div>
              )}

              {/* Empty */}
              {!isLoading && allServers.length === 0 && availableServers.length === 0 && (
                <div className="px-3 py-8 text-center">
                  <Puzzle className="text-muted-foreground/40 mx-auto mb-2 size-8" />
                  <p className="text-muted-foreground text-xs">No MCP servers configured</p>
                  <p className="text-muted-foreground/60 mt-0.5 text-[11px]">
                    Add servers in settings to extend agent capabilities
                  </p>
                </div>
              )}
            </ScrollArea>

            {/* Footer link */}
            <div className="border-t px-3 py-2.5">
              <button
                onClick={() => {
                  setOpen(false);
                  navigate("/toolkit/mcp");
                }}
                className="text-muted-foreground hover:text-foreground flex items-center gap-2 text-xs transition-colors"
              >
                <Settings className="size-3.5" />
                Manage MCP servers
              </button>
            </div>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
