/**
 * draft_schedule tool — HITL: agent proposes a recurring schedule;
 * the user must click [创建] in the inline card to actually persist it.
 *
 * The tool has no execute function — the AI SDK leaves the call pending
 * until the client calls addToolOutput with { created, scheduleId? }.
 *
 * Use cases:
 *   - "每天早上 9 点帮我看下昨天的 PR 通知"
 *   - "每周一早上发周报草稿到 #weekly"
 *   - "每 30 分钟刷一遍订单"
 *
 * Distinct from wait_and_resume:
 *   - wait_and_resume — pause the CURRENT task within itself (one-shot, in-conversation)
 *   - draft_schedule  — propose a NEW recurring trigger that fires NEW tasks across days/weeks
 */

import { zodSchema } from "ai";

import {
  draftScheduleBaseConfig,
  draftScheduleInputSchema,
  type DraftScheduleOutput,
} from "@aibuddy/common/tools/draft-schedule.tool";
import { defineTool } from "@aibuddy/tool";
import type { ServerToolConfig } from "@aibuddy/tool";

const DRAFT_SCHEDULE_TOOL_INSTRUCTIONS = `### Recurring schedule: \`draft_schedule\`

Use when the user expresses a recurring or future-time intent ("每天 X", "每周一 X", "每月初 X", "明早 9 点 X")
that should fire NEW tasks across days/weeks.

This is HITL — submit a draft, the user clicks [创建] in chat to actually create it. Do NOT say "已为您创建"
until the tool output confirms { created: true }; until then it is a draft awaiting approval.

Do NOT use draft_schedule for:
  - Pausing the current task to wait for CI/deploy/external — use wait_and_resume.
  - One-off "X 分钟后再来检查" — use wait_and_resume with the right delaySeconds.`.trim();

const DRAFT_SCHEDULE_DESCRIPTION = `Propose a recurring scheduled task for the user to confirm in chat.

## When to use

User expresses a recurring intent that creates a NEW task each fire. Examples:
  - "每天早上 9 点检查 GitHub 通知"   → daily, 09:00
  - "每周一发周报草稿"                → weekly, Monday
  - "每 30 分钟刷一遍订单"            → interval, 30 min
  - "每月 1 号生成对账单"              → monthly, day 1

## Picking cronPreset + cronPresetData

  - "hourly"   { minute: 0-59 }
  - "daily"    { time: "HH:MM" }
  - "weekly"   { time: "HH:MM", dayOfWeek: 0-6 }    // Sun=0..Sat=6
  - "monthly"  { time: "HH:MM", dayOfMonth: 1-28 }  // 28-day floor avoids cross-month edge cases
  - "interval" { intervalMinutes: 1|2|3|4|5|6|10|12|15|20|30 }   // must divide 60
  - "custom"   provide cronExpr instead of cronPresetData

## Other parameters

  - name: short, distinguishable name (≤100 chars)
  - prompt: full self-contained instruction the scheduled agent will receive each fire — each fire is a fresh task, so include all context
  - timezone: IANA TZ ("Asia/Shanghai", "America/New_York", "UTC"); ask the user if you don't know it
  - failureThreshold (optional): auto-disable after N consecutive failures

The user picks the model + planning mode in the confirmation card — do not specify them here.

## Behavior

Possible outputs:
  - { created: true, scheduleId }                              → user clicked [创建]
  - { created: false, reason?: "cancelled" }                   → user clicked [取消]; ask if they want a different draft
  - { created: false, reason: "deferred_to_manual_edit" }      → user clicked [完整编辑] and is now editing the draft in the schedules form;
                                                                 acknowledge briefly and do NOT re-propose — the user is creating it themselves

Do NOT call draft_schedule repeatedly without intervening user input — let the user respond first.`;

export const draftScheduleServerConfig: ServerToolConfig<typeof draftScheduleInputSchema, DraftScheduleOutput> = {
  ...draftScheduleBaseConfig,
  instructions: async () => DRAFT_SCHEDULE_TOOL_INSTRUCTIONS,
  createTools: async () => ({
    [draftScheduleBaseConfig.name]: defineTool({
      description: DRAFT_SCHEDULE_DESCRIPTION,
      inputSchema: zodSchema(draftScheduleInputSchema),
    }),
  }),
};
