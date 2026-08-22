import { useId, useMemo, useState } from "react";
import { Undo2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

import {
  buildInstructionBlock,
  insertInstructionBlock,
  INSTRUCTION_MAX_CHARS,
  INSTRUCTION_MIN_CHARS,
  type InstructionPart,
  type InstructionStructure,
} from "../instruction-structure";
import { CardHeading, CheckList, EditorCard, InsetPanel, type CheckItem } from "./editor-primitives";

/**
 * Instruction step — ONE editable document plus assistance that never edits it
 * behind the user's back.
 *
 * Three affordances, in the order authors actually need them:
 *   1. skeleton — an empty box is the worst starting point; the skeleton gives
 *      the canonical section order (role → method → guard → output) to fill in.
 *   2. gap question — one question at a time for the first missing part, with
 *      the reason it matters. The answer becomes a PROPOSED block.
 *   3. proposal — shown as an additive diff the user writes in or discards, and
 *      one level of undo after writing in.
 *
 * The textarea remains the source of truth at all times: anything the assistant
 * produces lands there as text the user can rewrite.
 */

export interface InstructionPanelProps {
  value: string;
  onChange: (next: string) => void;
  structure: InstructionStructure;
}

interface Proposal {
  block: string;
  reason: string;
}

export function InstructionPanel({ value, onChange, structure }: InstructionPanelProps) {
  const { t } = useTranslation("chat");
  const editorId = useId();
  const [answer, setAnswer] = useState("");
  const [skipped, setSkipped] = useState<InstructionPart[]>([]);
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [undoSnapshot, setUndoSnapshot] = useState<string | null>(null);

  const openPart = useMemo<InstructionPart | null>(() => {
    if (value.trim().length === 0) return null;
    return structure.missing.find((part) => !skipped.includes(part)) ?? null;
  }, [structure.missing, skipped, value]);

  const checks: CheckItem[] = [
    ...(["role", "steps", "guard", "output", "fallback"] as const).map((part) => ({
      id: part,
      ok: structure.present[part],
      label: t(`experts.editor.partCheck.${part}.${structure.present[part] ? "ok" : "fail"}`),
      hint: t(`experts.editor.partCheck.${part}.hint`),
    })),
    {
      id: "length",
      ok: structure.charCount >= INSTRUCTION_MIN_CHARS && structure.charCount <= INSTRUCTION_MAX_CHARS,
      label:
        structure.charCount === 0
          ? t("experts.editor.partCheck.length.empty")
          : structure.charCount < INSTRUCTION_MIN_CHARS
            ? t("experts.editor.partCheck.length.short")
            : structure.charCount > INSTRUCTION_MAX_CHARS
              ? t("experts.editor.partCheck.length.long")
              : t("experts.editor.partCheck.length.ok"),
      hint: t("experts.editor.partCheck.length.hint"),
    },
  ];

  const applyProposal = () => {
    if (proposal === null) return;
    setUndoSnapshot(value);
    onChange(insertInstructionBlock(value, proposal.block));
    setProposal(null);
    setAnswer("");
  };

  const proposeFromAnswer = () => {
    if (openPart === null || answer.trim().length === 0) return;
    setProposal({
      block: buildInstructionBlock({
        part: openPart,
        answer,
        heading: t(`experts.editor.blockHeading.${openPart}`),
        prefix: t(`experts.editor.blockPrefix.${openPart}`),
        terminator: t("experts.editor.blockTerminator"),
      }),
      reason: t("experts.editor.proposal.fromAnswer", { question: t(`experts.editor.gap.${openPart}.question`) }),
    });
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start">
      <div className="flex min-w-0 flex-col gap-4">
        <EditorCard className="overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5">
            <div className="flex items-center gap-2">
              <span className="font-mono text-xs">{t("experts.editor.instructions.docLabel")}</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setUndoSnapshot(value);
                  onChange(
                    value.trim().length === 0
                      ? t("experts.editor.skeleton")
                      : `${value.replace(/\s+$/, "")}\n\n${t("experts.editor.skeleton")}`,
                  );
                }}
              >
                {t("experts.editor.instructions.insertSkeleton")}
              </Button>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-muted-foreground text-[11px]" aria-live="polite">
                {t("experts.editor.instructions.charCount", { count: structure.charCount })}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={undoSnapshot === null}
                onClick={() => {
                  if (undoSnapshot === null) return;
                  onChange(undoSnapshot);
                  setUndoSnapshot(null);
                }}
              >
                <Undo2 aria-hidden="true" className="size-3.5" />
                {t("experts.editor.instructions.undo")}
              </Button>
            </div>
          </div>

          <label htmlFor={editorId} className="sr-only">
            {t("experts.editor.instructions.docLabel")}
          </label>
          <Textarea
            id={editorId}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            spellCheck={false}
            aria-describedby={`${editorId}-hint`}
            className="min-h-[22rem] resize-y rounded-none border-0 font-mono text-xs leading-relaxed focus-visible:ring-0"
            placeholder={t("experts.editor.instructions.placeholder")}
          />
          <p id={`${editorId}-hint`} className="text-muted-foreground border-t px-4 py-2.5 text-[11px] leading-relaxed">
            {t("experts.editor.instructions.hint")}
          </p>
        </EditorCard>

        {openPart !== null && (
          <InsetPanel className="flex flex-col gap-3">
            <CardHeading
              title={t("experts.editor.gap.title")}
              hint={t("experts.editor.gap.remaining", { count: structure.missing.length })}
            />
            <p className="text-sm leading-relaxed text-pretty">{t(`experts.editor.gap.${openPart}.question`)}</p>
            <p className="text-muted-foreground text-xs leading-relaxed text-pretty">
              {t(`experts.editor.gap.${openPart}.why`)}
            </p>
            <div className="flex flex-wrap gap-2">
              <label htmlFor={`${editorId}-answer`} className="sr-only">
                {t(`experts.editor.gap.${openPart}.question`)}
              </label>
              <Input
                id={`${editorId}-answer`}
                value={answer}
                onChange={(event) => setAnswer(event.target.value)}
                placeholder={t(`experts.editor.gap.${openPart}.placeholder`)}
                className="min-w-[16rem] flex-1"
              />
              <Button type="button" onClick={proposeFromAnswer} disabled={answer.trim().length === 0}>
                {t("experts.editor.gap.propose")}
              </Button>
              <Button type="button" variant="outline" onClick={() => setSkipped((prev) => [...prev, openPart])}>
                {t("experts.editor.gap.skip")}
              </Button>
            </div>
          </InsetPanel>
        )}

        {proposal !== null && (
          <ProposalCard proposal={proposal} onAccept={applyProposal} onDiscard={() => setProposal(null)} />
        )}
      </div>

      <InsetPanel className="flex flex-col gap-3">
        <CardHeading
          title={t("experts.editor.partCheck.title")}
          hint={t("experts.editor.partCheck.score", { score: structure.score, total: 5 })}
        />
        <div role="status" aria-live="polite">
          <CheckList items={checks} label={t("experts.editor.partCheck.title")} />
        </div>
      </InsetPanel>
    </div>
  );
}

