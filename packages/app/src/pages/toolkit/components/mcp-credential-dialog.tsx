import { useId, useState } from "react";
import { Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { McpServer } from "@aibuddy/common";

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

/**
 * Credential entry for installing / re-authorizing a credential-auth MCP server.
 * Shared by the server list (install) and the detail-pane actions (re-authorize).
 */
export function McpCredentialDialog({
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
