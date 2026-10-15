import { useState } from "react";
import { ArrowLeft, BugPlay, Save } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "sonner";

import type { AdminMcpTestResult, AdminSystemMcpServer, McpAuthFieldDef, McpAuthType } from "@aibuddy/common";
import { adminCreateMcpServerSchema, mcpAuthTypeSchema, mcpTransportSchema } from "@aibuddy/common";
import { NavPanelHeader } from "@aibuddy/app/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@aibuddy/app/components/layout/page-breadcrumb";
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
import { Input } from "@aibuddy/app/components/ui/input";
import { SaveButton } from "@aibuddy/app/components/ui/save-button";
import { Skeleton } from "@aibuddy/app/components/ui/skeleton";
import { TransportFields, useTransportForm } from "@aibuddy/app/pages/toolkit/components/mcp-add-server-form";
import { McpIcon } from "@aibuddy/app/pages/toolkit/components/mcp-icon";
import { useAdminClient } from "@aibuddy/web-admin/context/admin-clients";
import {
  useAdminCreateSystemMcpServer,
  useAdminSystemMcpServers,
  useAdminUpdateSystemMcpServer,
} from "@aibuddy/web-admin/hooks/use-admin-mcp";

import { McpAuthFields } from "./mcp/mcp-auth-fields";
import { McpCatalogPreview } from "./mcp/mcp-catalog-preview";

export function McpEditorPage({ id }: { id: string }) {
  const { t } = useTranslation("admin");
  const { data, isLoading, error, refetch } = useAdminSystemMcpServers();
  if (id === "new") return <McpEditor key="new" />;
  if (isLoading)
    return (
      <div className="p-6">
        <Skeleton className="h-96" />
      </div>
    );
  if (error)
    return (
      <div role="alert" className="space-y-4 p-6">
        <p>{error.message}</p>
        <Button onClick={() => void refetch()}>{t("mcpCatalog.retry")}</Button>
      </div>
    );
  const server = data?.find((item) => item.id === id);
  if (!server)
    return (
      <div className="space-y-4 p-6">
        <p>{t("mcpCatalog.notFound")}</p>
        <Button asChild variant="outline">
          <Link to="/admin/mcp">{t("mcpCatalog.back")}</Link>
        </Button>
      </div>
    );
  return <McpEditor key={server.id} initial={server} />;
}

