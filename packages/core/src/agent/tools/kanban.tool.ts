/**
 * Kanban tool group — server config.
 *
 * Exposes 5 tool names under the single `kanban` config key:
 *   - kanban_list_boards   — discover boards
 *   - kanban_get_board     — read board schema + cards
 *   - kanban_create_card   — add a card
 *   - kanban_update_card   — patch card fields
 *   - kanban_move_card     — change column / position
 *
 * Capability gate: requires the injected `deps.kanbanService`. When absent, prompt
 * returns "" and createTools returns {} — the model sees neither prompt
 * guidance nor callable tools.
 */

import { tool, zodSchema, type ToolSet } from "ai";

import {
  createKanbanCardInputSchema,
  getKanbanBoardInputSchema,
  listKanbanBoardsInputSchema,
  moveKanbanCardInputSchema,
  TOOL_NAME_KANBAN,
  TOOL_NAME_KANBAN_CREATE_CARD,
  TOOL_NAME_KANBAN_GET_BOARD,
  TOOL_NAME_KANBAN_LIST_BOARDS,
  TOOL_NAME_KANBAN_MOVE_CARD,
  TOOL_NAME_KANBAN_UPDATE_CARD,
  updateKanbanCardInputSchema,
} from "@aibuddy/common";

import { compacted, skipCompaction } from "./tool-compact-helpers";
import type { ServerToolConfig, ToolBuildDeps } from "./types";

const KANBAN_TOOL_INSTRUCTIONS = `### Kanban — \`kanban_*\` (5 tools)

You can read and write to typed-fields kanban boards. Boards are domain-specific
(e.g. an HR Candidate Pipeline for an executive search engagement); each board
defines its own field schema.

#### Discovery flow

Always call \`kanban_list_boards\` first to find boards, then
\`kanban_get_board\` to learn the field schema. The \`fields[]\` array tells
you what fields exist; \`columnFieldKey\` tells you which field decides the
column. For \`single_select\` and \`badge\` fields, valid values come from
\`options[].value\` — exact string match, no synonyms.

#### Mutating flow

- \`kanban_create_card\`: provide \`board_id\`, \`title\`, optionally
  \`description\` and \`values\`. Omit \`values[columnFieldKey]\` to land in
  the first column.
- \`kanban_update_card\`: partial patch — only listed keys change. Pass
  \`null\` as a field value to clear it.
- \`kanban_move_card\`: change column / position. \`column_value\` is the
  option's machine \`value\` (e.g. \`"evaluated"\`), NOT the human label
  (\`"Evaluated"\`). Omit \`position\` to append to end.

#### When to use

Use after a synthesis step that yields structured records (call notes →
candidates, intake → search brief, etc.). Don't call kanban_* mid-reasoning;
finish your analysis first, then commit results to the board in one batch.

For per-skill guidance (e.g. HR \`hr-talent-mapping\` Step 5), the skill's
own instructions tell you which fields to set — follow those, then the tools
just execute.

#### Errors

- \`VALIDATION\`: a value didn't match the field schema (e.g. \`seniority:
  "very_high"\` when only \`high|medium|low\` are options). Re-read the
  field's \`options[]\` and retry with a valid value.
- \`NOT_FOUND\`: stale \`board_id\` / \`card_id\`. Re-list and retry.
- \`FORBIDDEN\`: board belongs to another user. Don't retry.`;

export const kanbanServerConfig: ServerToolConfig = {
  name: TOOL_NAME_KANBAN,

  instructions: async (deps: ToolBuildDeps) => {
    if (!deps.kanbanService) return "";
    return KANBAN_TOOL_INSTRUCTIONS;
  },

  createTools: async (deps: ToolBuildDeps): Promise<ToolSet> => {
    const svc = deps.kanbanService;
    if (!svc) return {};
    const userId = deps.userId ?? "";

    const listBoards = tool({
      description:
        "List all kanban boards owned by the current user. Returns each board's schema (fields, columnFieldKey, name, templateKey). Call this first to find the right board for an engagement before creating or updating cards.",
      inputSchema: zodSchema(listKanbanBoardsInputSchema),
      execute: async () => {
        const boards = await svc.listBoards(userId);
        return { boards, count: boards.length };
      },
    });

    const getBoard = tool({
      description:
        "Get a board's full state — schema (fields, columnFieldKey) plus all cards with their values and positions. Read the schema before mutating cards so you know which field keys and option values are valid.",
      inputSchema: zodSchema(getKanbanBoardInputSchema),
      execute: async ({ board_id }) => {
        return await svc.getBoardDetail(userId, board_id);
      },
    });

    const createCard = tool({
      description:
        "Create a new card on a board. `values` is keyed by FieldDef.key (e.g. `current_company`, `seniority`); for single_select / badge fields the value must match an option's `value` exactly. Omit `values[columnFieldKey]` to land in the first column.",
      inputSchema: zodSchema(createKanbanCardInputSchema),
      execute: async ({ board_id, title, description, values }) => {
        const card = await svc.createCard(userId, {
          boardId: board_id,
          title,
          description: description ?? null,
          values,
        });
        return { card };
      },
    });

    const updateCard = tool({
      description:
        "Patch a card. Only listed fields are updated; others are preserved. `values` is a partial record — pass null as a field's value to clear it. Use this to record per-call evaluations (seniority/intent), update notes, etc.",
      inputSchema: zodSchema(updateKanbanCardInputSchema),
      execute: async ({ card_id, title, description, values }) => {
        const card = await svc.updateCard(userId, card_id, {
          title,
          description,
          values,
        });
        return { card };
      },
    });

    const moveCard = tool({
      description:
        "Move a card to a different column (and optionally a specific position). `column_value` is the option's `value`, not its label. Use this to advance a card's status (e.g. identified → evaluated → submitted).",
      inputSchema: zodSchema(moveKanbanCardInputSchema),
      execute: async ({ card_id, column_value, position }) => {
        const card = await svc.moveCard(userId, card_id, {
          columnValue: column_value,
          position,
        });
        return { card };
      },
    });

    return {
      [TOOL_NAME_KANBAN_LIST_BOARDS]: listBoards,
      [TOOL_NAME_KANBAN_GET_BOARD]: getBoard,
      [TOOL_NAME_KANBAN_CREATE_CARD]: createCard,
      [TOOL_NAME_KANBAN_UPDATE_CARD]: updateCard,
      [TOOL_NAME_KANBAN_MOVE_CARD]: moveCard,
    };
  },

  /**
   * Compaction strategy — for `get_board` and `list_boards`, drop full card
   * descriptions and keep just card metadata so a single tool result doesn't
   * dominate the compaction budget. Mutating tools' outputs (single card)
   * are small enough to keep verbatim.
   */
  compact: ({ toolName, output }) => {
    const o = output as Record<string, unknown>;
    if (toolName === TOOL_NAME_KANBAN_GET_BOARD && "board" in o && "cards" in o) {
      const cards = (o.cards as Array<{ id: string; title: string; values: Record<string, unknown> }>) ?? [];
      return compacted({
        output: {
          board: o.board,
          cardCount: cards.length,
          cardSummary: cards.slice(0, 50).map((c) => ({ id: c.id, title: c.title, values: c.values })),
        },
      });
    }
    if (toolName === TOOL_NAME_KANBAN_LIST_BOARDS) {
      const boards = (o.boards as Array<{ id: string; name: string; templateKey: string | null }>) ?? [];
      return compacted({
        output: {
          boardCount: boards.length,
          boards: boards.map((b) => ({ id: b.id, name: b.name, templateKey: b.templateKey })),
        },
      });
    }
    return skipCompaction;
  },
};
