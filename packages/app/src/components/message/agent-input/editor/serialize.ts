import type { Editor } from "@tiptap/react";

/**
 * Serialize editor doc → plain text the server's `parseSkillActivation`
 * already understands.
 *
 * TipTap's built-in `editor.getText()` returns the raw text content but
 * **omits atomic nodes by default** (it doesn't know how to stringify them
 * without our hint). We pass `blockSeparator: "\n"` for paragraph breaks
 * and `textSerializers` so each SkillNode contributes `/<name> ` to the
 * output — exactly what `scanSkillSegments` expects for a completed skill.
 *
 * This is the same string the server would see if a v1 user typed `/foo `
 * by hand. No server-side changes required.
 */
export function serializeEditorText(editor: Editor): string {
  return editor.getText({
    blockSeparator: "\n",
    textSerializers: {
      skill: ({ node }) => {
        const name = (node.attrs.id as string | null) ?? "";
        return `/${name} `;
      },
      "agent-mention": ({ node }) => {
        const slug = (node.attrs.id as string | null) ?? "";
        return `@${slug} `;
      },
    },
  });
}
