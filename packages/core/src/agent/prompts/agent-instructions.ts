/**
 * 组装 agent 的完整 instructions = [base 帧] + [agent 自身 instructions]。
 *
 * `base` 由调用方按角色直接选定并传入 —— main agent / 频道 lead 传 `MAIN_INSTRUCTIONS`,task subagent
 * 传 `TASK_INSTRUCTIONS`,team member 传 `TEAM_MEMBER_INSTRUCTIONS`。`agentInstructions` 是该 agent 自身
 * 的特化,追加在 `## Agent Instructions` 抬头下;不给则原样返回 base。
 *
 * 这是从 instructions-builder 抽出的纯函数,也是 base↔own 拼接契约(段分隔符 `\n\n---\n\n` + 抬头)的
 * 唯一定义处;4 个调用点据此拼好完整 instructions,作为单个 `instructions` 段传入 builder。
 *
 * 早先按 `kind` 查表选 base 的间接层(`CORE_INSTRUCTIONS_BY_KIND`)已删:kind 从来都是调用点写死的
 * 字面量,调用方本就知道要哪个 base,直接传即可 —— kind 现仅作 `AgentLoopParams.input.kind` 的遥测标签,
 * 不再参与选段。输出仍是系统 prompt 最稳定的第一段。
 */
export function buildAgentInstructions(base: string, agentInstructions?: string): string {
  const own = agentInstructions?.trim();
  return own ? `${base}\n\n---\n\n## Agent Instructions\n\n${own}` : base;
}
