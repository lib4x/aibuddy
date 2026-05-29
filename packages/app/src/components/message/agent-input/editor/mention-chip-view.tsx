import { NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import { AtSign } from "lucide-react";

/**
 * Inline chip rendered in place of an atomic AgentMention node.
 *
 * Mirrors SkillChipView's structure (icon + slug, contentEditable=false,
 * atomic at PM level) but uses neutral surface (`bg-muted`) instead of
 * `bg-primary/10`, since @-mention is "routing intent" not "AI capability"
 * — visually quieter than skill chips while still set apart from prose.
 */
export function MentionChipView({ node }: NodeViewProps) {
  const slug = (node.attrs.id as string | null) ?? "";
  return (
    <NodeViewWrapper as="span" className="inline-block align-middle" data-type="agent-mention">
      <span
        contentEditable={false}
        className="bg-muted text-foreground inline-flex cursor-default items-center gap-0.5 rounded-md px-1.5 py-0.5 leading-none font-medium select-none"
      >
        <AtSign className="text-muted-foreground size-3" aria-hidden />
        <span>{slug}</span>
      </span>
    </NodeViewWrapper>
  );
}
