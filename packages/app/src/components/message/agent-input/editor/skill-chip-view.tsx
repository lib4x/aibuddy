import { NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import { Sparkles } from "lucide-react";

/**
 * Inline chip rendered in place of the atomic SkillNode.
 *
 * Design notes:
 *   - **No leading `/`** — the slash is purely a TRIGGER mechanism; once
 *     committed, the chip stands on its own as a named tag. Equivalent to
 *     how `@alice` becomes `Alice` (with avatar) in Slack mentions after
 *     commit. The `/` is preserved in the server-facing serialization
 *     (see `serialize.ts` / `Skill.configure({ renderText })`).
 *   - **Sparkles icon** — semantic cue for "AI skill", reuses the same
 *     glyph as the picker header so the picker → chip transition feels
 *     like the same thing in two states.
 *   - **inline-block + align-middle** — keeps the chip vertically centered
 *     against surrounding text. `inline-flex` inside aligns icon + name.
 *   - **select-none + cursor-default** — chip is atomic at the PM level;
 *     CSS reinforces "this is not text you can edit".
 */
export function SkillChipView({ node }: NodeViewProps) {
  const name = (node.attrs.id as string | null) ?? "";
  return (
    <NodeViewWrapper as="span" className="inline-block align-middle" data-type="skill">
      <span
        contentEditable={false}
        className="bg-primary/10 text-primary inline-flex cursor-default items-center gap-1 rounded-md px-1.5 py-0.5 leading-none font-medium select-none"
      >
        <Sparkles className="text-primary/60 size-3" aria-hidden />
        <span>{name}</span>
      </span>
    </NodeViewWrapper>
  );
}
