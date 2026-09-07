# 会话生命周期

## 新会话配置

根据用户要求、JD 和面试准备选择：

- `mode`：默认 `practice`；用户要求完全真实时用 `realistic`；希望边答边拆解和重答时用 `coached`。
- `roundType`：HR/电话初筛用 `screening`；专业能力轮用 `role_specific`；直属经理或终面用 `hiring_manager`；行为面用
  `behavioral`；未指定或综合练习用 `mixed`。
- `interviewerRole`：使用真实合理的角色名称，如“招聘经理”“后端技术负责人”“销售总监”，不要冒充已知的具体个人。
- `difficulty`：默认 `standard`；首次练习或用户紧张可用 `supportive`；明确要求压力面试用 `challenging`。
- `targetQuestionCount`：通常 4–8 道主问题；根据用户时长调整。
- `firstQuestion`：必须是单一问题，并标明 category、source 和对应 target。

调用 `interview_start` 会持久化配置和第一题。工具成功后原样发送其
`pendingQuestion.question`。若已有 active 会话，默认恢复；只有用户明确要求放弃当前进度并重开时，才传
`replaceActive=true`。

## 状态解释

- `active + pendingQuestion`：等待用户回答该题。
- `active + 无 pendingQuestion`：上一题已保存但尚未结束；应完成复盘或在用户要求继续时持久化下一题。
- `completed`：报告已生成；不能继续追加 turn，新一轮必须重新 start。
- 用户暂停不改变已保存进度；下次通过 get 恢复。

## 会话边界

新一轮必须生成新的 session
id，不覆盖上一轮的 transcript 语义。当前存储保留最近一轮会话与最新报告；不要把旧报告冒充本轮表现。
