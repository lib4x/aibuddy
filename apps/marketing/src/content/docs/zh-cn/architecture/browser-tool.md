---
title: Browser Tool (BUA)
description: BUA 如何被打包成一个 AI SDK 工具 + action 判别联合，一次调用如何端到端走通，模型如何经它操作 DOM
lang: zh-cn
order: 17
---

## 一句话

BUA 被封装成一个**内建 subagent**（`subagent_type: "browser"`），私有工具箱只有一个 `browser` 工具——Zod
`discriminatedUnion` 的 11 种 action（`navigate`、`click`、`type`…）。**主 agent 不直接看到 `browser`**，通过标准
`task` 工具委派。在子 agent 的独立上下文里，浏览器循环（extract → 推理 → click → extract → …）对用户的已登录 Chrome
走 CDP 执行。

一次委派进去（从主 agent），一次 summary 出来（从子 agent）。N 步内循环不接触主对话。

## 三种工具配置形态

代码库里有三种形态。按操作家族的特性挑选。

![三种工具配置形态](/docs/images/browser-tool-shapes_zh.svg)

| 形态                 | config : tool name | Input schema    | 例子                                 |
| -------------------- | ------------------ | --------------- | ------------------------------------ |
| **单工具平铺**       | 1 : 1              | 1 份扁平对象    | `reflect`、`complete`、`write_todos` |
| **工具组 (group)**   | 1 : N              | N 份独立 schema | `filesystem`、`memory`               |
| **单工具 + actions** | 1 : 1              | 1 份判别联合    | `browser`、Anthropic `computer-use`  |

**BUA 为什么选第三种**：

| 理由               | 细节                                                                                                      |
| ------------------ | --------------------------------------------------------------------------------------------------------- |
| **Prompt 密度**    | 11 个独立工具 = 11 份 schema + 11 段 description；一份联合 = 1 份 schema + 1 段 description（~1500 字符） |
| **输出同质**       | 多数动作返回 `{ ok: true }` 或单一 blob (dataUrl、text)。错误模型和前置条件都一样                         |
| **链式调用是常态** | Agent 常做 `navigate → extract → click → type → extract`——视为**同一工具的变体**读起来更一致              |
| **生态对齐**       | Anthropic computer-use 和 Browser Use 都是这形态；模型 tool-use 能力直接迁移                              |

**反向压力（filesystem 为什么是工具组）**：`grep` 返回匹配数组、`read_file` 返回文件内容、`ls` 返回条目——输出**异质**
→ 拆成独立工具让模型更清楚选择。

**选择启发**：看 trace——如果模型在 `单工具+actions`
里**混淆变体**，拆成组；如果在**工具组兄弟之间困惑**，合并成 actions。是 prompt 工程问题，不是 API 设计问题。

## 通过内建 subagent 委派

`browser` 工具正常注册在工具注册表，但通过 `packages/backend/src/agent/subagents/index.ts` 里的
`INTERNAL_ONLY_TOOLS` **从主 agent 的 loadout 里剥离**。主 agent 通过标准 `task` 工具访问 BUA——那里预注册了一个内建
subagent 类型 `"browser"`（见 `packages/backend/src/agent/subagents/browser-subagent.ts`）。

```
┌─────────────────────────────────────────────────────────────────────┐
│ 主 agent （已累积的对话 M tokens）                                  │
│                                                                     │
│    task({ subagent_type: "browser", description, prompt })  ────┐   │
│                                                                 │   │
│                        ◄──────── { summary } ───────────┐       │   │
└─────────────────────────────────────────────────────────┼───────┼───┘
                                                          │       │
                                 ┌────────────────────────┘       │
                                 │ 浏览器子 agent                 │
                                 │  （全新 ZapvolContext，        │
                                 │   不继承父对话历史）           │
                                 │                                │
                                 │  toolKeys: [browser, complete] │
                                 │                                │
                                 │  open_tab → extract → …  (×N)  │
                                 │  complete({ summary, paths:[] })
                                 └───────────────────────────────►┘
```

