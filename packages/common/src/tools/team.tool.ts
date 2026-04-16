/**
 * Agent Team tools — shared definitions (input schemas + output types).
 *
 * The "team" config key exposes 7 tool names:
 *   Lead-only:  spawn_team, dissolve_team, team_status, create_team_task
 *   Shared:     send_team_message
 *   Member-only: claim_task, complete_team_task
 */

import { z } from "zod";

import {
  TOOL_NAME_CLAIM_TASK,
  TOOL_NAME_COMPLETE_TEAM_TASK,
  TOOL_NAME_CREATE_TEAM_TASK,
  TOOL_NAME_DISSOLVE_TEAM,
  TOOL_NAME_SEND_TEAM_MESSAGE,
  TOOL_NAME_SPAWN_TEAM,
  TOOL_NAME_TEAM,
  TOOL_NAME_TEAM_STATUS,
} from "../ai/constants";
import type { BaseToolConfig } from "../types/tool";

// ── spawn_team ──

export const spawnTeamInputSchema = z.object({
  name: z.string().max(100).describe("Team name for identification"),
  members: z
    .array(
      z.object({
        name: z.string().describe("Member display name (e.g. 'SecurityReviewer')"),
        agentType: z.string().describe("SubagentDefinition.type to use"),
        initialPrompt: z
          .string()
          .describe("Self-contained prompt for this member — include role, goal, context, scope"),
      }),
    )
    .min(1)
    .max(8)
    .describe("Team members to spawn (1-8)"),
});

export type SpawnTeamInput = z.infer<typeof spawnTeamInputSchema>;

export interface SpawnTeamOutput {
  teamId: string;
  name: string;
  members: Array<{ id: string; name: string; agentType: string; status: string }>;
}

// ── dissolve_team ──

export const dissolveTeamInputSchema = z.object({
  teamId: z.string().describe("ID of the team to dissolve"),
});

export type DissolveTeamInput = z.infer<typeof dissolveTeamInputSchema>;

export interface DissolveTeamOutput {
  teamId: string;
  status: "completed";
}

// ── team_status ──

export const teamStatusInputSchema = z.object({
  teamId: z.string().describe("ID of the team to query"),
});

export type TeamStatusInput = z.infer<typeof teamStatusInputSchema>;

export interface TeamStatusOutput {
  teamId: string;
  name: string;
  status: string;
  members: Array<{ id: string; name: string; status: string; agentType: string }>;
  tasks: Array<{
    id: string;
    title: string;
    status: string;
    assignedTo?: string;
    resultSummary?: string;
  }>;
  pendingMessages: number;
}

// ── create_team_task ──

export const createTeamTaskInputSchema = z.object({
  teamId: z.string().describe("Team to create the task in"),
  title: z.string().max(120).describe("Short task title"),
  description: z.string().describe("Detailed task description with all required context"),
  dependencies: z.array(z.string()).optional().default([]).describe("IDs of tasks that must complete first"),
  assignedTo: z.string().optional().describe("Member ID to pre-assign (leave empty for self-claim)"),
});

export type CreateTeamTaskInput = z.infer<typeof createTeamTaskInputSchema>;

export interface CreateTeamTaskOutput {
  taskId: string;
  title: string;
  status: string;
}

// ── send_team_message ──

export const sendTeamMessageInputSchema = z.object({
  teamId: z.string().describe("Team context"),
  to: z.string().describe("Recipient member ID or 'broadcast'"),
  content: z.string().describe("Message content — be concise and actionable"),
});

export type SendTeamMessageInput = z.infer<typeof sendTeamMessageInputSchema>;

export interface SendTeamMessageOutput {
  delivered: boolean;
  recipientCount: number;
}

// ── claim_task (member-only) ──

export const claimTaskInputSchema = z.object({
  teamId: z.string().describe("Team context"),
  taskId: z.string().describe("ID of the claimable task to claim"),
});

export type ClaimTaskInput = z.infer<typeof claimTaskInputSchema>;

export interface ClaimTaskOutput {
  taskId: string;
  title: string;
  description: string;
  status: "in_progress";
}

// ── complete_team_task (member-only) ──

export const completeTeamTaskInputSchema = z.object({
  taskId: z.string().describe("ID of the task being completed"),
  summary: z.string().describe("1-3 sentence summary of deliverables"),
  artifactPaths: z.array(z.string()).describe("Absolute paths of files produced"),
});

export type CompleteTeamTaskInput = z.infer<typeof completeTeamTaskInputSchema>;

export interface CompleteTeamTaskOutput {
  taskId: string;
  title: string;
  status: "completed";
}

// ── Base configs (for ServerToolConfig spread) ──

export const teamBaseConfig: BaseToolConfig<typeof spawnTeamInputSchema> = {
  name: TOOL_NAME_TEAM as typeof TOOL_NAME_SPAWN_TEAM,
  inputSchema: spawnTeamInputSchema,
};

export const TEAM_TOOL_NAMES = {
  SPAWN_TEAM: TOOL_NAME_SPAWN_TEAM,
  DISSOLVE_TEAM: TOOL_NAME_DISSOLVE_TEAM,
  TEAM_STATUS: TOOL_NAME_TEAM_STATUS,
  CREATE_TEAM_TASK: TOOL_NAME_CREATE_TEAM_TASK,
  SEND_TEAM_MESSAGE: TOOL_NAME_SEND_TEAM_MESSAGE,
  CLAIM_TASK: TOOL_NAME_CLAIM_TASK,
  COMPLETE_TEAM_TASK: TOOL_NAME_COMPLETE_TEAM_TASK,
} as const;
