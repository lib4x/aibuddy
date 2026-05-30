import type { BoardTemplate } from "../../types/kanban";
import { HR_CANDIDATE_PIPELINE_TEMPLATE } from "./hr-candidate-pipeline";
import { SALES_DEAL_PIPELINE_TEMPLATE } from "./sales-deal-pipeline";

/**
 * Built-in board templates registry, keyed by `BoardTemplate.key`.
 * Add a new vertical here by importing and inserting its template.
 */
export const BOARD_TEMPLATES: Record<string, BoardTemplate> = {
  [HR_CANDIDATE_PIPELINE_TEMPLATE.key]: HR_CANDIDATE_PIPELINE_TEMPLATE,
  [SALES_DEAL_PIPELINE_TEMPLATE.key]: SALES_DEAL_PIPELINE_TEMPLATE,
};

export const BOARD_TEMPLATE_LIST: readonly BoardTemplate[] = Object.values(BOARD_TEMPLATES);

export function getBoardTemplate(key: string): BoardTemplate | null {
  return BOARD_TEMPLATES[key] ?? null;
}

export { HR_CANDIDATE_PIPELINE_TEMPLATE, SALES_DEAL_PIPELINE_TEMPLATE };
