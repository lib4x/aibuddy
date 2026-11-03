import type { MessageData } from "@aibuddy/common";
import type { AdminCompactionPass, AdminTaskStep } from "@aibuddy/web-admin/contracts/admin.contract";

export interface ExecutionEvent {
  id: string;
  kind: "step" | "tool" | "text" | "request" | "reasoning" | "file" | "compression";
  messageId: string | null;
  time?: number;
  text?: string;
  tool?: string;
  state?: string;
  raw?: Record<string, unknown>;
  step?: AdminTaskStep;
  pass?: AdminCompactionPass;
  abnormal: boolean;
  ordinal?: number;
  children?: ExecutionEvent[];
  turnIndex?: number;
  stepNumber?: number;
}

export function buildRecordedStepEvent(step: AdminTaskStep, ordinal: number): ExecutionEvent {
  return {
    id: `record:${ordinal}:${step.messageId}:${step.stepIndex}:${step.startedAt ?? step.createdAt}`,
    kind: "step",
    messageId: step.messageId,
    step,
    ordinal: ordinal + 1,
    time: step.startedAt ?? undefined,
    abnormal: ["error", "length", "content-filter"].includes(step.finishReason ?? ""),
  };
}
export interface ExecutionTurn {
  id: string;
  index: number;
  request?: MessageData;
  events: ExecutionEvent[];
  recordedSteps: AdminTaskStep[];
  recordedPasses: AdminCompactionPass[];
  stepNumbers: Map<AdminTaskStep, number>;
}
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
export function messageText(message: MessageData): string {
  return message.parts
    .filter(isRecord)
    .filter((p) => p.type === "text" && typeof p.text === "string")
    .map((p) => p.text)
    .join("\n");
}

/** Raw transcript boundary only; never represents the provider's final request. */
export function buildStepHistory(messages: MessageData[], event: ExecutionEvent): MessageData[] | null {
  if (event.kind !== "step" || !event.children || !event.messageId) return null;
  const ordered = [...messages].sort((a, b) => a.sequenceNumber - b.sequenceNumber || a.id.localeCompare(b.id));
  const index = ordered.findIndex((message) => message.id === event.messageId);
  const prefix = `${event.messageId}:`;
  if (index < 0 || !event.id.startsWith(prefix)) return null;
  const boundary = Number(event.id.slice(prefix.length));
  if (!Number.isInteger(boundary) || boundary < 0) return null;
  const history = ordered.slice(0, index).filter((message) => message.role !== "meta");
  const parts = ordered[index].parts.slice(0, boundary);
  if (parts.length) history.push({ ...ordered[index], parts });
  return history;
}

