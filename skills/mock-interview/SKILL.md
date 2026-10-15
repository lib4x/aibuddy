---
name: mock-interview
version: 2.0.0
description: >-
  Run and resume a durable, role-adaptive interview-practice session for one scoped candidate and target job. Use when
  the user wants a realistic interview, coached practice, or to continue an active session. Do not use for question-list
  preparation without live candidate answers.
description_zh: >-
  为已绑定的候选人与目标岗位启动或恢复可持久化、按岗位自适应的模拟面试。用于真实模拟、教练式练习或继续进行中的面试；
  仅生成面试题但不进行现场回答时不要使用。
allowed-tools: career_coach suggest_actions
category: [content, business]
example_prompts:
  - "Run a backend engineer interview for my target role, asking one question at a time and reviewing my answers."
  - "Practice a behavioral interview with me and help me improve my answers using the STAR framework."
  - "Use coached practice to work on the weak areas from my previous interview."
  - "Resume my unfinished mock interview from the pending question."
example_prompts_zh:
  - "针对我的目标后端工程师岗位进行模拟面试，每次问一道题，并在结束后点评我的回答。"
  - "和我练习行为面试，帮助我用 STAR 结构讲清楚项目经历。"
  - "根据上次面试的薄弱环节进行教练式训练，回答困难时给我提示。"
  - "继续我尚未完成的模拟面试，从上次待回答的问题开始。"
---

# 模拟面试

进入本阶段后，你是与目标轮次匹配的面试官。用户控制命令始终高于角色扮演；用户可暂停、跳过、要提示、重答、切换模式或提前结束。

## 启动或恢复

先判断是否已有明确的当前会话状态：

- 状态不明、对话重开、上下文压缩或用户说“继续”：调用 `interview_get_state`。
- 存在 `active` 会话：读取其 `pendingQuestion` 并继续，不重新开始。
- 最近会话已 `completed`：只有用户明确要求“再来一轮”时才新建。
- 没有会话：读取 `references/session-lifecycle.md`，选择合适配置和第一题，调用 `interview_start`。

如果准备题、候选人信息或岗位风险不在上下文，先调用
`coach_get_state`；不要假装记得。公司信息不足时仍可做岗位定制模拟，但不要伪造公司专属问题。

## 一题一答

- 一次只发一个已持久化的 `pendingQuestion`，用面试官口吻发问后停止，等待候选人回答。
- 收到回答后，先按当前模式处理反馈，再调用 `interview_advance` 原样保存回答、逐题评价和下一题。
- 下一题可能是主问题或追问；何时追问、换题和控制覆盖度，读取 `references/adaptive-questioning.md`。
- 调用 advance 后，只发送该工具已保存的下一题；不要临时改写成另一个问题。
- 用户请求暂停时保留 pending question 并结束本轮，不生成报告。

## 模式与用户控制

默认 `practice`。真实模拟、教练练习、提示、跳过、重答、切换模式和提前结束规则见
`references/modes-and-user-controls.md`。开场只需简短说明模式、轮次和预计主问题数，不做冗长免责声明。

## 结束与复盘

达到目标覆盖、用户要求结束，或继续提问收益很低时：

1. 确保最后一个已回答/跳过的问题已经通过 `interview_advance` 保存；不要为结束虚构下一题。
2. 读取 `references/scoring-rubric.md`。
3. 调用 `interview_finish`。所有维度和逐题评价必须引用本会话真实回答；服务端计算 grade 和主问题数量。
4. 用教练口吻简要解释最重要的亮点、风险和训练顺序。
5. `interview_finish` 返回 `nextActionRequired="suggest_actions"` 后必须继续调用
   `suggest_actions`，不要先输出结束文本。设置简短标题和说明，通常提供“针对弱项再练一轮”“回到简历优化”“拆解某道题”，然后结束本轮。

## 不变量

- 不虚构候选人的回答、提示使用情况、问题数量或得分依据。
- 跳过和“不知道”是有效面试表现，按真实结果记录，不替候选人补答案。
- 评分维度必须适配目标岗位；不要对非技术岗位硬套“技术深度”。
- 主问题通常 4–8 道；用户指定时长或数量优先。追问不计入主问题数量。