**为什么要封装成子 agent**：BUA 的最小有用单元是**一个循环**，不是一次调用。如果主 agent 直接跑循环，10-20 次
browser action 每次都要**重送**主对话（成本 ≈ M × N）。封装成子 agent 后，只有**子 agent 自己**的 prompt + 内循环上下
文随 N 增长——主线程只付一次 tool_call + 一次 summary 返回。

**隔离不变量**（在 `task.tool.ts` 强制）：

- 全新 `ZapvolContext`——不继承 `messages`、`todos`、`reminders`、`writer`
- `browserBridge` **会**透传（子 agent 需要它才能驱动扩展）
- `taskId` 保留（所以 `task_milestone` 事件能路由到同一个 popup session）
- 沙箱化到 `.tasks/{toolCallId}/`（对纯抓取类 BUA 任务无关；如果子 agent 要写文件才有意义——目前它的 loadout 不允许）

**Tier 门控**仍然是熟悉的 `allowedTools` 列表——某个 tier 的 `allowedTools` 含 `"browser"` 就注册该 subagent，否则不
注册。列表门的是**subagent**，不是主 agent 的直接访问权。

**回滚**：设环境变量 `ENABLE_BUILTIN_BROWSER_SUBAGENT=false` 可禁用内建 subagent，恢复主 agent 直接使用 `browser`
工具的旧行为（紧急兜底）。

## 解剖

源码在 `packages/backend/src/agent/tools/browser.tool.ts` + 共享 schema 三块。

### Schema —— `@zapvol/common`

```ts
// packages/common/src/schemas/browser-bridge.ts
export const browserActionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("navigate"), url, tabId: tabIdSchema.optional() }).describe("..."),
  z.object({ type: z.literal("click"), selector, tabId: tabIdSchema.optional() }).describe("..."),
  z.object({ type: z.literal("type"), selector, text, tabId: tabIdSchema.optional() }).describe("..."),
  // …
  // `open_tab` 自动建 session；默认把新 tab 放进最小化的 BUA 窗口。
  // `focus: true` 可以改为打开在用户聚焦的窗口。
  z.object({ type: z.literal("open_tab"), url, focus: z.boolean().optional() }).describe("..."),
  // 剩下 7 个变体
]);
```

Zod 的 `discriminatedUnion` 编译成 JSON schema 的 `oneOf` + `type` literal。模型通过写 literal 选分支，AI
SDK 校验剩余字段。

### 注册 —— backend

```ts
// packages/backend/src/agent/tools/browser.tool.ts
export const browserServerConfig: ServerToolConfig = {
  name: TOOL_NAME_BROWSER,

  prompt: async (ctx) => (ctx.browserBridge ? BROWSER_TOOL_PROMPT : ""),

  createTools: async (ctx) => {
    if (!ctx.browserBridge) return {};
    const bridge = ctx.browserBridge;
    return {
      browser: tool({
        description: "Drive the user's logged-in Chrome tab — pick one action from: navigate, click, type, ...",
        inputSchema: zodSchema(browserActionSchema),
        execute: async (input) => {
          const result = await bridge.request(input as BrowserAction);
          return result.ok
            ? { ok: true, action: input.type, result: result.result }
            : { ok: false, action: input.type, error: result.error };
        },
      }),
    };
  },

  compact: (_toolName, input, output) => {
    /* screenshot 字节截断、extract 文本截断 */
  },
  toClientOutput: (output) => {
    /* UI 渲染保留 dataUrl 和文本 */
  },
};
```

**关键点**：`execute` 对 action 无感——把整个 input 直接扔给 `bridge.request()`。是**扩展**按 `input.type`
分派，不是后端。后端只是薄管道。

### Tier 控制

