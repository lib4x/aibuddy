import { Mention } from "@tiptap/extension-mention";
import { ReactNodeViewRenderer } from "@tiptap/react";

import { MentionChipView } from "./mention-chip-view";

/**
 * Agent mention atomic node — parallel to `Skill` but triggered by `@`.
 *
 * Sits alongside Skill in the editor; they coexist because each has its own
 * pluginKey and trigger char. Backspace on the chip restores `@` so the user
 * can immediately pick a different agent (mirrors Skill's `/` re-trigger).
 *
 * Suggestion is wired by the consumer (editor-core) via configure() — items
 * come from the chat layer's channel members list.
 */
export const AgentMention = Mention.extend({
  name: "agent-mention",

  // Keep the base `id` (= slug, used for `@slug` routing) + `label`, and add
  // `avatar` so the chip can render the expert's face + display name.
  addAttributes() {
    return {
      ...this.parent?.(),
      avatar: {
        default: null,
        parseHTML: (el) => el.getAttribute("data-avatar"),
        renderHTML: (attrs) => (attrs.avatar ? { "data-avatar": attrs.avatar as string } : {}),
      },
    };
  },

  addNodeView() {
    return ReactNodeViewRenderer(MentionChipView);
  },

  parseHTML() {
    return [{ tag: 'span[data-type="agent-mention"]' }];
  },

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
        return editor.chain().focus().insertContentAt({ from: pos, to: $from.pos }, "@").run();
      },
    };
  },
}).configure({
  HTMLAttributes: { "data-type": "agent-mention" },
  renderText({ node }) {
    // Trailing space — server-side mention extractor reads `@slug ` as a
    // completed mention segment (parallel to skill's `/name ` convention).
    return `@${node.attrs.id} `;
  },
  deleteTriggerWithBackspace: false,
});
