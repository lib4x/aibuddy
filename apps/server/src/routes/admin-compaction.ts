/**
 * Admin observability routes for the compaction audit subsystem.
 *
 * Mounted at /api/admin/compaction. Admin-only (h({ auth: ["admin"] })).
 *
 * Surface:
 *   GET /tasks/:taskId/history     — production + application records for a task
 *   GET /tasks/:taskId/metrics     — aggregate counts + reductions
 *   GET /productions/:id/diff      — single production with raw (sandbox read) + compacted diff
 *
 * 设计:fire-and-forget audit 收集的产物在这里被查询。Path A race 频率、Ct vs Cr 触发分布、
 * 单个压缩物的 raw → compacted 对比 等运维 / 调优场景。
 */

import { Hono } from "hono";

import { AppError, NodeSandbox } from "@zapvol/backend";

import { h } from "@/lib/h";
import { createLogger } from "@/lib/logger";
import type { AppEnv } from "@/lib/types";
import { db } from "@/db";
import { createCompactionApplicationRepository } from "@/repositories/compaction-application-repository";
import { createCompactionProductionRepository } from "@/repositories/compaction-production-repository";

const log = createLogger("admin-compaction");

const app = new Hono<AppEnv>();
const productionRepo = createCompactionProductionRepository(db);
const applicationRepo = createCompactionApplicationRepository(db);

// =========================================================================
// GET /api/admin/compaction/tasks/:taskId/history
// 列出 task 的 production + application 完整审计记录
// =========================================================================

app.get(
  "/tasks/:taskId/history",
  h({ auth: ["admin"] }, async ({ params }) => {
    const [productions, applications] = await Promise.all([
      productionRepo.listByTask(params.taskId, 500),
      applicationRepo.listByTask(params.taskId, 500),
    ]);
    return {
      taskId: params.taskId,
      productions,
      applications,
    };
  }),
);

// =========================================================================
// GET /api/admin/compaction/tasks/:taskId/metrics
// 聚合指标:production_type / application_type 触发分布 + 节省汇总
// =========================================================================

app.get(
  "/tasks/:taskId/metrics",
  h({ auth: ["admin"] }, async ({ params }) => {
    const [productionSummary, applicationSummary] = await Promise.all([
      productionRepo.summarizeByTask(params.taskId),
      applicationRepo.summarizeByTask(params.taskId),
    ]);
    return {
      taskId: params.taskId,
      productionSummary,
      applicationSummary,
    };
  }),
);

// =========================================================================
// GET /api/admin/compaction/productions/:id/diff
// 单个 production 的 raw vs compacted 对比 — raw 走 sandbox 读取
// =========================================================================

app.get(
  "/productions/:id/diff",
  h({ auth: ["admin"] }, async ({ params }) => {
    const production = await productionRepo.getById(params.id);
    if (!production) throw AppError.notFound("Production not found");

    // 尝试读 raw(sandbox / message ref;失败不阻塞,返回 unavailable)
    let raw: { available: true; content: string } | { available: false; reason: string } = {
      available: false,
      reason: "no_ref",
    };

    if (production.rawDataRef) {
      const ref = production.rawDataRef;
      if (ref.type === "sandbox") {
        try {
          const sandbox = new NodeSandbox(production.taskId);
          await sandbox.ensureReady();
          const result = await sandbox.readFile({ path: ref.path });
          raw = { available: true, content: result.content };
        } catch (err) {
          log.warn("admin.compaction.raw_read_failed", {
            productionId: params.id,
            taskId: production.taskId,
            path: ref.path,
            err,
          });
          raw = { available: false, reason: "sandbox_read_failed" };
        }
      } else if (ref.type === "inline") {
        raw = { available: true, content: ref.preview ?? "" };
      } else if (ref.type === "message") {
        // TODO: 读 task_message.parts[partIdx] — 此处仅返回引用信息,UI 自己跳转看消息
        raw = { available: false, reason: "message_ref_not_yet_supported" };
      }
    }

    // 关联应用次数
    const applications = await applicationRepo.listByProduction(production.id);

    return {
      production,
      raw,
      applications,
      applicationsCount: applications.length,
    };
  }),
);

export default app;
