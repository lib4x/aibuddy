import type { SkillRating } from "@aibuddy/common";

/**
 * Skill chips — the SINGLE shared renderer for the talent-pool detail and the career
 * resume (display). Refined outline pills with a primary accent dot that echoes the
 * experience-timeline dots; no proficiency bars/numbers (skills are inferred, so a
 * precise-looking scale would be false precision). Change the skill look here once.
 */
export function ResumeSkills({ skills }: { skills: SkillRating[] }) {
  return (
    <div className="flex flex-wrap gap-2">
      {skills.map((s, i) => (
        <span
          key={i}
          className="border-border/60 bg-muted/40 text-foreground/85 inline-flex items-center rounded-sm border px-2.5 py-1 text-sm"
        >
          {s.name}
        </span>
      ))}
    </div>
  );
}
