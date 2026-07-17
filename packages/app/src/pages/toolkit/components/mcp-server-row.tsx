import { useId, useState } from "react";
import { Icon } from "@iconify/react";
import { Loader2, Puzzle, Settings, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { McpServer } from "@zapvol/common";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";

// ============================================================================
// Credential dialog
// ============================================================================

function CredentialDialog({
  server,
  open,
  onOpenChange,
  onSave,
  saving,
}: {
  server: McpServer;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onSave: (credentials: Record<string, string>) => void;
  saving: boolean;
}) {
  const { t } = useTranslation("toolkit");
  const id = useId();
  const [values, setValues] = useState<Record<string, string>>({});
  const fields = server.authSchema ?? [];
  const allFilled = fields.filter((f) => f.required).every((f) => values[f.key]?.trim());

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {t("mcpServer.configure")} {server.displayName}
          </DialogTitle>
          <DialogDescription>{t("mcpServer.provideCredentials")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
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
                  aria-label={field.label}
                  type={field.type === "password" ? "password" : "text"}
                  placeholder={field.placeholder}
                  value={values[field.key] ?? ""}
                  onChange={(e) => setValues((p) => ({ ...p, [field.key]: e.target.value }))}
                />
                {field.helpUrl && (
                  <a
                    href={field.helpUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-primary text-xs hover:underline"
                  >
                    {t("mcpServer.howToGet")}
                  </a>
                )}
              </div>
            );
          })}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("mcp.cancel")}
          </Button>
          <Button onClick={() => onSave(values)} disabled={!allFilled || saving}>
            {saving && <Loader2 className="size-3.5 animate-spin" />}
            {t("mcpForm.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ============================================================================
// Server row (recommended / system servers)
// ============================================================================

export function McpServerRow({
  server,
  onInstall,
  onUninstall,
  onEdit,
  onOpen,
  onToggle,
  installing,
  uninstalling,
}: {
  server: McpServer;
  onInstall: (credentials: Record<string, string>) => void;
  onUninstall: () => void;
  onEdit?: () => void;
  onOpen?: () => void;
  onToggle: (enabled: boolean) => void;
  installing: boolean;
  uninstalling: boolean;
}) {
  const { t } = useTranslation("toolkit");
  const [credentialOpen, setCredentialOpen] = useState(false);
  const [confirmUninstall, setConfirmUninstall] = useState(false);

  const isStdio = server.transportType === "stdio";
  const needsCredentialInput = !["none", "oauth"].includes(server.authType);
  const needsAuth = server.authType !== "none";

  const handleInstallClick = () => {
    if (needsCredentialInput && server.authSchema?.length) {
      setCredentialOpen(true);
    } else {
      onInstall({});
    }
  };

  const meta = (
    <div className="flex items-center gap-3.5">
      <div className="bg-muted flex size-10 items-center justify-center rounded-xl">
        {server.icon ? (
          <Icon icon={server.icon} className="size-5" />
        ) : (
          <Puzzle className="text-muted-foreground size-5" />
        )}
      </div>
      <div className="text-left">
        <p className="text-sm">
          <span className="font-semibold">{server.displayName}</span>
          {server.author && (
            <span className="text-muted-foreground ml-1.5">
              {t("mcpServer.operator")} {server.author}
            </span>
          )}
        </p>
        <p className="text-muted-foreground mt-0.5 text-xs">
          {server.description}
          {isStdio && <span className="ml-1.5 opacity-60">{t("mcpServer.localOnly")}</span>}
        </p>
      </div>
    </div>
  );

  return (
    <>
      <div className="flex items-center justify-between py-4">
        {onOpen ? (
          <button type="button" onClick={onOpen} className="min-w-0 rounded-md transition-opacity hover:opacity-80">
            {meta}
          </button>
        ) : (
          meta
        )}

        {server.installed ? (
          <div className="flex items-center gap-2">
            {needsAuth && !server.authorized && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  if (server.authType === "oauth") {
                    window.location.href = `/api/mcp-oauth/authorize?provider=${server.name}&mcpServerId=${server.id}`;
                    return;
                  }
                  setCredentialOpen(true);
                }}
              >
                {t("mcpServer.authorize")}
              </Button>
            )}
            {needsAuth && server.authorized && (
              <Button
                variant="ghost"
                size="sm"
                className="text-muted-foreground"
                onClick={() => {
                  if (server.authType === "oauth") {
                    window.location.href = `/api/mcp-oauth/authorize?provider=${server.name}&mcpServerId=${server.id}`;
                    return;
                  }
                  setCredentialOpen(true);
                }}
              >
                {t("mcpServer.reauthorize")}
              </Button>
            )}
            {onEdit && (
              <Button
                variant="ghost"
                size="icon"
                className="text-muted-foreground size-8"
                onClick={onEdit}
                aria-label="Settings"
              >
                <Settings className="size-4" />
              </Button>
            )}
            <Switch checked={server.enabled} disabled={uninstalling} onCheckedChange={(checked) => onToggle(checked)} />
            <Button
              variant="ghost"
              size="icon"
              className="text-muted-foreground hover:text-destructive size-8"
              onClick={() => setConfirmUninstall(true)}
              disabled={uninstalling}
              aria-label={t("mcpServer.uninstall")}
            >
              {uninstalling ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
            </Button>
          </div>
        ) : (
          <Button variant="outline" size="sm" onClick={handleInstallClick} disabled={installing}>
            {installing ? <Loader2 className="size-3.5 animate-spin" /> : t("mcpServer.install")}
          </Button>
        )}
      </div>

      {needsCredentialInput && (
        <CredentialDialog
          server={server}
          open={credentialOpen}
          onOpenChange={setCredentialOpen}
          onSave={(credentials) => {
            onInstall(credentials);
            setCredentialOpen(false);
          }}
          saving={installing}
        />
      )}

      <Dialog open={confirmUninstall} onOpenChange={setConfirmUninstall}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("mcpServer.uninstallTitle")}</DialogTitle>
            <DialogDescription>{t("mcpServer.uninstallDescription", { name: server.displayName })}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmUninstall(false)}>
              {t("mcp.cancel")}
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                onUninstall();
                setConfirmUninstall(false);
              }}
              disabled={uninstalling}
            >
              {uninstalling && <Loader2 className="size-3.5 animate-spin" />}
              {t("mcpServer.uninstall")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
