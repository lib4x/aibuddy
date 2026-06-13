import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Placeholder from "@tiptap/extension-placeholder";
import { EditorContent, useEditor, type Editor, type Extensions } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";

import { cn } from "@/lib/utils";
import { usePromptInputAttachments } from "@/components/ai-elements/prompt-input";

import { AgentMention } from "./mention-extension";
import { AgentMentionSuggestionPluginKey, createMentionSuggestion } from "./mention-suggestion";
import type { MentionItem } from "./mention-suggestion-popup";
import { serializeEditorText } from "./serialize";
import { Skill } from "./skill-extension";
import { createSkillSuggestion, SkillSuggestionPluginKey } from "./skill-suggestion";

// ─────────────────────────────────────────────
// Props
// ─────────────────────────────────────────────

export interface EditorCoreProps {
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  /**
   * Notified on every editor update with the serialized text. Used by the
   * outer wrapper to keep the hidden `<input name="message">` in sync so
   * the surrounding form's FormData read works unchanged.
   */
  onTextChange: (text: string) => void;
  /**
   * Notified on Enter (no shift, not composing). The wrapper calls
   * `form.requestSubmit()` — keeping submission logic out of the editor.
   */
  onSubmitRequest: () => void;
  /** Exposes the editor instance for external reset / focus. */
  onReady?: (editor: Editor) => void;
  /**
   * When provided, enables `@mention` typeahead. Items are read live from
   * `mentionables` via an internal ref so updates flow through without
   * rebuilding the editor. `undefined` (default) → `@` disabled entirely
   * (extension not registered). Chat (channels) passes agent members; task
   * leaves it undefined.
   */
  mentionables?: MentionItem[];
  /**
   * Enables the `/skill` trigger (slash typeahead + inline skill chips).
   * Default `true`. Pass `false` to drop the Skill extension entirely so `/`
   * is inert — symmetric with `mentionables`. Mirrors AgentInput's `showSkills`
   * so the `+`-menu Skills submenu and the `/` trigger toggle together.
   */
  skillsEnabled?: boolean;
}

// ─────────────────────────────────────────────
// EditorCore — TipTap instance + paragraph-text + Skill atomic + Placeholder
// ─────────────────────────────────────────────

