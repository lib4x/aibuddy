/**
 * Pre-flight — what this configuration will and will not do, derived from the
 * three parts the user just authored (description, instruction, tools).
 *
 * This is a static analysis, NOT an execution: it never calls a model, so it
 * cannot lie about a run that did not happen. It REPORTS only — each finding
 * names the step that owns it and links back there; nothing is edited from this
 * step, so the instruction document has exactly one place it can change.
 */

import type { InstructionStructure } from "./instruction-structure";

export const PREFLIGHT_IDS = ["identity", "procedure", "reach", "fallback", "handoff"] as const;
export type PreflightId = (typeof PREFLIGHT_IDS)[number];

export type PreflightStatus = "ready" | "risk";

export interface PreflightFinding {
  id: PreflightId;
  status: PreflightStatus;
  /** Which editor step to open when the user acts on this finding. */
  stepIndex: number;
}

export interface PreflightParams {
  structure: InstructionStructure;
  toolCount: number;
  /** Tool keys flagged `riskLevel: "high"` by the platform. */
  highRiskToolCount: number;
}

export interface PreflightReport {
  findings: PreflightFinding[];
  riskCount: number;
}

/** Step indices in the editor's rail — findings link back to the step that owns them. */
const INSTRUCTION_STEP = 1;
const TOOLS_STEP = 2;

export function computePreflight({ structure, toolCount, highRiskToolCount }: PreflightParams): PreflightReport {
  const findings: PreflightFinding[] = [
    { id: "identity", status: structure.present.role ? "ready" : "risk", stepIndex: INSTRUCTION_STEP },
    { id: "procedure", status: structure.present.steps ? "ready" : "risk", stepIndex: INSTRUCTION_STEP },
    { id: "reach", status: toolCount > 0 ? "ready" : "risk", stepIndex: TOOLS_STEP },
    { id: "fallback", status: structure.present.fallback ? "ready" : "risk", stepIndex: INSTRUCTION_STEP },
    { id: "handoff", status: structure.present.output ? "ready" : "risk", stepIndex: INSTRUCTION_STEP },
  ];

  return {
    findings,
    riskCount: findings.filter((finding) => finding.status === "risk").length + (highRiskToolCount > 0 ? 1 : 0),
  };
}
