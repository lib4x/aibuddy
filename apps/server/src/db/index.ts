import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import * as schema from "./schemas";

const connectionString = process.env.DATABASE_URL || "postgresql://postgres:postgres@localhost:5432/aibuddy";

// Pool ceiling, per PROCESS — server and worker each build their own client, so
// the deployment's total is roughly 2x this. The default has to cover the worker,
// which runs the `agent` queue at concurrency 50 (worker.ts) and touches the DB
// on every agent step: a pool of 20 there means 50 runs queueing behind 20
// connections. postgres.js opens connections lazily, so a higher ceiling costs
// nothing until the load actually arrives.
//
// Budget against postgres's own `max_connections` (default 100, ~97 usable):
// 2 processes x 40 = 80 leaves room for migrations and a psql session. Scaling
// to N replicas multiplies this — N x 80 exceeds the default past one replica,
// so raise max_connections (or add a pooler) at the same time as replicas.
const client = postgres(connectionString, {
  max: Number(process.env.DB_POOL_MAX) || 40,
  // DB 不可达时 fail-fast,不把 caller 挂在 TCP 连接上(秒)。
  connect_timeout: 10,
  // 服务端取消跑飞的查询并释放连接(毫秒)—— 覆盖所有查询,避免热路径 Promise.all 无限挂起。
  // 迁移走 drizzle-kit 独立通道,不受此 client 影响;如有正常 >30s 的 admin 聚合再单独放宽。
  connection: { statement_timeout: 30_000 },
});

export const db = drizzle(client, { schema });

export type Database = typeof db;
