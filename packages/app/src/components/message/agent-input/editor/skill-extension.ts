import { Mention } from "@tiptap/extension-mention";
import { ReactNodeViewRenderer } from "@tiptap/react";

import { SkillChipView } from "./skill-chip-view";

/**
 * Skill atomic node — extends TipTap Mention configured for `/skill`.
 *
 * Why extend Mention rather than write from scratch:
 *   Mention already has every property we need — `atom: true`, `inline: true`,
 *   `selectable: false`, suggestion-plugin integration, attr storage. We only
 *   override:
 *     - name (`skill` instead of `mention`) for clarity / future @user coexistence
 *     - addNodeView (React chip rendering via SkillChipView)
 *     - addKeyboardShortcuts (Backspace replaces chip with `/` to reopen picker)
 *     - default renderText (we want trailing space so server-side
 *       `scanSkillSegments` reads it as a COMPLETED skill, not a partial)
 *
 * Suggestion config is wired in `editor-core.tsx` via `Skill.configure({...})`
 * because it depends on React-hook data (useAvailableSkills) which the
 * extension itself cannot access.
 */
export const Skill = Mention.extend({
  name: "skill",

  addNodeView() {
    return ReactNodeViewRenderer(SkillChipView);
  },

  parseHTML() {
    return [{ tag: 'span[data-type="skill"]' }];
  },

  /**
   * Backspace on a chip: delete the chip outright. We deliberately do NOT
   * re-insert a `/` — a leftover slash would immediately re-open the picker,
   * which reads as "delete didn't work". Deselecting a skill should just
   * remove it; the user re-types `/` if they want a different one.
   *
   * Returns false to fall through when the chip is NOT directly before the
   * caret (e.g. cursor mid-text), so plain backspace still works normally.
   */
  addKeyboardShortcuts() {
    return {
      Backspace: () => {
        const { editor } = this;
        const { selection } = editor.state;
        if (!selection.empty) return false;

        const { $from } = selection;
        const nodeBefore = $from.nodeBefore;
        if (!nodeBefore || nodeBefore.type.name !== this.name) return false;

        const pos = $from.pos - nodeBefore.nodeSize;
        return editor.chain().focus().deleteRange({ from: pos, to: $from.pos }).run();
      },
    };
  },
}).configure({
  // Default config — overridden when configure() is called again in editor-core.
  HTMLAttributes: { "data-type": "skill" },
  renderText({ node }) {
    // Trailing space → server reads as completed skill segment.
    return `/${node.attrs.id} `;
  },
  // We handle chip-delete + reinsert `/` manually via addKeyboardShortcuts,
  // so the built-in trigger-deletion path is unused. Leave at default false.
  deleteTriggerWithBackspace: false,
});
