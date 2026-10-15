export const INSTRUCTION_SECTIONS = ["objective", "input", "process", "output", "boundaries"] as const;
export type InstructionSection = (typeof INSTRUCTION_SECTIONS)[number];
export type InstructionSections = Record<InstructionSection, string>;

const headings = ["Objective", "Required input", "Working method", "Deliverable", "Boundaries"];

export function composeInstructions(sections: InstructionSections): string {
  return INSTRUCTION_SECTIONS.map((key, index) => `## ${headings[index]}\n${sections[key]}`).join("\n\n");
}

/** Only convert documents authored in this format; custom instructions remain untouched. */
export function parseInstructions(content: string): InstructionSections | null {
  if (!content) return { objective: "", input: "", process: "", output: "", boundaries: "" };
  const values = content.match(
    /^## Objective\n([\s\S]*?)\n\n## Required input\n([\s\S]*?)\n\n## Working method\n([\s\S]*?)\n\n## Deliverable\n([\s\S]*?)\n\n## Boundaries\n([\s\S]*)$/,
  );
  if (!values) return null;
  return { objective: values[1], input: values[2], process: values[3], output: values[4], boundaries: values[5] };
}

export function hasWorkingInstructions(content: string): boolean {
  const sections = parseInstructions(content);
  return sections ? Boolean(sections.objective.trim() && sections.process.trim()) : Boolean(content.trim());
}
