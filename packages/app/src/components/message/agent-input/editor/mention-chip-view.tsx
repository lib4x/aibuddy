import { NodeViewWrapper, type NodeViewProps } from "@tiptap/react";

/**
 * Inline chip for an atomic AgentMention node.
 *
 * Forum/IM convention: an inline @mention is a LIGHTWEIGHT text token — just
 * `@name` with a subtle tint — not an avatar pill (avatars belong in the picker,
 * where you're choosing a face). Shows the display `label`, falling back to the
 * slug (`id`). Routing still serializes to `@slug` on send.
 */
export function MentionChipView({ node }: NodeViewProps) {
  const id = (node.attrs.id as string | null) ?? "";
  const label = (node.attrs.label as string | null) ?? id;
  return (
    <NodeViewWrapper as="span" className="inline whitespace-nowrap" data-type="agent-mention">
      {/* Colored inline text (no background box) — it IS part of the prose text
          flow, so it always shares the baseline and can never be clipped by the
          editor's tight overflow. Matches GitHub / X / Discord @mention styling. */}
      {/* `text-info` (a theme-stable blue) — the conventional mention/reference
          color, distinct from prose and from the near-black primary CTA. Note:
          `text-primary` reads as black in the default (zinc) theme, so it's wrong
          for a mention. */}
      <span contentEditable={false} className="text-info cursor-default font-medium select-none">
        @{label}
      </span>
    </NodeViewWrapper>
  );
}