`browser` **不在** `ALL_TOOL_KEYS` 里—— admin 要按 tier 手动勾选。勾上时，每次 task 启动都**全量加载** `createTools` 和
`prompt`；没勾的 tier，工具对模型**完全不可见**。

## 端到端：一次 `click` 调用

参与方：**Model**（LLM）、**execute**（后端工具的 execute 函数）、**bridge**（BrowserBridge 按用户实例）、
**Pool**（BrowserBridgePool 单例）、**Ext**（扩展的 action-dispatcher）、**CDP**（chrome.debugger）。

```mermaid
sequenceDiagram
  participant M as Model
  participant E as execute
  participant B as bridge
  participant P as Pool
  participant X as Ext
  participant C as CDP

  M->>E: tool_call (click)
  E->>B: 转发 input
  B->>P: pool.request
  P->>X: ws request
  Note over P,X: WebSocket 边界
  X->>X: checkScope
  X->>C: dispatchMouseEvent
  C-->>X: ok
  X-->>P: ws response
  P-->>B: resolve
  B-->>E: ok + result
  E-->>M: tool_result
```

模型看到**一次工具调用**；后端看到**一次 request/response**；扩展发**一次 CDP 命令**。判别联合把本来应该是 11 个 AI
SDK 工具的东西塌缩成一个。

**取消**：AI SDK 给每个 `execute(input, { abortSignal })` 传一个 AbortSignal。`browser` 工具把它透传给
`bridge.request(action, signal)`，pool 为每个 pending request 挂 `abort` 监听——信号触发时立刻把 pending
promise resolve 成 `internal_error "aborted by caller"`，清掉 timer。父 agent 中途取消时不需要空等 30 秒的
pool 超时。

## 模型和 DOM 如何对话

上面的图说清了一次 click
**怎么**流动，但没说**为什么模型发出的 selector 能对上真实 DOM**。一个容易误解的点："后端一定要发出符合前端 DOM 的指令吧？"
**其实不是**——模型和扩展之间的任何一层都**不碰** DOM。后端是一根字符串水管。 **读**
DOM 和**决定**操作哪个元素，是模型自己做的。

### 谁能访问什么

| 层                  | 能碰真实 DOM 吗？                                | 经过它的内容                                                                                          |
| ------------------- | ------------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| **Chrome tab**      | 能（它**就是** DOM）                             | 接收 CDP 命令，派发真实输入事件                                                                       |
| **扩展**            | 间接—— 经 `chrome.debugger` + `Runtime.evaluate` | 读 DOM → 返回 `{ text, html }` 字符串；对 `getBoundingClientRect` 算出的坐标执行 `dispatchMouseEvent` |
| **后端**            | **不能**                                         | 纯透传——把 action 序列化发 WS，把 response 反序列化回来。**永不**解析 HTML，**永不**知道 selector     |
| **LLM (经 AI SDK)** | **不能**                                         | 在 context 窗口里把 HTML 当字符串看；**通过文本模式匹配**写 CSS selector 字符串                       |

**两个方向的线上格式都是字符串**：回来是 HTML 文本，过去是 CSS
selector 文本。没有共享的 DOM 数据模型，没有元素句柄，没有后端维护的 ID。

### 一次具体往返

1. 模型发出 `browser({ type: "extract", selector: ".candidate-list" })`
2. 扩展用 `Runtime.evaluate` 执行 `document.querySelector(".candidate-list").outerHTML` —— 把 HTML 当字符串返回
3. 后端把字符串原样传回 AI SDK
4. 字符串进入模型 context 窗口。模型读到类似：
   ```html
   <div class="candidate-list">
     <div class="candidate-row" data-id="c1">
       <span class="name">Jane Doe</span>
       <button class="view-btn">View</button>
     </div>
     ...
   </div>
   ```
5. 模型决定点击 Jane 的按钮。基于**刚刚读到的文本**写一个 selector—— `.candidate-row[data-id='c1'] .view-btn`——然后发出
   `browser({ type: "click", selector: "..." })`
