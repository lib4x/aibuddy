import { PluginKey } from "@tiptap/pm/state";
import { ReactRenderer } from "@tiptap/react";
import type { SuggestionOptions } from "@tiptap/suggestion";

import { MentionSuggestionPopup, type MentionItem, type MentionSuggestionPopupRef } from "./mention-suggestion-popup";

export const AgentMentionSuggestionPluginKey = new PluginKey("agent-mention-suggestion");

/**
 * Suggestion lifecycle for `@mention` typeahead — mirrors `createSkillSuggestion`
 * but driven by external `getItems` callback so chat's channel-members React
 * state can flow through the suggestion plugin without re-instantiating the
 * editor on each change.
 *
 * Items shape: `{ id, slug, name, avatar? }`. The popup filters by slug/name
 * via `useMemo`; selecting a row inserts an atomic agent-mention chip.
 */
export function createMentionSuggestion(getItems: () => MentionItem[]): Omit<SuggestionOptions, "editor"> {
  return {
    char: "@",
    pluginKey: AgentMentionSuggestionPluginKey,
    // Trigger only when `@` is at start of doc or after whitespace, so
    // email-looking text (`alice@example.com`) doesn't open the picker.
    allowedPrefixes: ["", " ", "\t", "\n"],
    startOfLine: false,

    // Items pulled live by the popup via getItems — keeps suggestion plugin
    // stateless (parallel to skill-suggestion's empty-items pattern).
    items: () => [],

    command: ({ editor, range, props }) => {
      const item = props as unknown as MentionItem;
      editor
        .chain()
        .focus()
        .insertContentAt(range, [
          // id = slug (drives `@slug` routing); label + avatar drive the chip.
          { type: "agent-mention", attrs: { id: item.slug, label: item.name, avatar: item.avatar ?? null } },
          { type: "text", text: " " },
        ])
        .run();
    },

    render: () => {
      let renderer: ReactRenderer<MentionSuggestionPopupRef, PopupProps> | null = null;
      let popupEl: HTMLDivElement | null = null;
      let lastClientRect: (() => DOMRect | null) | null | undefined = null;

      const reposition = () => {
        if (!popupEl) return;
        const rect = lastClientRect?.();
        if (!rect) {
          popupEl.style.display = "none";
          return;
        }
        popupEl.style.display = "block";
        popupEl.style.position = "fixed";
        const popupHeight = popupEl.offsetHeight || 240;
        const flipBelow = rect.top < popupHeight + 16;
        if (flipBelow) {
          popupEl.style.top = `${rect.bottom + 6}px`;
          popupEl.style.bottom = "auto";
        } else {
          popupEl.style.top = "auto";
          popupEl.style.bottom = `${window.innerHeight - rect.top + 6}px`;
        }
        popupEl.style.left = `${rect.left}px`;
        popupEl.style.zIndex = "60";
      };

      return {
        onStart: (props) => {
          popupEl = document.createElement("div");
          document.body.appendChild(popupEl);
          lastClientRect = props.clientRect;

          renderer = new ReactRenderer<MentionSuggestionPopupRef, PopupProps>(MentionSuggestionPopup, {
            editor: props.editor,
            props: {
              query: props.query,
              getItems,
              onCommand: (item: MentionItem) => {
                props.command(item as never);
              },
            },
            as: undefined,
            className: undefined,
          });

          if (renderer.element) popupEl.appendChild(renderer.element);
          reposition();
        },

        onUpdate: (props) => {
          lastClientRect = props.clientRect;
          renderer?.updateProps({
            query: props.query,
            getItems,
            onCommand: (slug: string) => {
              props.command({ slug } as never);
            },
          });
          reposition();
        },

        onKeyDown: (props) => {
          if (props.event.key === "Escape") {
            return false;
          }
          return renderer?.ref?.onKeyDown(props.event) ?? false;
        },

        onExit: () => {
          renderer?.destroy();
          if (popupEl?.parentNode) popupEl.parentNode.removeChild(popupEl);
          renderer = null;
          popupEl = null;
          lastClientRect = null;
        },
      };
    },
  };
}

interface PopupProps {
  query: string;
  onCommand: (item: MentionItem) => void;
  getItems: () => MentionItem[];
}
