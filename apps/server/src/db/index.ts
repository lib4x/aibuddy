import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import * as schema from "./schemas";

const connectionString = process.env.DATABASE_URL || "postgresql://postgres:postgres@localhost:5432/zapvol";

const client = postgres(connectionString, {
  max: Number(process.env.DB_POOL_MAX) || 20,
  // DB 不可达时 fail-fast,不把 caller 挂在 TCP 连接上(秒)。
  connect_timeout: 10,
  // 服务端取消跑飞的查询并释放连接(毫秒)—— 覆盖所有查询,避免热路径 Promise.all 无限挂起。
  // 迁移走 drizzle-kit 独立通道,不受此 client 影响;如有正常 >30s 的 admin 聚合再单独放宽。
  connection: { statement_timeout: 30_000 },
});

export const db = drizzle(client, { schema });

export type Database = typeof db;
