import { z } from "zod";

export const studioSpecSchema = z.object({
  name: z.string().trim().min(1).max(100),
  slug: z.string().regex(/^[a-z0-9-]{2,50}$/),
  persona: z.string().max(50),
  description: z.string().max(500),
  avatar: z.string().max(2048).nullable(),
  category: z.string().max(30),
  highlights: z.array(z.string().min(1).max(24)).max(3),
  instructions: z.string().max(10000),
  modelId: z.string().max(100).nullable(),
  tools: z.array(z.string()).nullable(),
});
export type StudioSpec = z.infer<typeof studioSpecSchema>;

export const studioCaseSchema = z.object({
  id: z.uuid(),
  title: z.string().trim().min(1).max(100),
  input: z.string().max(10000),
  expected: z.string().max(5000),
});
export type StudioCase = z.infer<typeof studioCaseSchema>;
export interface StudioRun {
  caseId: string;
  conversationId: string;
  fingerprint: string;
  caseSignature: string;
  createdAt: string;
  verdict: "pass" | "adjust" | null;
  reviewedBy?: string;
  reviewedAt?: string;
}
export interface StudioVersion {
  id: string;
  number: number;
  spec: StudioSpec;
  note: string;
  createdAt: string;
  createdBy: string;
}
export interface StudioDocument {
  agentId: string;
  revision: number;
  draft: StudioSpec;
  live: StudioSpec;
  isActive: boolean;
  fingerprint: string;
  cases: StudioCase[];
  runs: StudioRun[];
  versions: StudioVersion[];
}
export const studioRevisionSchema = z.object({ revision: z.number().int().nonnegative() });
export const studioSaveSchema = studioRevisionSchema.extend({
  draft: studioSpecSchema,
  cases: z
    .array(studioCaseSchema)
    .max(50)
    .refine((cases) => new Set(cases.map((c) => c.id)).size === cases.length),
});
export const studioPreviewSchema = studioRevisionSchema.extend({ caseId: z.string().uuid().optional() });
export const studioReviewSchema = studioRevisionSchema.extend({
  conversationId: z.string().uuid(),
  verdict: z.enum(["pass", "adjust"]),
});
export const studioPublishSchema = studioRevisionSchema.extend({ note: z.string().trim().max(1000) });
export interface StudioPreviewResult {
  conversationId: string;
  document: StudioDocument;
}
