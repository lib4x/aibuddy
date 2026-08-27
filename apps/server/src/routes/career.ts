import { Hono } from "hono";

import { extractCandidateSchema } from "@aibuddy/common";
import { createTaskService } from "@aibuddy/core";
import { createMatchingService } from "@aibuddy/workbench";

import { h } from "@/lib/h";
import type { AppEnv } from "@/lib/types";
import { db } from "@/db";
import {
  createCandidateRepository,
  createJobMatchRepository,
  createJobRepository,
} from "@/repositories/talent-repository";
import { createTaskRepository } from "@/repositories/task-repository";
import { createWorkbenchRepository } from "@/repositories/workbench-repository";
import { taskOrchestrator } from "@/routes/tasks";
import { createCareerMatchService } from "@/services/career-match-service";

const app = new Hono<AppEnv>();

const matchingService = createMatchingService({
  candidates: createCandidateRepository(db),
  jobs: createJobRepository(db),
  matches: createJobMatchRepository(db),
  // Company lookup → the job detail carries the owning company's basic info (360 is a separate page).
  companies: createWorkbenchRepository(db),
});
const careerMatchService = createCareerMatchService({
  matching: matchingService,
  taskService: createTaskService(createTaskRepository(db)),
  taskOrchestrator,
});

// ── My résumé (the career-view anchor) ──

app.get(
  "/candidate",
  h({ auth: true }, async ({ user }) => matchingService.getMyCandidate(user.id)),
);

app.put(
  "/candidate",
  h({ auth: true, body: extractCandidateSchema }, async ({ user, body }) =>
    matchingService.saveMyCandidate(user.id, body),
  ),
);

// ── Jobs (the shared spine, career lens) ──

app.get(
  "/jobs",
  h({ auth: true }, async () => matchingService.listJobs()),
);

// The viewer's match analyses across jobs — badges & fit-ranks the job list. Empty if no résumé.
app.get(
  "/matches",
  h({ auth: true }, async ({ user }) => careerMatchService.listMyMatches(user.id)),
);

app.get(
  "/jobs/:id",
  h({ auth: true }, async ({ user, params }) => careerMatchService.getMyJobDetail(user.id, params.id)),
);

app.post(
  "/jobs/:id/match",
  h({ auth: true }, async ({ user, params }) => careerMatchService.startMatch(user.id, params.id)),
);

export default app;
