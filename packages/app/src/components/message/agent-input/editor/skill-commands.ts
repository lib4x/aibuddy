import type { Editor } from "@tiptap/react";

// ─────────────────────────────────────────────
// Editor-side skill helpers — drive the same atomic `skill` chips the `/`
// typeahead produces, so the `+` menu's Skills submenu and the slash picker
// share ONE source of truth (the editor doc). Chips serialize to `/name `
// tokens the backend already parses (scanSkillSegments / injectUserSkills).
// ─────────────────────────────────────────────

const SKILL_NODE = "skill";

/** Names of every skill chip currently in the document (dedup, any position). */
export function getActiveSkillNames(editor: Editor): Set<string> {
  const names = new Set<string>();
  editor.state.doc.descendants((node) => {
    if (node.type.name === SKILL_NODE) {
      const id = node.attrs.id as string | null;
      if (id) names.add(id);
    }
  });
  return names;
}

/** Insert a skill chip (+ trailing space) at the caret — mirrors the picker. */
export function insertSkill(editor: Editor, name: string): void {
  editor
    .chain()
    .focus()
    .insertContent([
      { type: SKILL_NODE, attrs: { id: name } },
      { type: "text", text: " " },
    ])
    .run();
}

/** Remove every chip for `name`, back-to-front so positions stay valid. Eats
 *  one trailing space the insert added. */
export function removeSkill(editor: Editor, name: string): void {
  const ranges: { from: number; to: number }[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === SKILL_NODE && node.attrs.id === name) {
      let to = pos + node.nodeSize;
      const after = editor.state.doc.textBetween(to, Math.min(to + 1, editor.state.doc.content.size));
      if (after === " ") to += 1;
      ranges.push({ from: pos, to });
    }
  });
  if (ranges.length === 0) return;
  const chain = editor.chain().focus();
  for (const r of ranges.reverse()) chain.deleteRange(r);
  chain.run();
}

/** Toggle a skill chip: remove if present, otherwise insert. */
export function toggleSkill(editor: Editor, name: string): void {
  if (getActiveSkillNames(editor).has(name)) removeSkill(editor, name);
  else insertSkill(editor, name);
}
