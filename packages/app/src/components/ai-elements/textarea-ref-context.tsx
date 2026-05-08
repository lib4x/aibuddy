import { createContext, useContext } from "react";

/**
 * Exposes the live `<textarea>` element that lives inside `AgentInput`'s
 * `textareaOverlay` wrapper to its overlay children.
 *
 * Why this exists: overlays (e.g., the inline-skill mirror, the slash-picker
 * popover) need the real DOM textarea for scroll sync, focus tracking, and
 * popover anchoring. Without context they had to traverse with
 * `document.querySelector('textarea[name="message"]')` — coupling them to
 * the magic `name` attribute of `PromptInputTextarea`. The context makes
 * the dependency explicit and rename-safe.
 *
 * Consumers must tolerate `null` — the element is captured asynchronously
 * via a layout effect after the wrapper mounts.
 */
const TextareaRefContext = createContext<HTMLTextAreaElement | null>(null);

export const TextareaRefProvider = TextareaRefContext.Provider;

export function useTextareaElement(): HTMLTextAreaElement | null {
  return useContext(TextareaRefContext);
}
