import { useCallback, useEffect, useRef, useState } from "react";
import Placeholder from "@tiptap/extension-placeholder";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";

import { cn } from "@/lib/utils";
import { usePromptInputAttachments } from "@/components/ai-elements/prompt-input";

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
}: EditorCoreProps) {
  const attachments = usePromptInputAttachments();
  const [isComposing, setIsComposing] = useState(false);

  // Latest callbacks via ref — extensions/editorProps are stable across
  // re-renders, so they MUST read from refs to see fresh callbacks.
  const cbRef = useRef({ onSubmitRequest, attachments });
  cbRef.current = { onSubmitRequest, attachments };
  const composingRef = useRef(isComposing);
  composingRef.current = isComposing;

  const editor = useEditor({
    extensions: [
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
      Skill.configure({
        HTMLAttributes: { "data-type": "skill" },
        renderText({ node }) {
          return `/${node.attrs.id} `;
        },
        deleteTriggerWithBackspace: true,
        suggestion: createSkillSuggestion(),
      }),
    ],
    editorProps: {
      attributes: {
        // Visually match v1 PromptInputTextarea: same padding / max-height,
        // outline removed, caret stays visible.
        class: cn(
          "field-sizing-content max-h-48 min-h-16 outline-none px-3 py-2 text-base md:text-sm",
          "break-words whitespace-pre-wrap",
          "[&_p]:my-0 [&_p:empty]:before:content-['']",
        ),
      },
      handleKeyDown(view, event) {
        // When the skill suggestion popup is open, surrender navigation /
        // commit keys to its plugin handler. ProseMirror calls editorProps'
        // handleKeyDown BEFORE plugin-level ones, so without this guard
        // Enter would always submit the form even with the picker open.
        const suggestion = SkillSuggestionPluginKey.getState(view.state);
        if (suggestion?.active && (event.key === "Enter" || event.key === "ArrowUp" || event.key === "ArrowDown")) {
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
  });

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
