/**
 * L1 — reconstruct / project between the SDK message forms and `PartMessage[]` (v3's working form).
 *
 *   ModelMessage[]  ──reconstructFromModelMessages──▶  PartMessage[]  ──projectToModelMessages──▶  ModelMessage[]
 *   ZapvolUIMessage[] ──reconstructFromUIMessages──▶  PartMessage[]
 *
 * `reconstruct` flattens messages into one `PartMessage` per part, each stamped with a
 * content-addressed `PartAddress` (via `deriveAddress`) so the SAME logical content addresses identically
 * whether it came from a ModelMessage (step) or a UIMessage (preflight). `project` regroups
 * consecutive same-(role,turnId) parts back into messages and hands them to the SDK projection.
 *
 * turnId:
 *   - UI source (preflight): real message ids exist → each part gets its turn's assistant id
 *     (assistant part = its own id; user part = the id of the assistant that answers it; the
 *     in-flight tail user = null). This is the bridge to whole-turn summarize + `view_turn`.
 *   - Model source (step): `toUIMessages` re-mints ids, so no real turn id is available → null.
 *     Step operates on content handles (tool swap/drop); whole-turn summarizing is a preflight concern.
 *
 * Round-trip invariant (guarded by tests): `project(reconstructFromModelMessages(m))` preserves
 * m's provider structure — role blocks, tool-call/result pairing, reasoning signatures, order.
 */

import { generateId, type ModelMessage, type UIMessage } from "ai";

import { type ZapvolUIMessage } from "@zapvol/common";

import { estimateTokens, toModelMessages } from "../utils/messages";
import { toUIMessages } from "../utils/model-to-ui";
import { deriveAddress, type PartMessage, type UIPart } from "./part-message";

/** Minimal message shape the flattener needs (both UIMessage and ZapvolUIMessage satisfy it). */
interface FlattenSource {
  role: string;
  parts: readonly UIPart[];
}

/** True if a message carries a SIGNED reasoning block (providerMetadata = the thinking signature). */
function hasSignedReasoning(msg: FlattenSource): boolean {
  return msg.parts.some(
    (p) => p.type === "reasoning" && Boolean((p as { providerMetadata?: unknown }).providerMetadata),
  );
}

/** Flatten messages → PartMessage[], stamping each part with its address + turnId + tokens. */
function flatten(messages: readonly FlattenSource[], turnIdAt: (msgIdx: number) => string | null): PartMessage[] {
  const out: PartMessage[] = [];
  for (let msgIdx = 0; msgIdx < messages.length; msgIdx++) {
    const msg = messages[msgIdx];
    if (msg.role !== "user" && msg.role !== "assistant") continue; // system/meta never reach the model path
    const role = msg.role;
    const turnId = turnIdAt(msgIdx);
    // A signed-reasoning assistant message is coupled: dropping any of its parts would mutate the
    // turn and orphan the thinking signature the provider validates. Mark them non-droppable.
    const coupled = role === "assistant" && hasSignedReasoning(msg);
    for (let partIdx = 0; partIdx < msg.parts.length; partIdx++) {
      const part = msg.parts[partIdx];
      const tokens = estimateTokens(part);
      const address = deriveAddress(part, tokens, `${msgIdx}:${partIdx}`);
      out.push({ address, role, turnId, tokens, part, ...(coupled ? { coupled: true } : {}) });
    }
  }
  return out;
}

/**
 * For each message index, the assistant id of the turn it belongs to. Assistant → own id;
 * user → the next assistant's id (its answer); in-flight tail user → null. One backward pass.
 */
function deriveTurnIds(messages: readonly { id: string; role: string }[]): (string | null)[] {
  const turnIds: (string | null)[] = new Array(messages.length).fill(null);
  let pendingAssistantId: string | null = null;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === "assistant") {
      pendingAssistantId = messages[i].id;
      turnIds[i] = messages[i].id;
    } else if (messages[i].role === "user") {
      turnIds[i] = pendingAssistantId; // nearest assistant AFTER this user (backward scan already saw it)
    }
  }
  return turnIds;
}

/** Step source: SDK-provided ModelMessages (ids gone → turnId null; content handles only). */
export function reconstructFromModelMessages(messages: ModelMessage[]): PartMessage[] {
  const ui = toUIMessages(messages);
  return flatten(ui as unknown as FlattenSource[], () => null);
}

/** Preflight source: persisted UIMessages (real ids → real turnIds for the summarize/bridge). */
export function reconstructFromUIMessages(messages: ZapvolUIMessage[]): PartMessage[] {
  const turnIds = deriveTurnIds(messages as unknown as { id: string; role: string }[]);
  return flatten(messages as unknown as FlattenSource[], (i) => turnIds[i]);
}

/** Regroup consecutive same-(role,turnId) parts back into UIMessages (fresh ids — ids are noise). */
function regroup(parts: PartMessage[]): UIMessage[] {
  const out: UIMessage[] = [];
  let curRole: string | null = null;
  let curTurn: string | null | undefined = undefined;
  let curParts: UIPart[] = [];
  const flush = (): void => {
    if (curParts.length > 0 && curRole !== null) {
      out.push({ id: generateId(), role: curRole, parts: curParts } as unknown as UIMessage);
    }
  };
  for (const pm of parts) {
    if (curRole !== pm.role || curTurn !== pm.turnId) {
      flush();
      curRole = pm.role;
      curTurn = pm.turnId;
      curParts = [];
    }
    curParts.push(pm.part);
  }
  flush();
  return out;
}

/** Project PartMessage[] back to ModelMessage[] for the model call (regroup → SDK conversion). */
export function projectToModelMessages(parts: PartMessage[]): Promise<ModelMessage[]> {
  return toModelMessages(regroup(parts));
}
