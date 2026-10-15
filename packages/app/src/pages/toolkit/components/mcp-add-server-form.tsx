import { useId, useMemo, useState } from "react";
import { ArrowLeft, BugPlay, Loader2, Save } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { McpServer, McpTransportConfig } from "@aibuddy/common";
import { mcpTransportSchema } from "@aibuddy/common";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SaveButton } from "@/components/ui/save-button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { useMcpClient } from "@/context/service-context";

import { DynamicKvList, DynamicList, genId, type KvItem, type ListItem } from "./mcp-dynamic-fields";
import { McpIcon } from "./mcp-icon";

// ============================================================================
// Transport form hook
// ============================================================================

function initListItems(values?: string[]): ListItem[] {
  if (values?.length) return values.map((v) => ({ id: genId(), value: v }));
  return [{ id: genId(), value: "" }];
}

function initKvItems(record?: Record<string, string>, minCount = 1): KvItem[] {
  const entries = record ? Object.entries(record) : [];
  const items = entries.map(([key, value]) => ({ id: genId(), key, value }));
  while (items.length < minCount) items.push({ id: genId(), key: "", value: "" });
  return items;
}

export function useTransportForm(initial?: McpTransportConfig) {
  const [tab, setTab] = useState<"stdio" | "http" | "sse">(initial?.type ?? "http");

  const [command, setCommand] = useState(initial?.type === "stdio" ? initial.command : "");
  const [args, setArgs] = useState<ListItem[]>(() =>
    initListItems(initial?.type === "stdio" ? initial.args : undefined),
  );
  const [envVars, setEnvVars] = useState<KvItem[]>(() =>
    initKvItems(initial?.type === "stdio" ? initial.env : undefined, 2),
  );
  const [passthrough, setPassthrough] = useState<ListItem[]>(() => [
    { id: genId(), value: "" },
    { id: genId(), value: "" },
  ]);

  const [url, setUrl] = useState(initial && initial.type !== "stdio" ? initial.url : "");
  const [headers, setHeaders] = useState<KvItem[]>(() =>
    initKvItems(initial && initial.type !== "stdio" ? initial.headers : undefined, 0),
  );

  const buildTransport = (): McpTransportConfig => {
    if (tab === "stdio") {
      const a = args.map((x) => x.value).filter(Boolean);
      const e: Record<string, string> = {};
      envVars.forEach((x) => {
        if (x.key) e[x.key] = x.value;
      });
      passthrough.forEach((x) => {
        if (x.value && !(x.value in e)) e[x.value] = "";
      });
      return { type: "stdio", command, args: a.length ? a : undefined, env: Object.keys(e).length ? e : undefined };
    }
    const h: Record<string, string> = {};
    headers.forEach((x) => {
      if (x.key) h[x.key] = x.value;
    });
    return { type: tab, url, headers: Object.keys(h).length ? h : undefined };
  };

  const canSubmitTransport = tab === "stdio" ? Boolean(command.trim()) : Boolean(url.trim());

  return {
    tab,
    setTab,
    command,
    setCommand,
    args,
    setArgs,
    envVars,
    setEnvVars,
    passthrough,
    setPassthrough,

    url,
    setUrl,
    headers,
    setHeaders,
    buildTransport,
    canSubmitTransport,
  };
}

// ============================================================================
// Transport fields UI
// ============================================================================

export function TransportFields({ form, disabled }: { form: ReturnType<typeof useTransportForm>; disabled?: boolean }) {
  const { t } = useTranslation("toolkit");
  const id = useId();
  return (
    <>
      {form.tab === "stdio" ? (
        <div className="space-y-5">
          <div>
            <Label htmlFor={`${id}-command`} className="text-sm font-medium">
              {t("mcpForm.commandLabel")}
            </Label>
            <Input
              id={`${id}-command`}
              className="bg-muted/50 mt-1.5"
              placeholder="openai-dev-mcp serve-sqlite"
              value={form.command}
              onChange={(e) => form.setCommand(e.target.value)}
              disabled={disabled}
            />
          </div>
          <DynamicList
            label={t("mcpForm.arguments")}
            items={form.args}
            setItems={form.setArgs}
            addLabel={t("mcpForm.addArgument")}
            disabled={disabled}
          />
          <DynamicKvList
            label={t("mcpForm.envVars")}
            items={form.envVars}
            setItems={form.setEnvVars}
            addLabel={t("mcpForm.addEnvVar")}
            disabled={disabled}
          />
          <DynamicList
            label={t("mcpForm.envPassthrough")}
            items={form.passthrough}
            setItems={form.setPassthrough}
            addLabel={t("mcpForm.addVariable")}
            disabled={disabled}
          />
        </div>
      ) : (
        <div className="space-y-5">
          <div>
            <Label htmlFor={`${id}-url`} className="text-sm font-medium">
              {t("mcpForm.urlLabel")}
            </Label>
            <Input
              id={`${id}-url`}
              className="bg-muted/50 mt-1.5"
              placeholder="https://mcp.example.com/mcp"
              value={form.url}
              onChange={(e) => form.setUrl(e.target.value)}
              disabled={disabled}
            />
          </div>
          <DynamicKvList
            label={t("mcpForm.headers")}
            items={form.headers}
            setItems={form.setHeaders}
            addLabel={t("mcpForm.addHeader")}
            disabled={disabled}
          />
        </div>
      )}
    </>
  );
}