export function EditorCore({
  placeholder = "",
  disabled,
  className,
  onTextChange,
  onSubmitRequest,
  onReady,
  mentionables,
  skillsEnabled = true,
}: EditorCoreProps) {
  const attachments = usePromptInputAttachments();
  const [isComposing, setIsComposing] = useState(false);

  // Latest callbacks via ref — extensions/editorProps are stable across
  // re-renders, so they MUST read from refs to see fresh callbacks.
  const cbRef = useRef({ onSubmitRequest, attachments });
  cbRef.current = { onSubmitRequest, attachments };
  const composingRef = useRef(isComposing);
  composingRef.current = isComposing;

  // Mention items live in a ref so the suggestion plugin (stable identity)
  // can read the latest list without editor recreation. Tracked also as
  // state so we can conditionally enable the extension when items are
  // available — caller passing `undefined` means "no mentions, ever".
  const mentionablesRef = useRef<MentionItem[]>(mentionables ?? []);
  mentionablesRef.current = mentionables ?? [];
  const mentionEnabled = mentionables !== undefined;

  // Build extension list once per `mentionEnabled` flag — toggling enable/
  // disable mid-session is rare (chat vs task is decided at mount) so the
  // cost of re-instantiating the editor on this flag flip is acceptable.
  const extensions = useMemo(() => {
    const base: Extensions = [
      // StarterKit pulled in but stripped of every formatting/list/heading
      // extension — chat input is plain prose + atomic skill chips.
      // Keep: Document / Paragraph / Text / HardBreak / UndoRedo / GapCursor /
      // DropCursor. Drop everything else.
      StarterKit.configure({
        blockquote: false,
        bold: false,
        bulletList: false,
        code: false,
        codeBlock: false,
        heading: false,
        horizontalRule: false,
        italic: false,
        listItem: false,
        listKeymap: false,
        link: false,
        orderedList: false,
        strike: false,
        underline: false,
        trailingNode: false,
      }),
      Placeholder.configure({ placeholder: () => placeholder }),
    ];
    if (skillsEnabled) {
      base.push(
        Skill.configure({
          HTMLAttributes: { "data-type": "skill" },
          renderText({ node }) {
            return `/${node.attrs.id} `;
          },
          deleteTriggerWithBackspace: true,
          suggestion: createSkillSuggestion(),
        }),
      );
    }
    if (mentionEnabled) {
      base.push(
        AgentMention.configure({
          HTMLAttributes: { "data-type": "agent-mention" },
          renderText({ node }) {
            return `@${node.attrs.id} `;
          },
          deleteTriggerWithBackspace: false,
          suggestion: createMentionSuggestion(() => mentionablesRef.current),
        }),
      );
    }
    return base;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- placeholder is read via fn ref, mentionablesRef is mutable
  }, [mentionEnabled, skillsEnabled]);

  const editor = useEditor(
    {
      extensions,
      editorProps: {
        attributes: {
          // Outline removed, caret stays visible. Padding: horizontal only —
          // py-0 keeps the contenteditable flush with its container, vertical
          // breathing comes from PromptInputBody / outer chrome.
          // Heights: min-h-12 (48px ≈ 1 line + chrome) → max-h-36 (144px ≈ 6
          // lines before internal scroll). Tightened from 16/48 to match the
          // py-0 baseline — keeps 1:3 floor-to-ceiling ratio.
          class: cn(
            "field-sizing-content max-h-36 min-h-12 outline-none px-3 py-0 text-base md:text-sm",
            "break-words whitespace-pre-wrap",
            "[&_p]:my-0 [&_p:empty]:before:content-['']",
          ),
        },
        handleKeyDown(view, event) {
          // When ANY suggestion popup (skill `/` or mention `@`) is open,
          // surrender navigation / commit keys to its plugin handler. PM calls
          // editorProps' handleKeyDown BEFORE plugin-level ones, so without
          // this guard Enter would always submit the form even with picker open.
          const skillActive = SkillSuggestionPluginKey.getState(view.state)?.active;
          const mentionActive = AgentMentionSuggestionPluginKey.getState(view.state)?.active;
          if (
            (skillActive || mentionActive) &&
            (event.key === "Enter" || event.key === "ArrowUp" || event.key === "ArrowDown" || event.key === "Tab")
          ) {
            return false;
          }

          // Enter → submit (mirrors v1 textarea). Shift+Enter / IME composing
          // → let TipTap handle (insert newline / accept composition).
          if (event.key === "Enter" && !event.shiftKey && !composingRef.current && !event.isComposing) {
            event.preventDefault();
            cbRef.current.onSubmitRequest();
            return true;
          }

          // Backspace on empty editor → drop last attachment (v1 parity).
          if (event.key === "Backspace") {
            const editorInst = editor;
            if (editorInst && editorInst.isEmpty && cbRef.current.attachments.files.length > 0) {
              const last = cbRef.current.attachments.files.at(-1);
              if (last) {
                event.preventDefault();
                cbRef.current.attachments.remove(last.id);
                return true;
              }
            }
          }
          return false;
        },
        handlePaste(_view, event) {
          // File paste → divert to attachments (v1 parity).
          const items = event.clipboardData?.items;
          if (!items) return false;
          const files: File[] = [];
          for (const item of items) {
            if (item.kind === "file") {
              const file = item.getAsFile();
              if (file) files.push(file);
            }
          }
          if (files.length > 0) {
            event.preventDefault();
            cbRef.current.attachments.add(files);
            return true;
          }
          return false;
        },
      },
      onUpdate: ({ editor: ed }) => {
        onTextChange(serializeEditorText(ed));
      },
      onCreate: ({ editor: ed }) => {
        onReady?.(ed);
        // Emit initial text so the hidden input reflects any seed content.
        onTextChange(serializeEditorText(ed));
      },
      editable: !disabled,
      // SSR-safe: defer DOM-binding until effect.
      immediatelyRender: false,
    },
    [mentionEnabled, skillsEnabled],
  );
  // ^ deps — recreate editor when mention / skill support flips on/off. Channel
  // data loads async; without this the editor created during conversation-
  // undefined would stay mentionless even after `mentionables` becomes
  // available. `skillsEnabled` is fixed at mount per surface (chat vs task) but
  // is listed for symmetry / correctness if a caller ever toggles it.

  // Sync disabled state if it changes.
  useEffect(() => {
    if (editor) editor.setEditable(!disabled);
  }, [editor, disabled]);

  // Surface placeholder updates without recreating the editor — Placeholder
  // extension reads the latest value because we pass a function reference.
  // (Re-render triggers DOM repaint of placeholder via decoration.)
  useEffect(() => {
    if (editor) editor.view.dispatch(editor.state.tr);
  }, [editor, placeholder]);

  const handleCompositionStart = useCallback(() => setIsComposing(true), []);
  const handleCompositionEnd = useCallback(() => setIsComposing(false), []);

  return (
    <div
      onCompositionStart={handleCompositionStart}
      onCompositionEnd={handleCompositionEnd}
      className={cn("w-full", disabled && "pointer-events-none opacity-50", className)}
    >
      <EditorContent editor={editor} />
    </div>
  );
}
