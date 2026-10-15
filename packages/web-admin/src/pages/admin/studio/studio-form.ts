import type { AgentDetail, StudioSpec } from "@aibuddy/common";

export const STUDIO_SECTIONS = ["profile", "instructions", "capabilities"] as const;
export type StudioSection = (typeof STUDIO_SECTIONS)[number];

export type ExpertForm = StudioSpec;

export function buildExpertForm(agent?: AgentDetail): ExpertForm {
  return {
    name: agent?.name ?? "",
    slug: agent?.slug ?? `expert-${crypto.randomUUID().slice(0, 8)}`,
    persona: agent?.persona ?? "",
    description: agent?.description ?? "",
    avatar: agent?.avatar ?? null,
    category: agent?.category ?? "general",
    highlights: agent?.highlights ?? [],
    instructions: agent?.instructions ?? "",
    modelId: agent?.modelId ?? null,
    tools: agent?.tools ?? null,
  };
}
