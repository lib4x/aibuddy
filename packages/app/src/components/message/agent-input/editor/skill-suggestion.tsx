import { PluginKey } from "@tiptap/pm/state";
import { ReactRenderer } from "@tiptap/react";
import type { SuggestionOptions } from "@tiptap/suggestion";

import { SkillSuggestionPopup, type SkillSuggestionPopupRef } from "./skill-suggestion-popup";

/**
 * Explicit plugin key — without one, Mention's suggestion uses an internal
 * key we can't reach. editor-core needs to inspect plugin state to know
 * whether the popup is open (and thus whether to forfeit Enter / Arrow keys
 * to the suggestion handler instead of consuming them for form submit).
 */
export const SkillSuggestionPluginKey = new PluginKey("skill-suggestion");

/**
 * Suggestion lifecycle adapter for the `/skill` typeahead.
 *
 * Tightly coupled to the Mention extension's plugin model:
 *   - `items()` returns candidate list — we hand suggestion an empty array
 *     and let the popup do its own filtering via `useAvailableSkills` (the
 *     same hook v1 uses). This sidesteps the tiptap-recommended pattern of
 *     passing items through suggestion, because:
 *       a) we'd need to thread the live skills list into every editor
 *          re-render, fighting React lifecycle for stable extension identity;
 *       b) the popup is already a React tree, hooks belong inside it.
 *
 *   - `render()` returns ReactRenderer-driven lifecycle (onStart / onUpdate /
 *     onKeyDown / onExit). The renderer creates an absolutely-positioned div
 *     containing the popup, mounted near the trigger via clientRect, torn
 *     down on exit.
 *
 *   - `command()` runs when the user picks a skill. Inserts a SkillNode
 *     (atomic, rendered as an inline chip inside the input) + trailing space,
 *     replacing the typed `/<query>`. Reference: agent-input-skill1.png.
 */
export function createSkillSuggestion(): Omit<SuggestionOptions, "editor"> {
  return {
    char: "/",
    pluginKey: SkillSuggestionPluginKey,
    // Trigger only when `/` is at start of doc or after whitespace, so URLs
    // (`/etc/passwd`) and inline `a/b` paths don't open the picker. Empty
    // string in the list covers the "very first character of document" case
    // — without it, typing `/` at line 1 col 0 would be silently ignored.
    allowedPrefixes: ["", " ", "\t", "\n"],
    startOfLine: false,

    // We ignore tiptap's filtering pipeline — popup uses live data via
    // useAvailableSkills. Returning a static stub keeps the plugin happy.
    items: () => [],

    command: ({ editor, range, props }) => {
      const name = (props as { name: string }).name;
      // Replace the `/query` range with the inline SkillNode + a trailing space.
      editor
        .chain()
        .focus()
        .insertContentAt(range, [
          { type: "skill", attrs: { id: name } },
          { type: "text", text: " " },
        ])
        .run();
    },

    render: () => {
      let renderer: ReactRenderer<SkillSuggestionPopupRef, PopupProps> | null = null;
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
        // Anchor: popup bottom = trigger top - 6px gap. If not enough space
        // above (rect.top < 320), flip below the trigger.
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

          renderer = new ReactRenderer<SkillSuggestionPopupRef, PopupProps>(SkillSuggestionPopup, {
            editor: props.editor,
            props: {
              query: props.query,
              onCommand: (name: string) => {
                // Suggestion plugin exposes `command()` via its own props —
                // re-route through it so the proper range is replaced.
                props.command({ name } as never);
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
            onCommand: (name: string) => {
              props.command({ name } as never);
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

// Props handed to the popup component by ReactRenderer.
interface PopupProps {
  query: string;
  onCommand: (name: string) => void;
}