function ProposalCard({
  proposal,
  onAccept,
  onDiscard,
}: {
  proposal: Proposal;
  onAccept: () => void;
  onDiscard: () => void;
}) {
  const { t } = useTranslation("chat");
  const lines = proposal.block.split("\n");

  return (
    <InsetPanel className="flex flex-col gap-3">
      <CardHeading title={t("experts.editor.proposal.title")} hint={proposal.reason} />
      {/* Additive diff: each line is marked with a "+" in text, not by colour alone. */}
      <ul
        aria-label={t("experts.editor.proposal.diffLabel")}
        className="bg-card border-border/60 flex flex-col rounded-md border p-3"
      >
        {lines.map((line, index) => (
          <li key={`${index}-${line}`} className="flex gap-2 font-mono text-[11px] leading-relaxed">
            <span aria-hidden="true" className="text-emerald-600">
              +
            </span>
            <span className="whitespace-pre-wrap">{line}</span>
          </li>
        ))}
      </ul>
      <div className="flex gap-2">
        <Button type="button" onClick={onAccept}>
          {t("experts.editor.proposal.accept")}
        </Button>
        <Button type="button" variant="outline" onClick={onDiscard}>
          {t("experts.editor.proposal.discard")}
        </Button>
      </div>
    </InsetPanel>
  );
}
