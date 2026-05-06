```mermaid
---
config:
  rightAngles: true
---
sequenceDiagram
    actor Client
    participant O as Orchestrator
    participant E as Agent Engine
    participant R as Redis
    participant D as Database
    participant J as JobQueue

    Client->>O: POST /task/execute

    Note over O,R: ① 准入
    O->>R: acquireTaskLock (SET NX)
    R-->>O: 锁已持有
    O->>D: getTaskForExecution, persistInboundMessage, checkQuota

    Note over O,D: ② 加载与准备
    O->>D: loadTaskData(taskId, taskMeta)
    D-->>O: uiMessages + compactionMap + priorRound
    O->>O: 创建 sandbox + ExecutionSession

    rect rgba(251, 191, 36, 0.18)
        Note over O,E: ③ 流构建 (execute 回调)
        O->>O: zapvolContextSchema.parse + scheduleTitle
        O->>O: resolveAgentSetup (5 路并行) + setupTeamForLead
        O->>O: createCompactionDeps + memorySandbox + connectMcpTools
        O->>E: runAgentStream(context, priorRound)
        E-->>O: AgentRunResult - agentStream, stepUsages, getEndState
        O-->>Client: SSE 流开始流出
    end

    rect rgba(52, 211, 153, 0.18)
        Note over O,J: ④ 收尾 (onFinish)
        O->>O: captureEndState -> AgentEndState 快照
        O->>D: finalizeRound(aiMessage, endState)
        O->>J: 派发 compaction.summary
        O->>J: 派发 credit.consume
        O->>J: 派发 resource.index
        O->>J: 派发 memory.extract
    end

    Note over O,R: ⑤ 清理与恢复
    O->>O: abortManager.remove, mcpClientManager.disconnect
    O->>R: releaseTaskLock
    O->>R: saveStream - 为后续 resumeStream 分流 SSE 到 Redis
```
