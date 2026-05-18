import { injectUserSkills } from "./inject-user-skills";
import { runAgentLoop, type AgentRoundResult } from "./run-agent-loop";
import type { AgentRoundParams } from "./types";

export type { AgentRoundResult };

/**
 * Main 对话流程的 agent round 入口。
 *
 * 跟 subagent (`task.tool`) / team-member (`team-execution`) 共享的"不变 kernel" 是 `runAgentLoop`
 * (压缩还原 + agent 装配 + stream 启动);此处只加 main 独有的轮次外预处理:
 *
 *   1. 用户显式 skill 激活(`/skill-name` 协议)—— 解析首条 user message 开头的 `/skill-name` token,
 *      加载 SKILL.md 并以 `<task_reminder>` block 前置插入。必须在压缩 / 还原之前完成,保证它们
 *      看到的就是已注入版本。首轮真正解析 + 加载 + 审计;后续轮命中 `context.userSkillsCache`,
 *      仅做文本变换,跨轮 byte-identical 保证 prompt cache 命中。失败的 skill 附在末位 `<task_reminder>`。
 *
 * 不放进 `runAgentLoop` 的理由:`/skill-name` 是 user-typed 协议,subagent 和 team-member 拿到的
 * `messages` 是 parent 已经组装好的 prompt,不存在用户输入,所以也不该走 skill 解析。
 */
export async function startAgentRound(params: AgentRoundParams): Promise<AgentRoundResult> {
  const log = params.logger.child({ module: "start-agent-round" });

  const skillResult = await injectUserSkills({ messages: params.messages, context: params.context, log });
  if (skillResult.activated.length > 0 || skillResult.failures.length > 0) {
    log.info("skill.user_activation_applied", {
      taskId: params.context.taskId,
      activated: skillResult.activated,
      failures: skillResult.failures.map((f) => ({ skill: f.skillName, code: f.code })),
    });
  }

  return runAgentLoop({ ...params, messages: skillResult.messages });
}
