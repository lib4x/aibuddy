import { useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  ArrowUpRight,
  Bookmark,
  Check,
  ChevronDown,
  CircleDashed,
  CornerDownRight,
  Cpu,
  FileText,
  FlaskConical,
  GitBranch,
  Play,
  RotateCcw,
  Save,
  Send,
  Sparkles,
  SquarePen,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router-dom";
import { toast } from "sonner";

import type { StudioCase, StudioDocument, StudioSpec } from "@aibuddy/common";
import { AgentAvatar } from "@aibuddy/app/components/agent-avatar";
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
import { Label } from "@aibuddy/app/components/ui/label";
import { SaveButton } from "@aibuddy/app/components/ui/save-button";
import { ScrollArea } from "@aibuddy/app/components/ui/scroll-area";
import { Skeleton } from "@aibuddy/app/components/ui/skeleton";
import { Textarea } from "@aibuddy/app/components/ui/textarea";
import { useCreateAgent, useUpdateAgent } from "@aibuddy/app/hooks/queries/use-agent";
import { useModelList } from "@aibuddy/app/hooks/queries/use-model";
import { useSession } from "@aibuddy/app/hooks/use-auth";
import { cn } from "@aibuddy/app/lib/utils";
import { useStudioActions, useStudioDocument } from "@aibuddy/web-admin/hooks/use-admin-studio";

import { StudioFields } from "./components/studio-fields";
import { StudioInstructions } from "./components/studio-instructions";
import { StudioPublication } from "./components/studio-publication";
import { StudioTrial } from "./components/studio-trial";
import { StudioVerification } from "./components/studio-verification";
import { ToolsConfig } from "./components/tools-config";
import { buildExpertForm } from "./studio-form";

type Workspace = "design" | "verify" | "publish";
type Action = "save" | "trial" | "run" | "publish" | "disable" | "pass" | "adjust";

type Edits = { form: StudioSpec; cases: StudioCase[]; saved: string };
const unsavedEdits = new Map<string, Edits>();
const serialize = (form: StudioSpec, cases: StudioCase[]) => JSON.stringify({ form, cases });

function StudioEditorContent({ initial }: { initial?: StudioDocument }) {
  const { t } = useTranslation("studio");
  const navigate = useNavigate();
  const location = useLocation();
  const { data: user } = useSession();
  const editKey = `${user?.id}:${initial?.agentId ?? "new"}`;
  const routeState = location.state as {
    workspace?: Workspace;
    trialId?: string;
    trialInput?: string;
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
  const [panel, setPanel] = useState<"identity" | "model" | null>(initial ? null : "identity");
  const [trialDraft, setTrialDraft] = useState("");
  const [trialInput, setTrialInput] = useState<string | undefined>(routeState?.trialInput);
  const models = useModelList();
  const [trialId, setTrialId] = useState<string | null>(routeState?.trialId ?? null);
  const [trialSpec, setTrialSpec] = useState<string | null>(routeState?.trialId ? JSON.stringify(form) : null);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(routeState?.error ?? null);
  const [action, setAction] = useState<Action | null>(null);
  const actionRef = useRef(false);
  const actions = useStudioActions();
  const createAgent = useCreateAgent();
  const updateAgent = useUpdateAgent();
  const dirty = serialize(form, cases) !== saved;
  const busy = action !== null;
  const valid = Boolean(form.name.trim()) && /^[a-z0-9-]{2,50}$/.test(form.slug);
  const ready =
    valid && Boolean(form.description.trim()) && Boolean(form.instructions.replace(/^#{1,6}\s+.*$/gm, "").trim());
  const modelName =
    models.data?.find((model) => model.id === form.modelId || model.slug === form.modelId)?.name ??
    form.modelId ??
    t("editor.model.default");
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

  async function perform(next: Action, input?: string) {
    if (actionRef.current) return;
    if (next !== "disable" && (!valid || (["publish", "trial", "run"].includes(next) && !ready))) {
      setError(t("workbench.required"));
      setWorkspace("design");
      if (!valid) setPanel("identity");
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
          setTrialInput(input);
          setTrialDraft("");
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
        setWorkspace("design");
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
          state: {
            workspace: next === "publish" && !failure ? "design" : workspace,
            trialId: nextTrialId,
            trialInput: input,
            caseId: selected,
            error: failure,
          },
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
        className="lg:px-5"
        left={
          <PageBreadcrumb
            items={[{ label: t("page.title"), href: "/admin/studio" }, { label: form.name || t("page.newAgent") }]}
          />
        }
        right={
          <div className="flex items-center gap-2">
            <span role="status" className="text-muted-foreground mr-1 hidden items-center gap-1.5 text-xs @3xl:flex">
              {dirty ? <CircleDashed className="size-3.5" /> : <Check className="size-3.5" />}
              {t(dirty ? "identity.unsaved" : document ? "editor.settings.saved" : "workbench.newDraft")}
            </span>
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
            <Button size="sm" disabled={busy} onClick={() => setWorkspace("publish")}>
              <ArrowUpRight className="size-3.5" />
              {t("workbench.release")}
            </Button>
          </div>
        }
      />
      {error && (
        <p role="alert" className="bg-destructive/5 text-destructive mx-5 mt-3 rounded-md px-4 py-3 text-sm">
          {error}
        </p>
      )}
      <ScrollArea className="min-h-0 flex-1">
        <div className="mx-auto grid w-full max-w-7xl items-start @4xl:grid-cols-[minmax(0,1fr)_minmax(300px,38%)]">
          <div className="min-w-0 px-5 py-4 @3xl:px-6">
            <div className="mb-3 flex items-center gap-3">
              <AgentAvatar
                name={form.name || t("page.newAgent")}
                avatar={form.avatar}
                shape="square"
                flat
                className="size-10 rounded-md"
              />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-xl font-semibold tracking-tight break-words">
                    {form.name || t("page.newAgent")}
                  </h1>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={t("workbench.identity")}
                    disabled={busy}
                    onClick={() => setPanel("identity")}
                  >
                    <SquarePen className="text-muted-foreground size-3.5" />
                  </Button>
                  <Badge
                    variant="secondary"
                    className={cn(
                      "text-xs font-normal",
                      document?.isActive ? "bg-primary/10 text-primary" : "text-muted-foreground",
                    )}
                  >
                    {t(document?.isActive ? "workbench.active" : "workbench.inactive")}
                  </Badge>
                </div>
                <p className="text-muted-foreground mt-1 flex flex-wrap items-center gap-x-2 text-xs">
                  <code className="break-all">{form.slug}</code>
                  <span aria-hidden>·</span>
                  <span>{t("workbench.subagent")}</span>
                </p>
              </div>
            </div>
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                className="text-muted-foreground gap-1.5 text-xs shadow-none"
                disabled={busy}
                onClick={() => setPanel("model")}
              >
                <Cpu className="size-3.5" />
                <span className="max-w-40 truncate">{modelName}</span>
                <ChevronDown className="size-3" />
              </Button>
              <ToolsConfig compact tools={form.tools} disabled={busy} onChange={(value) => change("tools", value)} />
              <Button
                variant="outline"
                size="sm"
                className="text-muted-foreground gap-1.5 text-xs shadow-none"
                onClick={() => setWorkspace("verify")}
              >
                <FlaskConical className="size-3.5" />
                {t("workbench.caseCount", { count: cases.length })}
                <ArrowUpRight className="size-3" />
              </Button>
            </div>
            <div className="mb-4 space-y-2 border-b pb-3">
              <Label htmlFor="studio-description" className="text-sm">
                <span className="bg-primary h-3.5 w-0.5 rounded-full" aria-hidden />
                {t("workbench.routingDescription")}
              </Label>
              <Textarea
                id="studio-description"
                maxLength={500}
                rows={2}
                disabled={busy}
                value={form.description}
                onChange={(event) => change("description", event.target.value)}
                placeholder={t("design.missionPlaceholder")}
                className="min-h-10 resize-none border-0 bg-transparent px-2 py-0 text-sm leading-5 shadow-none dark:bg-transparent"
              />
              <p className="text-muted-foreground flex items-center gap-1.5 pl-2 text-xs">
                <CornerDownRight className="size-3.5 shrink-0" />
                {t("workbench.routingHint")}
              </p>
            </div>
            <StudioInstructions
              value={form.instructions}
              disabled={busy}
              onChange={(value) => change("instructions", value)}
            />
            <div className="text-muted-foreground mt-3 flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-xs">
              <span>{t("workbench.draftHint")}</span>
              <span>{t("workbench.shortcut")}</span>
            </div>
          </div>
          <aside
            aria-label={t("workbench.labTitle")}
            className="card mx-5 mb-4 flex min-h-[480px] min-w-0 flex-col overflow-hidden rounded-xl @4xl:sticky @4xl:top-4 @4xl:mt-4 @4xl:ml-0 @4xl:h-[calc(100dvh-7.5rem)] @4xl:min-h-[480px]"
          >
            <div className="bg-card shrink-0 border-b px-4 py-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-sm font-medium">
                  <FlaskConical className="text-primary size-4" />
                  {t("workbench.labTitle")}
                </h2>
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={t("workbench.restartPreview")}
                  disabled={busy || !ready}
                  onClick={() => {
                    setTrialInput(undefined);
                    void perform("trial");
                  }}
                >
                  <RotateCcw className="text-muted-foreground size-3.5" />
                </Button>
              </div>
              <p className="text-muted-foreground mt-1 text-xs leading-5">{t("workbench.labHint")}</p>
              <p
                role="status"
                className={cn(
                  "mt-2 flex items-start gap-1.5 text-xs leading-5",
                  trialId && trialSpec !== JSON.stringify(form) ? "text-primary" : "text-muted-foreground",
                )}
              >
                <GitBranch className="mt-0.5 size-3 shrink-0" />
                {t(trialId && trialSpec !== JSON.stringify(form) ? "workspace.trialStale" : "workspace.snapshot")}
              </p>
            </div>
            {trialId ? (
              <div className="flex min-h-[480px] flex-1 flex-col overflow-hidden @4xl:min-h-0">
                <StudioTrial
                  key={trialId}
                  conversationId={trialId}
                  initialInput={trialInput}
                  onInitialInputSent={() => setTrialInput(undefined)}
                />
              </div>
            ) : (
              <>
                <div className="bg-muted/20 flex flex-1 flex-col justify-start px-4 py-4">
                  <div className="relative mx-auto mb-3 h-20 w-28" aria-hidden>
                    <div className="bg-background absolute top-1 left-4 flex h-16 w-12 -rotate-12 items-center justify-center rounded-md border">
                      <FileText className="text-muted-foreground/40 size-6" />
                    </div>
                    <div className="bg-primary/5 border-primary/15 absolute top-3 left-12 flex h-16 w-12 rotate-12 items-center justify-center rounded-md border">
                      <Sparkles className="text-primary size-6" />
                    </div>
                  </div>
                  <h3 className="text-center text-base font-medium tracking-tight">{t("workbench.labEmpty")}</h3>
                  <p className="text-muted-foreground mt-1 text-center text-xs leading-5">{t("design.trialCases")}</p>
                  <div className="mt-3 space-y-2">
                    {(cases.length ? cases.slice(0, 2) : [null]).map((item) => (
                      <button
                        key={item?.id ?? "new"}
                        type="button"
                        className="card hover:bg-muted/40 focus-visible:outline-ring flex w-full items-center gap-3 rounded-md p-3 text-left transition-colors focus-visible:outline-2"
                        onClick={() => {
                          if (item) setSelected(item.id);
                          else addCase();
                          setWorkspace("verify");
                        }}
                      >
                        <span className="bg-primary/5 text-primary flex size-8 shrink-0 items-center justify-center rounded-md">
                          <FileText className="size-4" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-xs font-medium">
                            {item?.title ?? t("workspace.addCase")}
                          </span>
                          <span className="text-muted-foreground mt-1 block truncate text-xs">
                            {item?.expected || t("workspace.emptyCasesHint")}
                          </span>
                        </span>
                        <ArrowUpRight className="text-muted-foreground size-3.5 shrink-0" />
                      </button>
                    ))}
                  </div>
                </div>
                <div className="bg-muted/20 space-y-2 p-3">
                  <div className="text-muted-foreground flex items-center justify-between text-xs">
                    <span>{t("workbench.yourTask")}</span>
                    <Button size="xs" variant="ghost" onClick={() => setWorkspace("verify")}>
                      <Bookmark className="size-3" />
                      {t("workbench.cases")}
                    </Button>
                  </div>
                  <div className="border-input bg-background rounded-md border p-3">
                    <Textarea
                      id="studio-trial-input"
                      aria-label={t("workbench.yourTask")}
                      value={trialDraft}
                      disabled={busy}
                      maxLength={10000}
                      onChange={(event) => setTrialDraft(event.target.value)}
                      placeholder={t("workbench.taskPlaceholder")}
                      className="min-h-16 resize-none border-0 p-0 shadow-none focus-visible:ring-0 dark:bg-transparent"
                      onKeyDown={(event) => {
                        if (
                          event.key === "Enter" &&
                          !event.shiftKey &&
                          !event.nativeEvent.isComposing &&
                          ready &&
                          trialDraft.trim() &&
                          !busy
                        ) {
                          event.preventDefault();
                          void perform("trial", trialDraft.trim());
                        }
                      }}
                    />
                    <div className="mt-2 flex items-center justify-between gap-2">
                      <span className="text-muted-foreground text-xs">{t("workbench.taskShortcut")}</span>
                      <SaveButton
                        size="sm"
                        icon={ArrowUp}
                        label={t("workbench.sendTask")}
                        pending={action === "trial"}
                        disabled={busy || !ready || !trialDraft.trim()}
                        className="bg-primary text-primary-foreground hover:bg-primary/90"
                        onClick={() => {
                          void perform("trial", trialDraft.trim());
                        }}
                      />
                    </div>
                  </div>
                  <p className="text-muted-foreground text-center text-xs">{t("workbench.realRunHint")}</p>
                </div>
              </>
            )}
          </aside>
        </div>
      </ScrollArea>
      <Dialog
        open={panel !== null}
        onOpenChange={(open) => {
          if (!open && !busy) setPanel(null);
        }}
      >
        <DialogContent
          className={cn(
            "flex max-h-[85dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl",
            panel === "identity" && "h-[min(600px,85dvh)]",
          )}
        >
          <DialogHeader className="shrink-0 px-5 pt-5 pr-12 pb-4">
            <DialogTitle>{t(panel === "model" ? "editor.model.label" : "workbench.identity")}</DialogTitle>
            <DialogDescription>
              {t(panel === "model" ? "workbench.modelHint" : "workbench.identityHint")}
            </DialogDescription>
          </DialogHeader>
          <ScrollArea className="min-h-0 flex-1">
            <fieldset disabled={busy} className="space-y-4 px-5 pb-4">
              <StudioFields form={form} section={panel ?? "identity"} isNew={!document} change={change} />
            </fieldset>
          </ScrollArea>
          <DialogFooter className="shrink-0 border-t px-5 py-3">
            <Button variant="outline" disabled={busy} onClick={() => setPanel(null)}>
              {t("workbench.done")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={workspace === "verify"}
        onOpenChange={(open) => {
          if (!open && !busy) setWorkspace("design");
        }}
      >
        <DialogContent className="@container flex h-[min(760px,90dvh)] flex-col gap-0 overflow-hidden p-0 sm:max-w-5xl">
          <DialogHeader className="shrink-0 px-5 pt-5 pr-12 pb-4 sm:px-6 sm:pr-12">
            <DialogTitle>{t("workbench.cases")}</DialogTitle>
            <DialogDescription>{t("workspace.hints.verify")}</DialogDescription>
          </DialogHeader>
          {error && (
            <p role="alert" className="text-destructive px-6 pb-3 text-sm">
              {error}
            </p>
          )}
          <ScrollArea className="min-h-0 flex-1">
            <div className="px-5 pt-1 pb-5 sm:px-6">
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
            </div>
          </ScrollArea>
          <DialogFooter className="shrink-0 items-center border-t px-5 py-3 sm:px-6">
            <Button variant="outline" disabled={busy} onClick={() => setWorkspace("design")}>
              {t("workbench.done")}
            </Button>
            <SaveButton
              label={t("workspace.run")}
              icon={Play}
              pending={action === "run"}
              disabled={busy || !ready || !test?.input.trim() || !test.expected.trim()}
              onClick={() => void perform("run")}
            />
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={workspace === "publish"}
        onOpenChange={(open) => {
          if (!open && !busy) setWorkspace("design");
        }}
      >
        <DialogContent className="@container flex max-h-[90dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-4xl">
          <DialogHeader className="shrink-0 p-6 pr-12">
            <DialogTitle>{t("workbench.releaseTitle")}</DialogTitle>
            <DialogDescription>{t("workspace.hints.publish")}</DialogDescription>
          </DialogHeader>
          {error && (
            <p role="alert" className="text-destructive px-6 pb-3 text-sm">
              {error}
            </p>
          )}
          <ScrollArea className="min-h-0 flex-1 px-6 pb-6">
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
          </ScrollArea>
          <DialogFooter className="shrink-0 items-center border-t px-6 py-4">
            <Button variant="outline" disabled={busy} onClick={() => setWorkspace("design")}>
              {t("toolPicker.cancel")}
            </Button>
            <SaveButton
              label={t(document?.isActive ? "workspace.publishChanges" : "workspace.publishExpert")}
              icon={Send}
              pending={action === "publish"}
              disabled={busy || !ready || (document?.isActive && changes.length === 0)}
              onClick={() => void perform("publish")}
            />
          </DialogFooter>
        </DialogContent>
      </Dialog>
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
