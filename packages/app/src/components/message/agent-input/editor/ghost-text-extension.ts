import { Extension } from "@tiptap/react";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { Plugin, PluginKey } from "@tiptap/pm/state";

// ── Plugin state ──────────────────────────────────────────────

const GhostTextKey = new PluginKey<string>("ghostText");

// ── Extension ────────────────────────────────────────────────

export const GhostText = Extension.create({
  name: "ghostText",

  addProseMirrorPlugins() {
    return [
      new Plugin<string>({
        key: GhostTextKey,

        state: {
          init: () => "",
          apply(tr, prev) {
            const next = tr.getMeta(GhostTextKey) as string | undefined;
            return next !== undefined ? next : prev;
          },
        },

        props: {
          decorations(editorState) {
            const text = GhostTextKey.getState(editorState);
            if (!text) return DecorationSet.empty;

            // Place the ghost widget at the very end of the document.
            const pos = editorState.doc.content.size;
            const widget = Decoration.widget(
              pos,
              () => {
                const span = document.createElement("span");
                span.setAttribute("data-ghost-text", "true");
                span.setAttribute("aria-hidden", "true");
                // Intentionally not selectable — it's preview text only.
                span.style.userSelect = "none";
                span.style.pointerEvents = "none";
                span.className =
                  "text-muted-foreground/50 italic pointer-events-none select-none";
                span.textContent = text;
                return span;
              },
              { side: 1 }, // render after the last real character
            );

            return DecorationSet.create(editorState.doc, [widget]);
          },
        },
      }),
    ];
  },

  addCommands() {
    return {
      setGhostText:
        (text: string) =>
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        ({ tr, dispatch }: any) => {
          if (dispatch) tr.setMeta(GhostTextKey, text);
          return true;
        },
    };
  },
});

// ── Command type augmentation ─────────────────────────────────
// Augment @tiptap/react which re-exports Commands from @tiptap/core.

declare module "@tiptap/react" {
  interface Commands<ReturnType> {
    ghostText: {
      /** Show `text` as non-interactive ghost text at the end of the editor. */
      setGhostText: (text: string) => ReturnType;
    };
  }
}