function McpEditor({ initial }: { initial?: AdminSystemMcpServer }) {
  const { t } = useTranslation("admin");
  const navigate = useNavigate();
  const client = useAdminClient();
  const create = useAdminCreateSystemMcpServer();
  const update = useAdminUpdateSystemMcpServer();
  const [name, setName] = useState(initial?.name ?? "");
  const [displayName, setDisplayName] = useState(initial?.displayName ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [icon, setIcon] = useState(initial?.icon ?? "");
  const [author, setAuthor] = useState(initial?.author ?? "");
  const [order, setOrder] = useState(initial?.sortOrder ?? 0);
  const [authType, setAuthType] = useState<McpAuthType>(initial?.authType ?? "none");
  const [fields, setFields] = useState<McpAuthFieldDef[]>(initial?.authSchema ?? []);
  const transport = useTransportForm(initial?.transport);
  const [imageReading, setImageReading] = useState(false);
  const [validation, setValidation] = useState<string[]>([]);
  const [confirmSave, setConfirmSave] = useState(false);
  const [testing, setTesting] = useState(false);
  const [credentials, setCredentials] = useState<Record<string, string>>({});
  const [result, setResult] = useState<(AdminMcpTestResult & { fingerprint: string }) | null>(null);
  const [testError, setTestError] = useState<{ message: string; fingerprint: string } | null>(null);
  const saving = create.isPending || update.isPending;
  const needsFields = !["none", "oauth"].includes(authType);
  const input = {
    name,
    displayName,
    description,
    icon,
    author,
    sortOrder: order,
    authType,
    authSchema: needsFields ? fields : [],
    transport: transport.buildTransport(),
    enabled: false as const,
  };
  const fingerprint = JSON.stringify({ transport: input.transport, authType, credentials });
  const credentialFields =
    authType === "oauth"
      ? [{ key: "access_token", label: t("mcpCatalog.testToken"), type: "password" as const, required: true }]
      : needsFields
        ? fields
        : [];
  const save = () => {
    const parsed = adminCreateMcpServerSchema.safeParse(input);
    if (!parsed.success) {
      setConfirmSave(false);
      setValidation(parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`));
      return;
    }
    setValidation([]);
    const onError = (error: Error) => toast.error(error.message);
    if (initial) {
      const { name: _name, enabled: _enabled, ...data } = parsed.data;
      update.mutate(
        { id: initial.id, data },
        {
          onSuccess: () => {
            setConfirmSave(false);
            toast.success(t("mcpCatalog.saved"));
          },
          onError,
        },
      );
    } else
      create.mutate(parsed.data, {
        onSuccess: (server) => {
          toast.success(t("mcpCatalog.createdDraft"));
          navigate(`/admin/mcp/${server.id}`, { replace: true });
        },
        onError,
      });
  };
  const test = async () => {
    setTesting(true);
    setResult(null);
    setTestError(null);
    const testedFingerprint = fingerprint;
    try {
      const response = await client.testSystemMcpServer({ transport: input.transport, credentials, authType });
      setResult({ ...response, fingerprint: testedFingerprint });
    } catch (error) {
      setTestError({
        message: error instanceof Error ? error.message : t("mcpCatalog.testFailed"),
        fingerprint: testedFingerprint,
      });
    } finally {
      setTesting(false);
    }
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <PageBreadcrumb
            items={[
              { label: t("mcpCatalog.title"), href: "/admin/mcp" },
              { label: initial?.displayName ?? t("mcpCatalog.create") },
            ]}
          />
        }
      />
      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <Button asChild size="icon" variant="ghost" aria-label={t("mcpCatalog.back")}>
                <Link to="/admin/mcp">
                  <ArrowLeft className="size-4" />
                </Link>
              </Button>
              <h1 className="text-xl font-semibold">{initial?.displayName ?? t("mcpCatalog.create")}</h1>
              <Badge variant={initial?.enabled ? "default" : "secondary"}>
                {t(initial?.enabled ? "mcpCatalog.published" : "mcpCatalog.unpublished")}
              </Badge>
            </div>
            <SaveButton
              icon={Save}
              pending={saving}
              disabled={imageReading}
              label={t("mcpCatalog.save")}
              onClick={() => (initial?.enabled ? setConfirmSave(true) : save())}
            />
          </div>
          {initial?.enabled && <p className="bg-muted rounded-md p-3 text-sm">{t("mcpCatalog.liveWarning")}</p>}
          {validation.length > 0 && (
            <div role="alert" className="border-destructive text-destructive rounded-md border p-4 text-sm">
              <p className="font-medium">{t("mcpCatalog.fixFields")}</p>
              <ul className="mt-2 list-disc pl-5">
                {validation.map((message, index) => (
                  <li key={index}>{message}</li>
                ))}
              </ul>
            </div>
          )}
          <div className="grid items-start gap-6 lg:grid-cols-3">
            <div className="space-y-6 lg:col-span-2">
              <section className="card space-y-5 rounded-xl p-5">
                <h2 className="font-semibold">{t("mcpCatalog.basic")}</h2>
                <fieldset disabled={saving} className="space-y-5">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <label className="space-y-2 text-sm">
                      <span>{t("mcpCatalog.displayName")}</span>
                      <Input
                        value={displayName}
                        maxLength={128}
                        onChange={(event) => setDisplayName(event.target.value)}
                      />
                    </label>
                    <label className="space-y-2 text-sm">
                      <span>{t("mcpCatalog.identifier")}</span>
                      <Input
                        value={name}
                        maxLength={64}
                        disabled={Boolean(initial)}
                        placeholder="linear"
                        onChange={(event) => setName(event.target.value)}
                      />
                      <span className="text-muted-foreground block text-xs">{t("mcpCatalog.identifierHint")}</span>
                    </label>
                  </div>
                  <div className="flex flex-wrap items-center gap-4">
                    <span className="bg-muted flex size-16 shrink-0 items-center justify-center rounded-md border border-dashed">
                      <McpIcon icon={icon} className="size-10 object-contain" />
                    </span>
                    <label className="min-w-0 flex-1 space-y-2 text-sm">
                      <span>{t("mcpCatalog.icon")}</span>
                      <Input
                        type="file"
                        accept="image/png,image/jpeg"
                        disabled={imageReading}
                        onChange={(event) => {
                          const file = event.target.files?.[0];
                          event.target.value = "";
                          if (!file) return;
                          if (!["image/png", "image/jpeg"].includes(file.type) || file.size > 1024 * 1024) {
                            toast.error(t("mcpCatalog.iconHint"));
                            return;
                          }
                          setImageReading(true);
                          const reader = new FileReader();
                          reader.onload = () => {
                            if (typeof reader.result === "string") setIcon(reader.result);
                          };
                          reader.onerror = () => toast.error(t("mcpCatalog.iconError"));
                          reader.onloadend = () => setImageReading(false);
                          reader.readAsDataURL(file);
                        }}
                      />
                      <span className="text-muted-foreground block text-xs">{t("mcpCatalog.iconHint")}</span>
                    </label>
                    {icon && (
                      <Button variant="ghost" disabled={imageReading} onClick={() => setIcon("")}>
                        {t("mcpCatalog.removeIcon")}
                      </Button>
                    )}
                  </div>
                  <label className="block space-y-2 text-sm">
                    <span>{t("mcpCatalog.description")}</span>
                    <textarea
                      rows={3}
                      maxLength={10000}
                      className="border-input bg-background w-full rounded-md border p-3 text-sm"
                      value={description}
                      onChange={(event) => setDescription(event.target.value)}
                    />
                  </label>
                  <label className="block space-y-2 text-sm">
                    <span>{t("mcpCatalog.author")}</span>
                    <Input value={author} maxLength={128} onChange={(event) => setAuthor(event.target.value)} />
                  </label>
                </fieldset>
              </section>
              <section className="card space-y-5 rounded-xl p-5">
                <h2 className="font-semibold">{t("mcpCatalog.connection")}</h2>
                <label className="flex items-center gap-3 text-sm">
                  <span>{t("mcpCatalog.transport")}</span>
                  <select
                    className="bg-background h-9 rounded-md border px-3"
                    disabled={saving}
                    value={transport.tab}
                    onChange={(event) => {
                      const value = event.target.value;
                      if (value === "http" || value === "sse" || value === "stdio") transport.setTab(value);
                    }}
                  >
                    <option value="http">HTTP</option>
                    <option value="sse">SSE</option>
                    <option value="stdio">stdio</option>
                  </select>
                </label>
                <p className="text-muted-foreground text-xs">{t("mcpCatalog.templateHint")}</p>
                <TransportFields form={transport} disabled={saving} />
              </section>
              <section className="card space-y-5 rounded-xl p-5">
                <h2 className="font-semibold">{t("mcpCatalog.auth")}</h2>
                <select
                  aria-label={t("mcpCatalog.auth")}
                  className="bg-background h-9 w-full rounded-md border px-3 text-sm"
                  value={authType}
                  disabled={saving}
                  onChange={(event) => {
                    const value = mcpAuthTypeSchema.parse(event.target.value);
                    setAuthType(value);
                    setCredentials({});
                    if (!["none", "oauth"].includes(value) && !fields.length)
                      setFields([{ key: "apiKey", label: "API Key", type: "password", required: true }]);
                  }}
                >
                  {mcpAuthTypeSchema.options.map((value) => (
                    <option key={value} value={value}>
                      {t(`mcpCatalog.authTypes.${value}`)}
                    </option>
                  ))}
                </select>
                {needsFields && <McpAuthFields fields={fields} onChange={setFields} disabled={saving} />}
                {authType === "oauth" && (
                  <div className="bg-muted space-y-2 rounded-md p-4 text-sm">
                    <p className="font-medium">
                      {t(initial?.oauth.configured ? "mcpCatalog.oauthReady" : "mcpCatalog.oauthMissing")}
                    </p>
                    <p className="text-muted-foreground">{t("mcpCatalog.oauthHint")}</p>
                    {initial?.oauth.scope && (
                      <p>
                        {t("mcpCatalog.scopes")}: {initial.oauth.scope}
                      </p>
                    )}
                    <p className="font-mono text-xs break-all">
                      {initial?.oauth.callbackPath ?? "/api/mcp-oauth/callback"}
                    </p>
                  </div>
                )}
              </section>
              <section className="card space-y-4 rounded-xl p-5">
                <h2 className="font-semibold">{t("mcpCatalog.verify")}</h2>
                <p className="text-muted-foreground text-sm">{t("mcpCatalog.testHint")}</p>
                {credentialFields.map((field, index) => (
                  <label key={index} className="block space-y-2 text-sm">
                    <span>{field.label || field.key}</span>
                    <Input
                      type={field.type === "password" ? "password" : "text"}
                      autoComplete="off"
                      value={credentials[field.key] ?? ""}
                      onChange={(event) =>
                        setCredentials((previous) => ({ ...previous, [field.key]: event.target.value }))
                      }
                    />
                  </label>
                ))}
                <SaveButton
                  icon={BugPlay}
                  pending={testing}
                  disabled={
                    !mcpTransportSchema.safeParse(input.transport).success ||
                    saving ||
                    credentialFields.some((field) => field.required && !credentials[field.key]?.trim())
                  }
                  label={t("mcpCatalog.test")}
                  onClick={() => void test()}
                />
                {result?.fingerprint === fingerprint && (
                  <div role="status" className="space-y-2 text-sm">
                    <p>{t("mcpCatalog.testSuccess", { count: result.tools.length })}</p>
                    <p className="text-muted-foreground text-xs">{new Date(result.testedAt).toLocaleString()}</p>
                    <ul className="max-h-48 space-y-1 overflow-y-auto font-mono text-xs">
                      {result.tools.map((tool) => (
                        <li key={tool}>{tool}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {testError?.fingerprint === fingerprint && (
                  <p role="alert" className="text-destructive text-sm">
                    {testError.message}
                  </p>
                )}
              </section>
            </div>
            <aside className="space-y-6 lg:sticky lg:top-6">
              <section className="space-y-3">
                <h2 className="text-sm font-semibold">{t("mcpCatalog.preview")}</h2>
                <McpCatalogPreview name={displayName} description={description} icon={icon} />
                <p className="text-muted-foreground text-xs">{t("mcpCatalog.previewHint")}</p>
              </section>
              <section className="card space-y-4 rounded-xl p-5">
                <h2 className="font-semibold">{t("mcpCatalog.catalog")}</h2>
                <label className="block space-y-2 text-sm">
                  <span>{t("mcpCatalog.order")}</span>
                  <Input
                    type="number"
                    min={0}
                    max={100000}
                    disabled={saving}
                    value={order}
                    onChange={(event) => setOrder(Number(event.target.value))}
                  />
                </label>
                <p className="text-muted-foreground text-xs">{t("mcpCatalog.orderHint")}</p>
                <p className="text-muted-foreground text-sm">{t("mcpCatalog.draftHint")}</p>
              </section>
            </aside>
          </div>
        </div>
      </div>
      <Dialog
        open={confirmSave}
        onOpenChange={(open) => {
          if (!saving) setConfirmSave(open);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("mcpCatalog.saveLiveTitle")}</DialogTitle>
            <DialogDescription>{t("mcpCatalog.liveWarning")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" disabled={saving} onClick={() => setConfirmSave(false)}>
              {t("mcpCatalog.cancel")}
            </Button>
            <SaveButton pending={saving} label={t("mcpCatalog.save")} onClick={save} />
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