6. 后端把 selector 字符串原样传。扩展 `debuggerController.click`：
   - `Runtime.evaluate` → `document.querySelector(selector)` → 拿元素边界框
   - 在边界框中心发 `Input.dispatchMouseEvent`

**第 4 步和第 5 步之间没有"绑定"**。模型没有对 Jane 那一行的任何持久引用——只有"**读过的 HTML 记忆**"+"**写 CSS
selector 的能力**"。

### 为什么用 CSS selector（不是元素 ID）

另外两种可选方案：

- **元素索引方案**（[Browser Use](https://github.com/browser-use/browser-use)
  的做法）：扩展给每个可交互元素编号（`1: button.view-btn`、`2: input.email`…），把列表作为 annotation 返给模型。模型写
  `click(index=1)`，扩展按索引映射到元素。对 selector 漂移更鲁棒，对模型信息量更少
- **Accessibility tree 方案**（Anthropic computer-use 在 web 上的做法）：不传原始 HTML，传 ARIA accessibility
  tree。更语义，更简短。要单独处理 role/name/state

Zapvol 选 **CSS selector**，原因：每个现代 LLM 对 CSS selector 都有很强的训练先验；selector 可调试——就是合法的
`document.querySelector` 输入，开发者能在 DevTools 里直接验证；`{ text, html }`
载荷足以让模型构造出耐 DOM 小改的 selector（`[data-id]`、`:nth-child`、`[aria-label]`）。

代价：模型要**推理 CSS**，偶尔会错。`element_not_found` → 重新 extract 的模式（见下一节多步骤示例）就是我们的恢复机制。

### 这个设计的含义

- **后端对任何站点通用**——它**零**站点相关知识。所有站点形状活在 HTML 载荷里和 LLM 写的 selector 里
- **DOM race 要小心**：selector 是在 `click` 执行的那一刻解析的，不是 `extract`
  返回时。如果两次调用之间 DOM 变了（SPA 重渲染、异步列表刷新），selector 可能错位
- **click 前必须 extract** ——不是可选步骤。没有它，LLM 没有最近的 HTML 给 selector 做根据；凭页面标题 /
  URL 瞎猜的 selector 非常脆

## 多步骤示例 —— 抓取候选人详情

单个动作是原子；真实场景是链。下面是一个贴近实战的 trace，用户 prompt 是
_"把这个招聘后台前 3 个候选人的联系方式抓出来"_。

**主 agent 视角** —— 一次工具调用，一份结果：

```
主 agent → task({
  subagent_type: "browser",
  description: "抓 3 候选人联系方式",
  prompt: "打开招聘后台（域名已授权）。抽取前 3 行候选人…"
})
         ← { summary: "抓到 3 个候选人: [{name:'Jane',email:…}, …]", status: "completed", artifacts: [] }
```

**子 agent 视角** —— 17 次 browser action 在独立上下文里跑。子 agent 自己迭代 selector、等 aria-hidden 过渡、写最终
summary。主 agent 的上下文只增长了一次 `task` 调用 + 一次 summary 返回。

下面的 trace 就是子 agent 的内循环。每行是子 agent 发出的一次 `browser` 工具调用；agent loop 阻塞等结果再决定下一步。

Agent 的循环是：**观察页面 → 推导 selector
→ 执行 → 等结果稳定 → 再观察 → 再执行**。每个真实的 click 或 type 前面都要有一次 `extract` 或
`wait_for`——这样模型发出的 selector 才是**从它刚读过的响应里**推导出来的，而不是凭空猜。

![多步骤 BUA 流程 —— 勘察一次，按候选人循环，总结一次](/docs/images/browser-tool-multistep_zh.svg)

起点：用户发了 _"把这个招聘后台前 3 个候选人的联系方式抓出来"_，agent 处于候选人列表页。下面每一行都是一次 `browser`
工具调用（= 一次 WS 往返）；agent 循环在每一次调用阻塞等结果后才决定下一步。

| #   | Action                                                     | 作用                                                                                     | 返回                                                                                  |
| --- | ---------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| 1   | `extract()` —— 不传 selector                               | 勘察页面。模型从 HTML 里认出 `.candidate-row` / `.view-btn` / `.candidate-detail` 的结构 | `{ text: "Top candidates:\n1. Jane Doe\n2. John Smith\n3. Alice Chen …", html: "…" }` |
| 2   | `wait_for(".candidate-row", 5000)`                         | 确保列表渲染完再动手                                                                     | `{ ok: true }`                                                                        |
|     | **—— 候选人 1 · Jane Doe ——**                              |                                                                                          |                                                                                       |
| 3   | `click(".candidate-row:nth-child(1) .view-btn")`           | 打开 Jane 的详情面板                                                                     | `{ ok: true }` —— CDP 发出 `event.isTrusted` 的真实点击                               |
| 4   | `wait_for(".candidate-detail[aria-hidden='false']", 5000)` | 详情面板是滑入动画，等它可见                                                             | `{ ok: true }`                                                                        |
| 5   | `extract(".candidate-detail")`                             | 读 Jane 的联系方式                                                                       | `{ text: "Name: Jane Doe\nEmail: jane@…\nPhone: …", html: "…" }`                      |
| 6   | `click(".candidate-detail .close-btn")`                    | 关掉面板让列表恢复可操作                                                                 | `{ ok: true }`                                                                        |
| 7   | `wait_for(".candidate-detail[aria-hidden='true']", 3000)`  | 面板已关                                                                                 | `{ ok: true }`                                                                        |
|     | **—— 候选人 2 · John Smith ——**（跳过 step 2；列表还在）   |                                                                                          |                                                                                       |
| 8   | `click(".candidate-row:nth-child(2) .view-btn")`           | 打开 John 的详情面板                                                                     | `{ ok: true }`                                                                        |
| 9   | `wait_for(".candidate-detail[aria-hidden='false']", 5000)` | 面板可见                                                                                 | `{ ok: true }`                                                                        |
| 10  | `extract(".candidate-detail")`                             | 读 John 的联系方式                                                                       | `{ text: "Name: John Smith\nEmail: john@…\nPhone: …", html: "…" }`                    |
| 11  | `click(".candidate-detail .close-btn")`                    | 关面板                                                                                   | `{ ok: true }`                                                                        |
| 12  | `wait_for(".candidate-detail[aria-hidden='true']", 3000)`  | 面板已关                                                                                 | `{ ok: true }`                                                                        |
|     | **—— 候选人 3 · Alice Chen ——**                            |                                                                                          |                                                                                       |
| 13  | `click(".candidate-row:nth-child(3) .view-btn")`           | 打开 Alice 的详情面板                                                                    | `{ ok: true }`                                                                        |
| 14  | `wait_for(".candidate-detail[aria-hidden='false']", 5000)` | 面板可见                                                                                 | `{ ok: true }`                                                                        |
| 15  | `extract(".candidate-detail")`                             | 读 Alice 的联系方式                                                                      | `{ text: "Name: Alice Chen\nEmail: alice@…\nPhone: …", html: "…" }`                   |
| 16  | `click(".candidate-detail .close-btn")`                    | 关面板                                                                                   | `{ ok: true }`                                                                        |
| 17  | `wait_for(".candidate-detail[aria-hidden='true']", 3000)`  | 面板已关                                                                                 | `{ ok: true }`                                                                        |
|     | **—— BUA 结束，交回给用户 ——**                             |                                                                                          |                                                                                       |
| F   | 模型输出最终文本（不再发工具调用）                         | 汇总三位候选人的信息                                                                     | `"Jane Doe (jane@…) · John Smith (john@…) · Alice Chen (alice@…)"`                    |

合计：**17 次 `browser` 工具调用 + 1 次最终文本输出**。第 2、3 次迭代跳过 step 2 的 `wait_for`
—— 列表在第一次迭代关闭详情面板后仍然活着，这个小优化是模型从上一步的成功记忆里自己推断出的。

### Trace 暴露出的模式

- **extract 先于 click** —— 永远不要让模型"凭空"写 selector。没有第 1 步，第 3 步的 `.view-btn`
  就是瞎猜；有了第 1 步，selector 是从模型**刚读过的 extract 返回**里抄出来的
- **wait_for 是每次异步切换的前后门** —— 第 4 和第 7 步等 `aria-hidden`
  翻转。在 SPA 里，这是"快网下能跑"和"稳定能跑"的区别
- **循环在 agent 循环里** —— BUA 没有 `for-each` 动作。模型每轮迭代都发一组新的 `click/wait/extract`；迭代次数是 agent
  plan 里隐式的
- **单 session 里多动作** —— 所有调用打到同一个 `(domain, tabId)` session。如果 TTL 在候选人 2、3 之间过期，3' 会返回
  `session_expired`，agent 停下来、带着部分结果报告

### 出错时的样子

把第 4 步换成不顺利的路径——详情面板超过 5 秒才加载：

| #   | Action                                                      | 返回                                                                                          |
| --- | ----------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| 4   | `wait_for(".candidate-detail[aria-hidden='false']", 5000)`  | `{ error: { code: "timeout", message: "waiting for .candidate-detail[aria-hidden=false]" } }` |
| 4b  | `extract()` —— 不传 selector                                | `{ text: "…加载中… 正在加载候选人详情", html: "<div class='spinner'>" }`                      |
| 4c  | `wait_for(".candidate-detail[aria-hidden='false']", 20000)` | `{ ok: true }`                                                                                |

模型把 `timeout` 理解为**重新 extract 调查**的信号，不是重试同一个 wait——这正是 `BROWSER_TOOL_PROMPT` 里对它的指引。对比
`element_not_found`：模型会跳过 wait，直接 extract 推导新的 selector。

这就是为什么工具 prompt 按错误码**逐个**说明处理方式，而不是一条"有错就重试"的通用规则：**每个错误码意味着下一步不同**。

## 新增一个 action

只改三个文件。不需要新建 `ServerToolConfig`、不需要注册新工具、不需要动 subagent：

1. **Schema** —— 在 `@zapvol/common/schemas/browser-bridge.ts` 的 `browserActionSchema` 里加变体
2. **扩展 dispatcher** —— 在 `src/action-dispatcher.ts` 的 `executeAction` switch 加
   `case`；如果动作需要新的 CDP 命令，在 `src/debugger-controller.ts` 加一个方法
3. **Prompt** —— 在 `BROWSER_TOOL_PROMPT`（角色中性的工具参考）的动作表里加一行；**如果**新 action 改变了子 agent 的
   预期行为（比如新的终止错误语义），同时改 `browser-subagent.ts` 里的 `BROWSER_SUBAGENT_INSTRUCTIONS`

对比：新增一个 filesystem 工具要动
`TOOL_KEY_TO_NAMES`、`TOOL_CONFIG_METAS`、`clientToolConfigs`、`init-tools.ts`、工具文件本身。工具组形态每个操作要走的接线更多。

> 注：子 agent 的 toolKeys（`["browser", "complete"]`）不会因为加 action 而扩展——action 是 `browser` 这个单一工具内
> 的变体，不是新的工具注册。只有当你想给浏览器 subagent 加**不同能力**（比如给它 filesystem 工具做 artifact 交付）时
> 才改 toolKeys。

## 相关

- [运行时拓扑](../browser-extension/architecture)——扩展和后端各在哪
- [协议](../browser-extension/protocol)——消息信封和 action schema 细节
- [Session 模型](../browser-extension/session-model)——扩展 dispatcher 里强制的授权规则
