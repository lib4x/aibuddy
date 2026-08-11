// Mock data for admin reports page — will be replaced by real API calls

// ---------- Summary cards ----------
export interface ReportSummary {
  totalTasks: number;
  totalTasksDelta: number;
  activeUsers: number;
  activeUsersDelta: number;
  totalTokens: number;
  totalTokensDelta: number;
  avgTokensPerTask: number;
  avgTokensPerTaskDelta: number;
}

export const mockSummary: ReportSummary = {
  totalTasks: 1284,
  totalTasksDelta: 12.5,
  activeUsers: 86,
  activeUsersDelta: 8.2,
  totalTokens: 18_420_000,
  totalTokensDelta: -3.1,
  avgTokensPerTask: 14_345,
  avgTokensPerTaskDelta: 5.7,
};

// ---------- Hourly token usage (24h) ----------
export interface HourlyTokenUsage {
  hour: string;
  input: number;
  output: number;
}

export const mockHourlyTokens: HourlyTokenUsage[] = Array.from({ length: 24 }, (_, i) => {
  const h = String(i).padStart(2, "0") + ":00";
  const base = Math.sin((i / 24) * Math.PI * 2 + 1) * 0.5 + 0.5;
  return {
    hour: h,
    input: Math.round((base * 400_000 + Math.random() * 100_000) * 0.7),
    output: Math.round((base * 400_000 + Math.random() * 100_000) * 0.3),
  };
});

// ---------- Model distribution ----------
export interface ModelDistribution {
  model: string;
  tokens: number;
  tasks: number;
  color: string;
}

export const mockModelDistribution: ModelDistribution[] = [
  { model: "claude-sonnet-4.5", tokens: 8_200_000, tasks: 542, color: "var(--color-chart-1)" },
  { model: "gpt-4o", tokens: 4_100_000, tasks: 312, color: "var(--color-chart-2)" },
  { model: "claude-haiku-3.5", tokens: 3_400_000, tasks: 245, color: "var(--color-chart-3)" },
  { model: "gpt-4o-mini", tokens: 1_800_000, tasks: 128, color: "var(--color-chart-4)" },
  { model: "deepseek-v3", tokens: 920_000, tasks: 57, color: "var(--color-chart-5)" },
];

// ---------- Top users ----------
export interface TopUser {
  name: string;
  email: string;
  tasks: number;
  tokens: number;
}

export const mockTopUsers: TopUser[] = [
  { name: "Alice Chen", email: "alice@example.com", tasks: 142, tokens: 2_840_000 },
  { name: "Bob Wang", email: "bob@example.com", tasks: 98, tokens: 1_960_000 },
  { name: "Carol Li", email: "carol@example.com", tasks: 87, tokens: 1_520_000 },
  { name: "David Zhang", email: "david@example.com", tasks: 76, tokens: 1_340_000 },
  { name: "Eva Liu", email: "eva@example.com", tasks: 65, tokens: 1_180_000 },
  { name: "Frank Wu", email: "frank@example.com", tasks: 54, tokens: 980_000 },
  { name: "Grace Xu", email: "grace@example.com", tasks: 48, tokens: 860_000 },
  { name: "Henry Zhao", email: "henry@example.com", tasks: 41, tokens: 720_000 },
];

// ---------- Daily task trend (last 7 days) ----------
export interface DailyTaskTrend {
  date: string;
  tasks: number;
  users: number;
}

export const mockDailyTrend: DailyTaskTrend[] = [
  { date: "04-03", tasks: 156, users: 42 },
  { date: "04-04", tasks: 189, users: 51 },
  { date: "04-05", tasks: 134, users: 38 },
  { date: "04-06", tasks: 98, users: 29 },
  { date: "04-07", tasks: 201, users: 56 },
  { date: "04-08", tasks: 245, users: 63 },
  { date: "04-09", tasks: 261, users: 68 },
];

// ---------- Agent type distribution ----------
export interface AgentTypeUsage {
  agentType: string;
  executions: number;
  tokens: number;
}

export const mockAgentUsage: AgentTypeUsage[] = [
  { agentType: "default", executions: 680, tokens: 9_200_000 },
  { agentType: "code-review", executions: 245, tokens: 4_100_000 },
  { agentType: "translator", executions: 189, tokens: 2_800_000 },
  { agentType: "data-analyst", executions: 112, tokens: 1_600_000 },
  { agentType: "customer-support", executions: 58, tokens: 720_000 },
];