// ============================================================================
// Test connection
// ============================================================================

function useTestConnection() {
  const mcp = useMcpClient();
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    success: boolean;
    tools?: string[];
    error?: string;
    fingerprint: string;
  } | null>(null);

  const test = async (transport: McpTransportConfig) => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await mcp.discoverTransport(transport);
      setTestResult({ success: true, tools: res.tools, fingerprint: JSON.stringify(transport) });
    } catch (err) {
      setTestResult({
        success: false,
        error: err instanceof Error ? err.message : "Connection failed",
        fingerprint: JSON.stringify(transport),
      });
    } finally {
      setTesting(false);
    }
  };

  return { testing, testResult, test };
}

function TestConnectionButton({
  disabled,
  onTest,
  testing,
}: {
  disabled: boolean;
  onTest: () => void;
  testing: boolean;
}) {
  const { t } = useTranslation("toolkit");
  return (
    <Button variant="outline" size="sm" onClick={onTest} disabled={testing || disabled}>
      {testing ? <Loader2 className="size-4 animate-spin" /> : <BugPlay className="size-4" />}
      {t("mcpForm.test")}
    </Button>
  );
}

function TestConnectionResult({
  testResult,
}: {
  testResult: { success: boolean; tools?: string[]; error?: string } | null;
}) {
  const { t } = useTranslation("toolkit");
  if (!testResult) return null;
  if (testResult.success) {
    return (
      <span className="mr-auto text-xs text-green-500">
        {t("mcpForm.toolsFound", { count: testResult.tools?.length ?? 0 })}
      </span>
    );
  }
  return <span className="text-destructive mr-auto text-xs">{testResult.error}</span>;
}

// ============================================================================
// Main form (create + edit)
// ============================================================================