/** New raw transcript parts since the previous call's input boundary. */
export function buildHistoryChanges(history: MessageData[], previous: MessageData[]): MessageData[] {
  const previousLengths = new Map(previous.map((message) => [message.id, message.parts.length]));
  return history.flatMap((message) => {
    const parts = message.parts
      .slice(previousLengths.get(message.id) ?? 0)
      .filter((part) => !isRecord(part) || part.type !== "step-start");
    return parts.length ? [{ ...message, parts }] : [];
  });
}
export function buildExecutionTurns(
  messages: MessageData[],
  steps: AdminTaskStep[],
  passes: AdminCompactionPass[],
): ExecutionTurn[] {
  const turns: ExecutionTurn[] = [];
  const attachedSteps = new Set<AdminTaskStep>();
  const attachedPasses = new Set<AdminCompactionPass>();
  let current: ExecutionTurn | undefined;
  let turnCount = 0;
  function open(id: string, request?: MessageData) {
    current = {
      id,
      index: request ? ++turnCount : 0,
      request,
      events: [],
      recordedSteps: [],
      recordedPasses: [],
      stepNumbers: new Map(),
    };
    turns.push(current);
    return current;
  }
  for (const message of [...messages].sort((a, b) => a.sequenceNumber - b.sequenceNumber || a.id.localeCompare(b.id))) {
    if (message.role === "meta") continue;
    if (message.role === "user") {
      open(message.id, message);
      continue;
    }
    const turn = current ?? open(message.id);
    const messageSteps = steps
      .filter((s) => s.messageId === message.id)
      .sort(
        (a, b) =>
          (a.startedAt ?? a.createdAt) - (b.startedAt ?? b.createdAt) ||
          a.createdAt - b.createdAt ||
          a.stepIndex - b.stepIndex,
      );
    for (const step of messageSteps) turn.stepNumbers.set(step, turn.stepNumbers.size + 1);
    const parts: Record<string, unknown>[] = message.parts.filter(isRecord);
    // Associate SDK markers only when recorded steps match one-to-one. Otherwise keep steps separate.
    const markers = parts.filter((p) => p.type === "step-start").length;
    const sequential = messageSteps.every((s, i) => s.stepIndex === i);
    // Resuming a persisted assistant message restarts SDK-local step indices. Only
    // recover that association when timestamps give an unambiguous order AND the
    // tools in every marker-delimited block agree with the corresponding record.
    const blocks: string[][] = [];
    for (const part of parts) {
      if (part.type === "step-start") blocks.push([]);
      else if (
        blocks.length &&
        typeof part.type === "string" &&
        (part.type.startsWith("tool-") || part.type === "dynamic-tool")
      )
        blocks[blocks.length - 1].push(typeof part.toolName === "string" ? part.toolName : part.type.slice(5));
    }
    const resumed =
      messageSteps.every((s, i) => s.startedAt != null && (i === 0 || s.startedAt > messageSteps[i - 1].startedAt!)) &&
      blocks.every(
        (names, i) =>
          JSON.stringify([...names].sort()) === JSON.stringify([...(messageSteps[i]?.toolNames ?? [])].sort()),
      );
    const aligned = markers > 0 && markers === messageSteps.length && (sequential || resumed);
    let marker = 0;
    let stepEvent: ExecutionEvent | undefined;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const id = `${message.id}:${i}`;
      if (part.type === "step-start") {
        if (aligned) {
          const step = messageSteps[marker];
          for (const pass of passes.filter(
            (p) =>
              p.messageId === message.id &&
              p.stepIndex === step.stepIndex &&
              messageSteps.filter((item) => item.stepIndex === step.stepIndex).length === 1,
          )) {
            turn.events.push({
              id: `compression:${pass.step}`,
              kind: "compression",
              messageId: message.id,
              pass,
              turnIndex: turn.request ? turn.index : undefined,
              stepNumber: turn.request ? turn.stepNumbers.get(step) : undefined,
              abnormal: false,
            });
            attachedPasses.add(pass);
          }
          stepEvent = {
            id,
            kind: "step",
            messageId: message.id,
            step,
            turnIndex: turn.request ? turn.index : undefined,
            stepNumber: turn.request ? turn.stepNumbers.get(step) : undefined,
            time: step.startedAt ?? undefined,
            abnormal: ["error", "length", "content-filter"].includes(step.finishReason ?? ""),
            children: [],
          };
          turn.events.push(stepEvent);
          attachedSteps.add(step);
        }
        marker++;
      } else if (typeof part.type === "string" && (part.type.startsWith("tool-") || part.type === "dynamic-tool")) {
        const failed =
          part.state === "output-error" ||
          typeof part.errorText === "string" ||
          (isRecord(part.output) && part.output.success === false);
        const toolEvent: ExecutionEvent = {
          id,
          kind: "tool",
          messageId: message.id,
          tool: typeof part.toolName === "string" ? part.toolName : part.type.slice(5),
          state: typeof part.state === "string" ? part.state : undefined,
          raw: part,
          abnormal: failed,
          turnIndex: stepEvent?.turnIndex,
          stepNumber: stepEvent?.stepNumber,
        };
        if (stepEvent) {
          stepEvent.children!.push(toolEvent);
          stepEvent.abnormal ||= toolEvent.abnormal;
        } else turn.events.push(toolEvent);
      } else if (
        (part.type === "text" || part.type === "reasoning") &&
        typeof part.text === "string" &&
        part.text.trim()
      ) {
        const content: ExecutionEvent = {
          id,
          kind: part.type,
          messageId: message.id,
          text: part.text,
          abnormal: false,
          turnIndex: stepEvent?.turnIndex,
          stepNumber: stepEvent?.stepNumber,
        };
        if (stepEvent) stepEvent.children!.push(content);
        else turn.events.push(content);
      } else if (part.type === "file") {
        const file: ExecutionEvent = {
          id,
          kind: "file",
          messageId: message.id,
          text: typeof part.filename === "string" ? part.filename : undefined,
          raw: part,
          abnormal: false,
          turnIndex: stepEvent?.turnIndex,
          stepNumber: stepEvent?.stepNumber,
        };
        if (stepEvent) stepEvent.children!.push(file);
        else turn.events.push(file);
      }
    }
    turn.recordedSteps.push(...messageSteps.filter((s) => !attachedSteps.has(s)));
    for (const pass of passes.filter((p) => p.messageId === message.id && !attachedPasses.has(p))) {
      // The message association is known; its exact position among parts is not.
      turn.recordedPasses.push(pass);
      attachedPasses.add(pass);
    }
  }
  const unlinked = steps.filter((s) => !messages.some((m) => m.id === s.messageId));
  const unknownPasses = passes.filter((p) => !attachedPasses.has(p));
  if (unlinked.length || unknownPasses.length) {
    const records = open("unlinked-records");
    records.recordedSteps.push(...unlinked);
    records.recordedPasses.push(...unknownPasses);
  }
  return turns;
}
