import { useEffect, useMemo, useRef, useState } from "react";
import { Crown, Loader2, Plus, Trash2, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { AGENT_CATEGORIES } from "@aibuddy/common";

import { AgentAvatar } from "@/components/agent-avatar";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@/components/layout/page-breadcrumb";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SaveButton } from "@/components/ui/save-button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useRouter } from "@/context/router-context";
import { useAgentList } from "@/hooks/queries/use-agent";
import { useAgentTeam, useCreateAgentTeam, useUpdateAgentTeam } from "@/hooks/queries/use-agent-team";

import { AvatarUploader } from "./components/avatar-uploader";
import { FieldShell, FormSection, StepIntro } from "./components/editor-primitives";

/**
 * Team ("专家团") editor — create + edit one curated team on a single form:
 * identity (name / handle / description / category / avatar), showcase copy
 * (highlight tags + "团队帮你做" prompts), and the member roster (pick catalogue
 * experts, give each a team role, and crown one as the 主理人/lead).
 */

const SLUG_RE = /^[a-z0-9-]{2,80}$/;

function slugify(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

interface MemberDraft {
  agentSlug: string;
  roleLabel: string;
}

export function TeamEditorPage({ id, returnTo }: { id?: string; returnTo?: { href: string; label: string } }) {
  const mode = id === undefined ? "create" : "edit";
  const { t } = useTranslation("chat");
  const { navigate } = useRouter();
  const back = returnTo ?? { href: "/teams/experts", label: t("experts.title") };

  const { data: team, isLoading } = useAgentTeam(id ?? "");
  const { data: agents = [] } = useAgentList();
  const createTeam = useCreateAgentTeam();
  const updateTeam = useUpdateAgentTeam();

  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("general");
  const [avatar, setAvatar] = useState<string | null>(null);
  const [highlights, setHighlights] = useState<string[]>([]);
  const [prompts, setPrompts] = useState(""); // one per line
  const [members, setMembers] = useState<MemberDraft[]>([]);
  const [leadSlug, setLeadSlug] = useState<string | null>(null);
  const loaded = useRef(false);

  // Hydrate once in edit mode.
  useEffect(() => {
    if (mode !== "edit" || team === undefined || loaded.current) return;
    loaded.current = true;
    setName(team.name);
    setSlug(team.slug);
    setDescription(team.description ?? "");
    setCategory(team.category ?? "general");
    setAvatar(team.avatar ?? null);
    setHighlights(team.highlights);
    setPrompts(team.examplePrompts.join("\n"));
    setMembers(team.members.map((m) => ({ agentSlug: m.agentSlug, roleLabel: m.roleLabel ?? "" })));
    setLeadSlug(team.leadAgentSlug);
  }, [mode, team]);

  // Slug tracks the name until edited by hand (create only).
  useEffect(() => {
    if (mode === "create" && !slugTouched) setSlug(slugify(name));
  }, [name, slugTouched, mode]);

  const agentBySlug = useMemo(() => new Map(agents.map((a) => [a.slug, a])), [agents]);
  const available = useMemo(
    () => agents.filter((a) => !members.some((m) => m.agentSlug === a.slug)),
    [agents, members],
  );

  const addMember = (agentSlug: string) => {
    if (!agentSlug || members.some((m) => m.agentSlug === agentSlug)) return;
    setMembers((prev) => [...prev, { agentSlug, roleLabel: "" }]);
    setLeadSlug((prev) => prev ?? agentSlug); // first member becomes lead by default
  };
  const removeMember = (agentSlug: string) => {
    setMembers((prev) => prev.filter((m) => m.agentSlug !== agentSlug));
    setLeadSlug((prev) => (prev === agentSlug ? null : prev));
  };
  const setRole = (agentSlug: string, roleLabel: string) => {
    setMembers((prev) => prev.map((m) => (m.agentSlug === agentSlug ? { ...m, roleLabel } : m)));
  };

  const validSlug = SLUG_RE.test(slug);
  const valid = name.trim().length > 0 && (mode === "edit" || validSlug) && members.length > 0;

  const cleanedPrompts = () =>
    prompts
      .split("\n")
      .map((p) => p.trim())
      .filter(Boolean)
      .slice(0, 6);
  const cleanedMembers = () => members.map((m) => ({ agentSlug: m.agentSlug, roleLabel: m.roleLabel.trim() || null }));

  const submit = () => {
    if (!valid) return;
    const desc = description.trim();
    if (mode === "create") {
      // Create schema fields are optional & non-nullable → omit empties (undefined), never null.
      createTeam.mutate(
        {
          slug,
          name: name.trim(),
          description: desc || undefined,
          avatar: avatar ?? undefined,
          category,
          highlights: highlights.length > 0 ? highlights : undefined,
          examplePrompts: cleanedPrompts(),
          leadAgentSlug: leadSlug ?? undefined,
          members: cleanedMembers(),
        },
        {
          onSuccess: (created) => {
            toast.success(t("experts.teamEditor.createdToast", { name: created.name }));
            navigate(back.href);
          },
        },
      );
      return;
    }
    if (team === undefined) return;
    // Update schema fields are nullable → send null to clear.
    updateTeam.mutate(
      {
        idOrSlug: team.id,
        data: {
          name: name.trim(),
          description: desc || null,
          avatar,
          category,
          highlights: highlights.length > 0 ? highlights : null,
          examplePrompts: cleanedPrompts(),
          leadAgentSlug: leadSlug,
          members: cleanedMembers(),
        },
      },
      {
        onSuccess: () => {
          toast.success(t("experts.teamEditor.savedToast"));
          navigate(back.href);
        },
      },
    );
  };

  const pending = createTeam.isPending || updateTeam.isPending;

  if (mode === "edit" && isLoading) {
    return (
      <div className="flex flex-1 items-center justify-center overflow-hidden">
        <Loader2 className="text-muted-foreground size-6 animate-spin" />
      </div>
    );
  }
  if (mode === "edit" && team === undefined) {
    return (
      <div className="flex flex-1 items-center justify-center overflow-hidden">
        <p className="text-muted-foreground text-sm">{t("experts.teamEditor.notFound")}</p>
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <PageBreadcrumb
            items={[
              { label: back.label, href: back.href },
              {
                label: mode === "create" ? t("experts.teamEditor.newTitle") : name || t("experts.teamEditor.editTitle"),
              },
            ]}
          />
        }
      />

      <div className="bg-muted/30 min-h-0 flex-1 overflow-y-auto px-6 py-8">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
          <StepIntro title={mode === "create" ? t("experts.teamEditor.newTitle") : t("experts.teamEditor.editTitle")} />

          {/* Basics */}
          <FormSection label={t("experts.teamEditor.basics")}>
            <div className="flex flex-col gap-5">
              <FieldShell id="team-name" label={t("experts.teamEditor.name")} required>
                <div className="flex items-center gap-3">
                  <AvatarUploader value={avatar} name={name} onChange={setAvatar} />
                  <Input
                    id="team-name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={t("experts.teamEditor.namePlaceholder")}
                    className="flex-1"
                  />
                </div>
              </FieldShell>
              <div className="grid gap-4 sm:grid-cols-2">
                <FieldShell id="team-slug" label={t("experts.teamEditor.handle")} required>
                  <Input
                    id="team-slug"
                    value={slug}
                    disabled={mode === "edit"}
                    onChange={(e) => {
                      setSlugTouched(true);
                      setSlug(slugify(e.target.value));
                    }}
                    className="font-mono text-xs"
                    placeholder="content-studio"
                  />
                  {mode === "create" && !validSlug && slug.length > 0 && (
                    <p className="text-destructive text-xs">{t("experts.teamEditor.slugError")}</p>
                  )}
                </FieldShell>
                <FieldShell id="team-category" label={t("experts.teamEditor.category")}>
                  <Select value={category} onValueChange={setCategory}>
                    <SelectTrigger id="team-category" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent position="popper">
                      {AGENT_CATEGORIES.map((c) => (
                        <SelectItem key={c} value={c}>
                          {t(`agentCategory.${c}`, { ns: "common" })}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </FieldShell>
              </div>
              <FieldShell id="team-description" label={t("experts.teamEditor.description")}>
                <Textarea
                  id="team-description"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  rows={3}
                  maxLength={500}
                  className="resize-y text-sm"
                  placeholder={t("experts.teamEditor.descriptionPlaceholder")}
                />
              </FieldShell>
            </div>
          </FormSection>

          {/* Showcase copy */}
          <FormSection label={t("experts.teamEditor.showcase")}>
            <div className="flex flex-col gap-5">
              <FieldShell
                id="team-highlights"
                label={t("experts.teamEditor.highlights")}
                hint={t("experts.teamEditor.highlightsHint")}
              >
                <TagsInput
                  value={highlights}
                  onChange={setHighlights}
                  placeholder={t("experts.teamEditor.highlightsPlaceholder")}
                />
              </FieldShell>
              <FieldShell
                id="team-prompts"
                label={t("experts.teamEditor.examplePrompts")}
                hint={t("experts.teamEditor.examplePromptsHint")}
              >
                <Textarea
                  id="team-prompts"
                  value={prompts}
                  onChange={(e) => setPrompts(e.target.value)}
                  rows={4}
                  className="resize-y text-sm"
                  placeholder={t("experts.teamEditor.examplePromptsPlaceholder")}
                />
              </FieldShell>
            </div>
          </FormSection>

          {/* Members */}
          <FormSection label={t("experts.teamEditor.members")}>
            <div className="flex flex-col gap-4">
              {members.length === 0 ? (
                <p className="text-muted-foreground text-sm">{t("experts.teamEditor.emptyMembers")}</p>
              ) : (
                <ul className="flex flex-col gap-2.5">
                  {members.map((m) => {
                    const agent = agentBySlug.get(m.agentSlug);
                    const isLead = leadSlug === m.agentSlug;
                    return (
                      <li
                        key={m.agentSlug}
                        className="border-border bg-card flex items-center gap-3 rounded-lg border p-2.5"
                      >
                        <AgentAvatar
                          size="default"
                          name={agent?.name ?? m.agentSlug}
                          avatar={agent?.avatar}
                          agent={agent}
                        />
                        <span className="text-foreground w-28 shrink-0 truncate text-sm font-medium">
                          {agent?.name ?? m.agentSlug}
                        </span>
                        <Input
                          value={m.roleLabel}
                          onChange={(e) => setRole(m.agentSlug, e.target.value)}
                          placeholder={t("experts.teamEditor.rolePlaceholder")}
                          className="h-8 flex-1 text-sm"
                        />
                        <Button
                          type="button"
                          size="sm"
                          variant={isLead ? "default" : "outline"}
                          className="shrink-0"
                          onClick={() => setLeadSlug(m.agentSlug)}
                        >
                          <Crown className="size-3.5" />
                          {t("experts.lead")}
                        </Button>
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          className="text-muted-foreground hover:text-destructive size-8 shrink-0"
                          onClick={() => removeMember(m.agentSlug)}
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              )}

              {available.length > 0 && (
                <Select value="" onValueChange={addMember}>
                  <SelectTrigger className="w-full">
                    <span className="text-muted-foreground flex items-center gap-1.5 text-sm">
                      <Plus className="size-4" />
                      {t("experts.teamEditor.addMember")}
                    </span>
                  </SelectTrigger>
                  <SelectContent position="popper">
                    {available.map((a) => (
                      <SelectItem key={a.slug} value={a.slug}>
                        {a.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>
          </FormSection>
        </div>
      </div>

      {/* Sticky action bar */}
      <div className="bg-card sticky bottom-0 border-t px-6 py-2.5">
        <div className="mx-auto flex w-full max-w-3xl items-center justify-between gap-4">
          <Button type="button" variant="outline" size="sm" onClick={() => navigate(back.href)}>
            {t("experts.teamEditor.cancel")}
          </Button>
          <SaveButton
            size="sm"
            pending={pending}
            disabled={!valid}
            onClick={submit}
            label={mode === "create" ? t("experts.teamEditor.create") : t("experts.teamEditor.save")}
            savingLabel={t("experts.teamEditor.saving")}
          />
        </div>
      </div>
    </div>
  );
}

// ── Tags input — up to 3 short value tags; Enter or comma commits, × removes ────
const MAX_TAGS = 3;

function TagsInput({
  value,
  onChange,
  placeholder,
}: {
  value: string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
}) {
  const [draft, setDraft] = useState("");
  const full = value.length >= MAX_TAGS;

  const commit = () => {
    const tag = draft.trim();
    if (tag.length === 0 || full || value.includes(tag)) {
      setDraft("");
      return;
    }
    onChange([...value, tag.slice(0, 24)]);
    setDraft("");
  };

  return (
    <div className="flex flex-col gap-2">
      {value.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {value.map((tag) => (
            <span
              key={tag}
              className="border-border bg-muted/40 text-foreground/80 inline-flex items-center gap-1 rounded-full border py-1 pr-1.5 pl-2.5 text-xs"
            >
              {tag}
              <button
                type="button"
                onClick={() => onChange(value.filter((h) => h !== tag))}
                className="hover:bg-muted text-muted-foreground hover:text-foreground rounded-full p-0.5 transition-colors"
              >
                <X className="size-3" />
              </button>
            </span>
          ))}
        </div>
      )}
      {!full && (
        <Input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === ",") {
              e.preventDefault();
              commit();
            }
          }}
          onBlur={commit}
          maxLength={24}
          placeholder={placeholder}
        />
      )}
    </div>
  );
}