export function McpAddServerForm({
  editingServer,
  embedded = false,
  initialMode = "form",
  readOnly,
  onBack,
  onSave,
  onUpdate,
  saving,
}: {
  editingServer?: McpServer;
  embedded?: boolean;
  initialMode?: "form" | "json";
  readOnly?: boolean;
  onBack?: () => void;
  onSave: (data: {
    name: string;
    displayName: string;
    description?: string;
    icon?: string;
    transport: McpTransportConfig;
  }) => void;
  onUpdate?: (data: {
    id: string;
    displayName: string;
    description?: string;
    icon?: string;
    transport: McpTransportConfig;
  }) => void;
  saving: boolean;
}) {
  const { t } = useTranslation("toolkit");
  const isEditing = Boolean(editingServer);
  const id = useId();
  const [inputMode, setInputMode] = useState<"form" | "json">(initialMode);

  const [name] = useState(() => editingServer?.name ?? `mcp-${crypto.randomUUID()}`);
  const [description, setDescription] = useState(editingServer?.description ?? "");
  const [icon, setIcon] = useState(editingServer?.icon ?? "");
  const [iconError, setIconError] = useState("");
  const [displayName, setDisplayName] = useState(editingServer?.displayName ?? "");
  const transportForm = useTransportForm(editingServer?.transport);
  const { testing, testResult, test } = useTestConnection();
  const canSubmitForm = displayName.trim() && transportForm.canSubmitTransport;

  const initialJson = useMemo(() => {
    if (!editingServer?.transport) return "";
    const t = editingServer.transport;
    if (t.type === "stdio") {
      const { type: _, ...rest } = t;
      return JSON.stringify(rest, null, 2);
    }
    return JSON.stringify(t, null, 2);
  }, [editingServer]);

  const [jsonName, setJsonName] = useState(editingServer?.displayName ?? "");
  const [jsonValue, setJsonValue] = useState(initialJson);
  const [jsonError, setJsonError] = useState("");
  const { testing: jsonTesting, testResult: jsonTestResult, test: jsonTest } = useTestConnection();

  const parseJson = (): McpTransportConfig | null => {
    try {
      setJsonError("");
      const parsed = JSON.parse(jsonValue);
      const result = mcpTransportSchema.safeParse(
        parsed.transport ?? (parsed.command ? { ...parsed, type: "stdio" } : parsed),
      );
      if (result.success) return result.data;
      setJsonError(t("mcpForm.unrecognizedFormat"));
      return null;
    } catch {
      setJsonError(t("mcpForm.invalidJson"));
      return null;
    }
  };

  const canSubmitJson = (isEditing || jsonName) && jsonValue.trim();

  const handleFormSave = () => {
    const transport = transportForm.buildTransport();
    if (editingServer && onUpdate) {
      onUpdate({ id: editingServer.id, displayName, description, icon, transport });
    } else {
      onSave({ name, displayName: displayName || name, description, icon, transport });
    }
  };

  const handleJsonSave = () => {
    const transport = parseJson();
    if (!transport) return;
    if (editingServer && onUpdate) {
      onUpdate({ id: editingServer.id, displayName: jsonName, description, icon, transport });
    } else {
      onSave({ name: jsonName, displayName: jsonName, description, icon, transport });
    }
  };

  return (
    <div>
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          {onBack && !embedded && (
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={onBack}
              className="text-muted-foreground -ml-1"
              aria-label={t("mcpForm.back")}
            >
              <ArrowLeft className="size-4" />
            </Button>
          )}
          <h2 className={embedded ? "sr-only" : "text-lg font-semibold"}>
            {readOnly ? t("mcpForm.serverDetails") : isEditing ? t("mcpForm.editServer") : t("mcpForm.connectCustom")}
          </h2>
        </div>
        <SegmentedControl
          value={inputMode}
          onChange={setInputMode}
          options={[
            { value: "form", label: t("mcpForm.form") },
            { value: "json", label: t("mcpForm.json") },
          ]}
        />
      </div>

      {inputMode === "form" && (
        <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <Label htmlFor={`${id}-display-name`}>{t("connectors.serverName")}</Label>
            <Input
              id={`${id}-display-name`}
              className="bg-muted/50 mt-2"
              placeholder={t("mcpForm.displayNamePlaceholder")}
              value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
              disabled={readOnly || saving}
            />
          </div>
          <div>
            <Label htmlFor={`${id}-transport`}>{t("connectors.transport")}</Label>
            <select
              id={`${id}-transport`}
              className="border-input bg-muted/50 mt-2 h-9 w-full rounded-md border px-3 text-sm"
              value={transportForm.tab}
              disabled={readOnly || saving}
              onChange={(event) => {
                const value = event.target.value;
                if (value === "http" || value === "sse" || value === "stdio") transportForm.setTab(value);
              }}
            >
              <option value="http">HTTP</option>
              <option value="sse">SSE</option>
              <option value="stdio">stdio</option>
            </select>
          </div>
        </div>
      )}
      <div className="mt-5 space-y-5">
        <div>
          <Label htmlFor={`${id}-icon`}>{t("connectors.icon")}</Label>
          <div className="mt-2 flex items-center gap-4">
            <span className="bg-muted/50 flex size-16 shrink-0 items-center justify-center rounded-md border border-dashed">
              <McpIcon icon={icon} className="size-10 object-contain" />
            </span>
            <div className="min-w-0 space-y-2">
              <Input
                id={`${id}-icon`}
                type="file"
                accept="image/png,image/jpeg"
                disabled={readOnly || saving}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (!file) return;
                  if (!["image/png", "image/jpeg"].includes(file.type) || file.size > 1024 * 1024) {
                    setIconError(t("connectors.iconError"));
                    return;
                  }
                  setIconError("");
                  const reader = new FileReader();
                  reader.onload = () => {
                    if (typeof reader.result === "string") setIcon(reader.result);
                  };
                  reader.onerror = () => setIconError(t("connectors.iconError"));
                  reader.readAsDataURL(file);
                }}
              />
              <p className="text-muted-foreground text-xs">{t("connectors.iconHint")}</p>
            </div>
            {icon && !readOnly && (
              <Button variant="ghost" onClick={() => setIcon("")}>
                {t("connectors.removeIcon")}
              </Button>
            )}
          </div>
          {iconError && <p className="text-destructive mt-2 text-sm">{iconError}</p>}
        </div>
        <div>
          <Label htmlFor={`${id}-description`}>{t("connectors.description")}</Label>
          <textarea
            id={`${id}-description`}
            rows={3}
            value={description}
            disabled={readOnly || saving}
            onChange={(event) => setDescription(event.target.value)}
            placeholder={t("connectors.descriptionHint")}
            className="border-input bg-muted/50 focus-visible:ring-ring mt-2 w-full resize-y rounded-md border p-3 text-sm focus-visible:ring-2 focus-visible:outline-none"
          />
        </div>
      </div>
      {inputMode === "form" ? (
        <>
          <div className="mt-5 space-y-5">
            <TransportFields form={transportForm} disabled={readOnly || saving} />
          </div>
          {!readOnly && (
            <div className="bg-popover sticky bottom-0 mt-6 flex flex-wrap items-center justify-end gap-3 border-t py-4">
              {embedded && onBack && (
                <Button variant="ghost" onClick={onBack} disabled={saving}>
                  {t("mcp.cancel")}
                </Button>
              )}
              <TestConnectionResult
                testResult={
                  testResult?.fingerprint === JSON.stringify(transportForm.buildTransport()) ? testResult : null
                }
              />
              <div className="flex items-center gap-2">
                <TestConnectionButton
                  disabled={!mcpTransportSchema.safeParse(transportForm.buildTransport()).success}
                  onTest={() => test(transportForm.buildTransport())}
                  testing={testing}
                />
                <SaveButton
                  size="sm"
                  pending={saving}
                  disabled={!canSubmitForm || !mcpTransportSchema.safeParse(transportForm.buildTransport()).success}
                  icon={Save}
                  label={isEditing ? t("mcpForm.update") : t("mcpForm.save")}
                  onClick={handleFormSave}
                />
              </div>
            </div>
          )}
        </>
      ) : (
        <>
          <div className="mt-5 space-y-5">
            {!isEditing && (
              <div className="mb-4">
                <Label htmlFor={`${id}-json-name`} className="text-sm font-medium">
                  {t("mcpForm.nameLabel")}
                </Label>
                <Input
                  id={`${id}-json-name`}
                  className="bg-muted/50 mt-1.5"
                  placeholder={t("mcpForm.mcpServerName")}
                  value={jsonName}
                  onChange={(e) => setJsonName(e.target.value)}
                  disabled={readOnly}
                />
              </div>
            )}
            {isEditing && (
              <div className="mb-4">
                <Label htmlFor={`${id}-json-display`} className="text-sm font-medium">
                  {t("mcpForm.displayNameLabel")}
                </Label>
                <Input
                  id={`${id}-json-display`}
                  className="bg-muted/50 mt-1.5"
                  value={jsonName}
                  onChange={(e) => setJsonName(e.target.value)}
                  disabled={readOnly}
                />
              </div>
            )}
            <div>
              <Label htmlFor={`${id}-json-config`} className="text-sm font-medium">
                {t("mcpForm.configLabel")}
              </Label>
              <textarea
                id={`${id}-json-config`}
                className="border-input bg-background text-foreground placeholder:text-muted-foreground focus-visible:ring-ring mt-1.5 w-full rounded-lg border p-3 font-mono text-sm focus-visible:ring-2 focus-visible:outline-none"
                rows={10}
                placeholder={`{\n  "command": "npx",\n  "args": ["chrome-devtools-mcp@latest", "--autoConnect"]\n}`}
                value={jsonValue}
                onChange={(e) => {
                  setJsonValue(e.target.value);
                  setJsonError("");
                }}
                readOnly={readOnly}
              />
              {jsonError && <p className="text-destructive mt-1 text-xs">{jsonError}</p>}
              {!readOnly && (
                <p className="text-muted-foreground mt-1.5 text-xs">
                  {t("mcpForm.jsonHint", {
                    commandFormat: "{ command, args, env }",
                    transportFormat: "{ type, url, headers }",
                  })}
                </p>
              )}
            </div>
          </div>
          {!readOnly && (
            <div className="bg-popover sticky bottom-0 mt-6 flex flex-wrap items-center justify-end gap-3 border-t py-4">
              {embedded && onBack && (
                <Button variant="ghost" onClick={onBack} disabled={saving}>
                  {t("mcp.cancel")}
                </Button>
              )}
              <TestConnectionResult testResult={jsonTestResult} />
              <div className="flex items-center gap-2">
                <TestConnectionButton
                  disabled={!canSubmitJson}
                  onTest={() => {
                    const parsed = parseJson();
                    if (parsed) jsonTest(parsed);
                  }}
                  testing={jsonTesting}
                />
                <SaveButton
                  size="sm"
                  pending={saving}
                  disabled={!canSubmitJson}
                  icon={Save}
                  label={isEditing ? t("mcpForm.update") : t("mcpForm.save")}
                  onClick={handleJsonSave}
                />
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
