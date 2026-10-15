import { useEffect, useRef, useState } from "react";
import { MessageSquare, Play, Save, Send, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router-dom";
import { toast } from "sonner";

import type { StudioCase, StudioDocument, StudioSpec } from "@aibuddy/common";
import { AgentAvatar } from "@aibuddy/app/components/agent-avatar";
import { NavPanelHeader } from "@aibuddy/app/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@aibuddy/app/components/layout/page-breadcrumb";
import { Button } from "@aibuddy/app/components/ui/button";
import { SaveButton } from "@aibuddy/app/components/ui/save-button";
import { Skeleton } from "@aibuddy/app/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@aibuddy/app/components/ui/tabs";
import { useCreateAgent, useUpdateAgent } from "@aibuddy/app/hooks/queries/use-agent";
import { useSession } from "@aibuddy/app/hooks/use-auth";
import { cn } from "@aibuddy/app/lib/utils";
import { useStudioActions, useStudioDocument } from "@aibuddy/web-admin/hooks/use-admin-studio";

import { StudioFields } from "./components/studio-fields";
import { StudioPublication } from "./components/studio-publication";
import { StudioTrial } from "./components/studio-trial";
import { StudioVerification } from "./components/studio-verification";
import { hasWorkingInstructions, parseInstructions } from "./instruction-sections";
import { buildExpertForm, STUDIO_SECTIONS } from "./studio-form";

const WORKSPACES = ["design", "verify", "publish"] as const;
type Workspace = (typeof WORKSPACES)[number];
type Action = "save" | "trial" | "run" | "publish" | "disable" | "pass" | "adjust";
type Edits = { form: StudioSpec; cases: StudioCase[]; saved: string };
const unsavedEdits = new Map<string, Edits>();
const serialize = (form: StudioSpec, cases: StudioCase[]) => JSON.stringify({ form, cases });

function StudioEditorContent({ initial }: { initial?: StudioDocument }) {
  const { t } = useTranslation("studio");
  const { t: ta } = useTranslation("admin");
  const navigate = useNavigate();
  const location = useLocation();
  const { data: user } = useSession();
  const editKey = `${user?.id}:${initial?.agentId ?? "new"}`;
  const routeState = location.state as {
    workspace?: Workspace;
    trialId?: string;
    caseId?: string;
    error?: string;
  } | null;
  const [document, setDocument] = useState(initial);
  const [form, setForm] = useState(() => unsavedEdits.get(editKey)?.form ?? initial?.draft ?? buildExpertForm());
  const [cases, setCases] = useState(() => unsavedEdits.get(editKey)?.cases ?? initial?.cases ?? []);
  const [saved, setSaved] = useState(() =>
    initial ? serialize(initial.draft, initial.cases) : (unsavedEdits.get(editKey)?.saved ?? serialize(form, [])),
  );
  const [workspace, setWorkspace] = useState<Workspace>(routeState?.workspace ?? "design");
  const [selected, setSelected] = useState<string | null>(routeState?.caseId ?? cases[0]?.id ?? null);
  const [trialOpen, setTrialOpen] = useState(Boolean(routeState?.trialId));
  const [trialId, setTrialId] = useState<string | null>(routeState?.trialId ?? null);
  const [trialSpec, setTrialSpec] = useState<string | null>(routeState?.trialId ? JSON.stringify(form) : null);
  const [note, setNote] = useState("");
  const [methodRaw, setMethodRaw] = useState(false);
  const [error, setError] = useState<string | null>(routeState?.error ?? null);
  const [action, setAction] = useState<Action | null>(null);
  const actionRef = useRef(false);
  const actions = useStudioActions();
  const createAgent = useCreateAgent();
  const updateAgent = useUpdateAgent();
  const dirty = serialize(form, cases) !== saved;
  const busy = action !== null;
  const valid = Boolean(form.name.trim()) && /^[a-z0-9-]{2,50}$/.test(form.slug);
  const ready = valid && Boolean(form.description.trim()) && hasWorkingInstructions(form.instructions);
  const test = cases.find((c) => c.id === selected);
  const run = document?.runs.find((r) => r.caseId === selected);
  const specChanged = JSON.stringify(form) !== JSON.stringify(document?.draft);
  const stale = Boolean(
    run && (specChanged || run.fingerprint !== document?.fingerprint || run.caseSignature !== JSON.stringify(test)),
  );
  const passed = cases.filter((c) =>
    document?.runs.some(
      (r) =>
        r.caseId === c.id &&
        r.verdict === "pass" &&
        !specChanged &&
        r.fingerprint === document.fingerprint &&
        r.caseSignature === JSON.stringify(c),
    ),
  ).length;
  const changes = (Object.keys(form) as (keyof StudioSpec)[]).filter(
    (key) => JSON.stringify(form[key]) !== JSON.stringify(document?.live[key]),
  );

  useEffect(() => {
    if (dirty) unsavedEdits.set(editKey, { form, cases, saved });
    else unsavedEdits.delete(editKey);
  }, [dirty, editKey, form, cases, saved]);
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (dirty || actionRef.current) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  function change<K extends keyof StudioSpec>(key: K, value: StudioSpec[K]) {
    setForm((previous) => ({ ...previous, [key]: value }));
    setError(null);
  }
  function changeCase(patch: Partial<StudioCase>) {
    setCases((previous) => previous.map((c) => (c.id === selected ? { ...c, ...patch } : c)));
  }
  function accept(next: StudioDocument) {
    setDocument(next);
    setForm(next.draft);
    setCases(next.cases);
    setSaved(serialize(next.draft, next.cases));
  }

  async function perform(next: Action) {
    if (actionRef.current) return;
    if (next !== "disable" && (!valid || (["publish", "trial", "run"].includes(next) && !ready))) {
      setError(t("workbench.required"));
      setWorkspace("design");
      return;
    }
    actionRef.current = true;
    setAction(next);
    setError(null);
    let current = document;
    let createdId: string | undefined;
    let nextTrialId = trialId;
    let failure: string | undefined;
    try {
      if (next === "disable" && current) {
        await updateAgent.mutateAsync({ idOrSlug: current.agentId, data: { isActive: false } });
        setDocument({ ...current, isActive: false });
        toast.success(t("workbench.disabled"));
        return;
      }
      if (!current) {
        const created = await createAgent.mutateAsync({
          ...form,
          avatar: form.avatar ?? undefined,
          modelId: form.modelId ?? undefined,
          tools: form.tools ?? undefined,
          isActive: false,
        });
        createdId = created.id;
        // Retain edits if loading or saving the new document fails after creation.
        unsavedEdits.set(`${user?.id}:${created.id}`, { form, cases, saved });
        current = await actions.load(created.id);
        setDocument(current);
      }
      if (dirty || createdId) {
        current = await actions.save(current.agentId, { revision: current.revision, draft: form, cases });
        accept(current);
      }
      if (next === "trial" || next === "run") {
        const result = await actions.preview(current.agentId, {
          revision: current.revision,
          caseId: next === "run" ? (selected ?? undefined) : undefined,
        });
        accept(result.document);
        if (next === "trial") {
          nextTrialId = result.conversationId;
          setTrialId(nextTrialId);
          setTrialSpec(JSON.stringify(current.draft));
          setTrialOpen(true);
        }
      } else if (next === "pass" || next === "adjust") {
        if (!run || stale) throw new Error(t("workspace.stale"));
        accept(
          await actions.review(current.agentId, {
            revision: current.revision,
            conversationId: run.conversationId,
            verdict: next,
          }),
        );
        toast.success(t("workspace.reviewSaved"));
      } else if (next === "publish") {
        accept(await actions.publish(current.agentId, { revision: current.revision, note }));
        setNote("");
        toast.success(t("workspace.published"));
      } else toast.success(t("workspace.saved"));
    } catch (cause) {
      failure = cause instanceof Error ? cause.message : t("workbench.saveError");
      setError(failure);
    } finally {
      actionRef.current = false;
      setAction(null);
      if (createdId) {
        unsavedEdits.delete(editKey);
        if (!failure) unsavedEdits.delete(`${user?.id}:${createdId}`);
        navigate(`/admin/studio/${createdId}`, {
          replace: true,
          state: { workspace, trialId: nextTrialId, caseId: selected, error: failure },
        });
      }
    }
  }
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        void perform("save");
      }
    };
    window.document.addEventListener("keydown", shortcut);
    return () => window.document.removeEventListener("keydown", shortcut);
  });
  function addCase() {
    const item = {
      id: crypto.randomUUID(),
      title: t("workspace.caseNumber", { number: cases.length + 1 }),
      input: "",
      expected: "",
    };
    setCases([...cases, item]);
    setSelected(item.id);
  }
  return (
    <div className="bg-background @container flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        className="lg:px-8"
        left={
          <PageBreadcrumb
            items={[
              { label: ta("sidebar.title"), href: "/admin/users" },
              { label: t("page.title"), href: "/admin/studio" },
              { label: form.name || t("page.newAgent") },
            ]}
          />
        }
        right={
          <div className="flex items-center gap-2">
            <SaveButton
              size="sm"
              variant="outline"
              className="bg-background text-foreground hover:bg-muted"
              icon={Save}
              label={t("workspace.save")}
              pending={action === "save"}
              disabled={busy || !valid || (Boolean(document) && !dirty)}
              onClick={() => void perform("save")}
            />
            {workspace === "design" && (
              <Button size="sm" variant="outline" onClick={() => setTrialOpen(!trialOpen)}>
                <MessageSquare className="size-4" />
                {t("design.trial")}
              </Button>
            )}
            {workspace === "verify" && (
              <SaveButton
                size="sm"
                label={t("workspace.run")}
                icon={Play}
                pending={action === "run"}
                disabled={busy || !ready || !test?.input.trim() || !test.expected.trim()}
                onClick={() => void perform("run")}
              />
            )}
            {workspace === "publish" && (
              <SaveButton
                size="sm"
                label={t(document?.isActive ? "workspace.publishChanges" : "workspace.publishExpert")}
                icon={Send}
                pending={action === "publish"}
                disabled={busy || !ready || (document?.isActive && changes.length === 0)}
                onClick={() => void perform("publish")}
              />
            )}
          </div>
        }
      />
      <header className="flex shrink-0 items-start gap-4 px-5 py-5 @3xl:px-8">
        <AgentAvatar name={form.name || t("page.newAgent")} avatar={form.avatar} className="size-12 sm:size-14" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <h1 className="text-xl font-semibold break-words">{form.name || t("page.newAgent")}</h1>
            <span
              className={cn(
                "text-xs",
                document?.isActive ? "text-emerald-600 dark:text-emerald-500" : "text-muted-foreground",
              )}
            >
              {t(document?.isActive ? "workbench.active" : "workbench.inactive")}
            </span>
            {dirty && <span className="text-muted-foreground text-xs">{t("identity.unsaved")}</span>}
          </div>
          <p
            className="text-muted-foreground mt-2 line-clamp-2 text-sm leading-relaxed break-words"
            title={form.description || undefined}
          >
            {form.description || t("identity.descriptionPlaceholder")}
          </p>
          <div className="text-muted-foreground mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
            <span className="bg-muted rounded-sm px-1.5 py-0.5">
              {t(`agentCategory.${form.category}`, { ns: "common", defaultValue: form.category })}
            </span>
            <span className="min-w-0 break-all">
              {t("identity.identifier")} <code className="ml-1 font-mono">{form.slug}</code>
            </span>
          </div>
        </div>
      </header>
      <Tabs
        value={workspace}
        onValueChange={(value) => {
          const next = WORKSPACES.find((w) => w === value);
          if (next) setWorkspace(next);
        }}
        className="min-h-0 flex-1 gap-0"
      >
        <div className="shrink-0 border-b px-5 pt-1 pb-3 @3xl:px-8">
          <TabsList variant="line" className="gap-8 p-0" aria-label={t("workspace.navigation")}>
            {WORKSPACES.map((value) => (
              <TabsTrigger
                key={value}
                value={value}
                className="data-[state=active]:text-foreground flex-none rounded-none px-0 text-sm after:bottom-[-4px]"
              >
                {t(`workspace.tabs.${value}`)}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        {error && (
          <p
            role="alert"
            className="bg-destructive/5 text-destructive mx-5 mb-2 rounded-md px-4 py-3 text-sm @3xl:mx-8"
          >
            {error}
          </p>
        )}
        <div key={workspace} className="min-h-0 flex-1 overflow-y-auto">
          <TabsContent value={workspace} className="m-0 px-5 pt-7 pb-6 @3xl:px-8">
            <p className="text-muted-foreground mb-6 text-sm leading-6">{t(`workspace.hints.${workspace}`)}</p>
            {workspace === "design" && (
              <div
                className={cn(
                  "grid items-start gap-8",
                  trialOpen && "@5xl:grid-cols-[minmax(0,1fr)_minmax(340px,0.85fr)]",
                )}
              >
                <fieldset disabled={busy} className="min-w-0 divide-y disabled:opacity-60">
                  {STUDIO_SECTIONS.map((section, index) => (
                    <section
                      key={section}
                      className="grid min-w-0 gap-5 py-6 first:pt-0 last:pb-0 @5xl:grid-cols-[minmax(150px,0.3fr)_minmax(0,1fr)]"
                    >
                      <div className="space-y-2">
                        <span className="text-muted-foreground font-mono text-xs">
                          {String(index + 1).padStart(2, "0")}
                        </span>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h2 className="text-base font-semibold">{t(`design.sections.${section}`)}</h2>
                          {section === "instructions" && parseInstructions(form.instructions) !== null && (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              className="h-7 px-2 text-xs"
                              onClick={() => setMethodRaw((value) => !value)}
                            >
                              {t(methodRaw ? "design.structured" : "design.source")}
                            </Button>
                          )}
                        </div>
                        <p className="text-muted-foreground text-xs leading-6">{t(`design.short.${section}`)}</p>
                      </div>
                      <div className="min-w-0 space-y-5">
                        <StudioFields
                          methodRaw={methodRaw}
                          form={form}
                          step={section}
                          isNew={!document}
                          change={change}
                        />
                      </div>
                    </section>
                  ))}
                </fieldset>
                {trialOpen && (
                  <aside className="card min-w-0 overflow-hidden rounded-xl @5xl:sticky @5xl:top-4">
                    <div className="flex items-center justify-between p-4">
                      <div>
                        <h2 className="text-sm font-semibold">{t("design.trial")}</h2>
                        <p className="text-muted-foreground mt-1 text-xs">{t("workspace.snapshot")}</p>
                      </div>
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label={t("design.closeTrial")}
                        onClick={() => setTrialOpen(false)}
                      >
                        <X className="size-4" />
                      </Button>
                    </div>
                    {trialId && trialSpec !== JSON.stringify(form) && (
                      <p className="bg-muted px-4 py-3 text-xs">{t("workspace.trialStale")}</p>
                    )}
                    <div className="flex h-[480px] min-h-0 flex-col border-y">
                      {trialId ? (
                        <StudioTrial key={trialId} conversationId={trialId} />
                      ) : (
                        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
                          <MessageSquare className="text-muted-foreground size-7" />
                          <h3 className="text-sm font-medium">{t("design.trialEmpty")}</h3>
                          <p className="text-muted-foreground text-xs leading-6">{t("design.trialCases")}</p>
                        </div>
                      )}
                    </div>
                    <div className="p-4">
                      <SaveButton
                        className="w-full"
                        label={t(trialId ? "workbench.restartPreview" : "workbench.startPreview")}
                        icon={Play}
                        pending={action === "trial"}
                        disabled={busy || !ready}
                        onClick={() => void perform("trial")}
                      />
                    </div>
                  </aside>
                )}
              </div>
            )}
            {workspace === "verify" && (
              <StudioVerification
                cases={cases}
                selected={selected}
                run={run}
                stale={stale}
                passed={passed}
                busy={busy}
                action={action}
                setSelected={setSelected}
                setCases={setCases}
                addCase={addCase}
                changeCase={changeCase}
                perform={perform}
              />
            )}
            {workspace === "publish" && (
              <StudioPublication
                document={document}
                form={form}
                changes={changes}
                passed={passed}
                total={cases.length}
                busy={busy}
                action={action}
                note={note}
                setNote={setNote}
                onVerify={() => setWorkspace("verify")}
                onDisable={() => void perform("disable")}
                onRestore={(spec) => {
                  setForm(spec);
                  setWorkspace("design");
                  toast.success(t("workspace.restored"));
                }}
              />
            )}
          </TabsContent>
        </div>
      </Tabs>
    </div>
  );
}
function StudioEditorLoader({ id }: { id: string }) {
  const { t } = useTranslation("studio");
  const { t: ta } = useTranslation("admin");
  const query = useStudioDocument(id);
  if (query.isLoading)
    return (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <NavPanelHeader
          className="lg:px-8"
          left={
            <PageBreadcrumb
              items={[
                { label: ta("sidebar.title"), href: "/admin/users" },
                { label: t("page.title"), href: "/admin/studio" },
                { label: t("editor.loading") },
              ]}
            />
          }
          right={<Skeleton className="h-8 w-20" />}
        />
        <div className="flex-1 space-y-4 px-5 pt-7 lg:px-8">
          <Skeleton className="h-80" />
        </div>
      </div>
    );
  if (!query.data)
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-4">
        <p role="alert">{query.error?.message ?? t("editor.notFound")}</p>
        <Button variant="outline" onClick={() => void query.refetch()}>
          {t("workbench.retry")}
        </Button>
      </div>
    );
  return <StudioEditorContent key={query.data.agentId} initial={query.data} />;
}
export function StudioEditorPage({ id }: { id: string }) {
  return id === "new" ? <StudioEditorContent key="new" /> : <StudioEditorLoader key={id} id={id} />;
}
