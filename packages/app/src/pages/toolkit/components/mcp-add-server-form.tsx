import { useId, useMemo, useState } from "react";
import { ArrowLeft, Loader2, Network } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { McpServer, McpTransportConfig } from "@zapvol/common";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useMcpService } from "@/context/service-context";

import { DynamicKvList, DynamicList, genId, type KvItem, type ListItem } from "./mcp-dynamic-fields";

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

function useTransportForm(initial?: McpTransportConfig) {
  const [tab, setTab] = useState<"stdio" | "http">(
    initial?.type === "http" || initial?.type === "sse" ? "http" : "stdio",
  );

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
  const [workDir, setWorkDir] = useState("");

  const [url, setUrl] = useState(initial && initial.type !== "stdio" ? initial.url : "");
  const [headers, setHeaders] = useState<KvItem[]>(() =>
    initKvItems(initial && initial.type !== "stdio" ? initial.headers : undefined),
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
    return { type: "http", url, headers: Object.keys(h).length ? h : undefined };
  };

  const canSubmitTransport = tab === "stdio" ? !!command : !!url;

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
    workDir,
    setWorkDir,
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

function TransportFields({ form, disabled }: { form: ReturnType<typeof useTransportForm>; disabled?: boolean }) {
  const { t } = useTranslation("toolkit");
  const id = useId();
  return (
    <>
      <div className="bg-muted mb-5 flex rounded-lg p-1">
        {(["stdio", "http"] as const).map((tab) => (
          <Button
            key={tab}
            variant="ghost"
            size="sm"
            onClick={() => form.setTab(tab)}
            disabled={disabled}
            className={`h-auto flex-1 rounded-md py-2 text-sm font-medium ${
              form.tab === tab
                ? "bg-background text-foreground hover:bg-background shadow-sm"
                : "text-muted-foreground hover:bg-transparent"
            }`}
          >
            {tab === "stdio" ? t("mcpForm.stdioTab") : t("mcpForm.httpTab")}
          </Button>
        ))}
      </div>

      {form.tab === "stdio" ? (
        <div className="space-y-5">
          <div>
            <Label htmlFor={`${id}-command`} className="text-sm font-medium">
              {t("mcpForm.commandLabel")}
            </Label>
            <Input
              id={`${id}-command`}
              className="mt-1.5"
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
          <div>
            <Label htmlFor={`${id}-workdir`} className="text-sm font-medium">
              {t("mcpForm.workingDir")}
            </Label>
            <Input
              id={`${id}-workdir`}
              className="mt-1.5"
              placeholder="~/code"
              value={form.workDir}
              onChange={(e) => form.setWorkDir(e.target.value)}
              disabled={disabled}
            />
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          <div>
            <Label htmlFor={`${id}-url`} className="text-sm font-medium">
              {t("mcpForm.urlLabel")}
            </Label>
            <Input
              id={`${id}-url`}
              className="mt-1.5"
              placeholder="https://mcp.example.com/sse"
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
  const mcp = useMcpService();
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ success: boolean; tools?: string[]; error?: string } | null>(null);

  const test = async (transport: McpTransportConfig) => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await mcp.discoverTransport(transport);
      setTestResult({ success: true, tools: res.tools });
    } catch (err) {
      setTestResult({ success: false, error: err instanceof Error ? err.message : "Connection failed" });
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
  testResult,
}: {
  disabled: boolean;
  onTest: () => void;
  testing: boolean;
  testResult: { success: boolean; tools?: string[]; error?: string } | null;
}) {
  const { t } = useTranslation("toolkit");
  return (
    <div className="flex items-center gap-2">
      <Button variant="outline" size="sm" onClick={onTest} disabled={testing || disabled}>
        {testing ? <Loader2 className="size-4 animate-spin" /> : <Network className="size-4" />}
        {t("mcpForm.test")}
      </Button>
      {testResult?.success && (
        <span className="text-xs text-green-600">
          {t("mcpForm.toolsFound", { count: testResult.tools?.length ?? 0 })}
        </span>
      )}
      {testResult && !testResult.success && <span className="text-destructive text-xs">{testResult.error}</span>}
    </div>
  );
}

// ============================================================================
// Main form (create + edit)
// ============================================================================

export function McpAddServerForm({
  editingServer,
  readOnly,
  onBack,
  onSave,
  onUpdate,
  saving,
}: {
  editingServer?: McpServer;
  readOnly?: boolean;
  onBack: () => void;
  onSave: (data: { name: string; displayName: string; transport: McpTransportConfig }) => void;
  onUpdate?: (data: { id: string; displayName: string; transport: McpTransportConfig }) => void;
  saving: boolean;
}) {
  const { t } = useTranslation("toolkit");
  const isEditing = !!editingServer;
  const id = useId();
  const [inputMode, setInputMode] = useState<"form" | "json">("form");

  const [name, setName] = useState(editingServer?.name ?? "");
  const [displayName, setDisplayName] = useState(editingServer?.displayName ?? "");
  const transportForm = useTransportForm(editingServer?.transport);
  const { testing, testResult, test } = useTestConnection();
  const canSubmitForm = (isEditing || name) && displayName && transportForm.canSubmitTransport;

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
      if (parsed.command) {
        return { type: "stdio" as const, command: parsed.command, args: parsed.args, env: parsed.env };
      }
      if (parsed.type && (parsed.url || parsed.command)) {
        return parsed as McpTransportConfig;
      }
      if (parsed.transport) {
        return parsed.transport as McpTransportConfig;
      }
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
    if (isEditing && onUpdate) {
      onUpdate({ id: editingServer.id, displayName, transport });
    } else {
      onSave({ name, displayName: displayName || name, transport });
    }
  };

  const handleJsonSave = () => {
    const transport = parseJson();
    if (!transport) return;
    if (isEditing && onUpdate) {
      onUpdate({ id: editingServer.id, displayName: jsonName, transport });
    } else {
      onSave({ name: jsonName, displayName: jsonName, transport });
    }
  };

  return (
    <div>
      <Button variant="ghost" size="sm" onClick={onBack} className="text-muted-foreground mb-6">
        <ArrowLeft className="size-4" />
        {t("mcpForm.back")}
      </Button>

      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-xl font-bold">
            {readOnly ? t("mcpForm.serverDetails") : isEditing ? t("mcpForm.editServer") : t("mcpForm.connectCustom")}
          </h2>
        </div>
        <div className="bg-muted flex rounded-lg p-1">
          {(["form", "json"] as const).map((m) => (
            <Button
              key={m}
              variant="ghost"
              size="sm"
              onClick={() => setInputMode(m)}
              className={`h-auto rounded-md px-3 py-1.5 text-xs font-medium ${
                inputMode === m
                  ? "bg-background text-foreground hover:bg-background shadow-sm"
                  : "text-muted-foreground hover:bg-transparent"
              }`}
            >
              {m === "form" ? t("mcpForm.form") : t("mcpForm.json")}
            </Button>
          ))}
        </div>
      </div>

      {inputMode === "form" ? (
        <>
          <div className="border-border mt-8 rounded-xl border px-6 pt-5 pb-6">
            <div className="mb-4 grid grid-cols-2 gap-4">
              <div>
                <Label htmlFor={`${id}-name`} className="text-sm font-medium">
                  {t("mcpForm.nameLabel")}
                </Label>
                <Input
                  id={`${id}-name`}
                  className="mt-1.5"
                  placeholder={t("mcpForm.namePlaceholder")}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  disabled={isEditing || readOnly}
                />
                {isEditing && !readOnly && (
                  <p className="text-muted-foreground mt-1 text-xs">{t("mcpForm.nameCannotChange")}</p>
                )}
              </div>
              <div>
                <Label htmlFor={`${id}-display-name`} className="text-sm font-medium">
                  {t("mcpForm.displayNameLabel")}
                </Label>
                <Input
                  id={`${id}-display-name`}
                  className="mt-1.5"
                  placeholder={t("mcpForm.displayNamePlaceholder")}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  disabled={readOnly}
                />
              </div>
            </div>
            <TransportFields form={transportForm} disabled={readOnly} />
          </div>
          {!readOnly && (
            <div className="mt-5 flex items-center justify-between">
              <TestConnectionButton
                disabled={!transportForm.canSubmitTransport}
                onTest={() => test(transportForm.buildTransport())}
                testing={testing}
                testResult={testResult}
              />
              <Button onClick={handleFormSave} disabled={!canSubmitForm || saving}>
                {saving && <Loader2 className="size-3.5 animate-spin" />}
                {isEditing ? t("mcpForm.update") : t("mcpForm.save")}
              </Button>
            </div>
          )}
        </>
      ) : (
        <>
          <div className="border-border mt-8 rounded-xl border px-6 pt-5 pb-6">
            {!isEditing && (
              <div className="mb-4">
                <Label htmlFor={`${id}-json-name`} className="text-sm font-medium">
                  {t("mcpForm.nameLabel")}
                </Label>
                <Input
                  id={`${id}-json-name`}
                  className="mt-1.5"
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
                  className="mt-1.5"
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
                className="border-input bg-background mt-1.5 w-full rounded-lg border p-3 font-mono text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none"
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
            <div className="mt-5 flex items-center justify-between">
              <TestConnectionButton
                disabled={!canSubmitJson}
                onTest={() => {
                  const parsed = parseJson();
                  if (parsed) jsonTest(parsed);
                }}
                testing={jsonTesting}
                testResult={jsonTestResult}
              />
              <Button onClick={handleJsonSave} disabled={!canSubmitJson || saving}>
                {saving && <Loader2 className="size-3.5 animate-spin" />}
                {isEditing ? t("mcpForm.update") : t("mcpForm.save")}
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
