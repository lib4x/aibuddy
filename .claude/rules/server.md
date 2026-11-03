---
paths:
  - "apps/server/**/*.ts"
---

# Server Development Guide

## Four-Layer Architecture

```
routes/          → HTTP glue only: h() declaration + service call
services/        → Shared business logic in @aibuddy/core (repository-based)
                   Server-only services in apps/server/src/services/ (execution, admin, etc.)
repositories/    → PG implementations of @aibuddy/core repository interfaces
mappers/         → Pure functions: PG row ↔ API type (used inside repositories)
```

**Strict layer boundaries:**

| Layer          | Can                                                                    | Cannot                                             |
| -------------- | ---------------------------------------------------------------------- | -------------------------------------------------- |
| **Route**      | Declare `h()` config, create repo+service, call service, return result | Touch `db` directly, write business logic          |
| **Service**    | Call repository methods, throw `AppError`, orchestrate business logic  | Touch DB directly, import from routes              |
| **Repository** | Query/insert/update DB via Drizzle, call mappers, return API types     | Throw business errors, import from routes/services |
| **Mapper**     | Transform DB row → API type (and reverse), pure functions              | Touch db, write business logic, throw errors       |

## Route Handler — `h()` wrapper

All route handlers use `h()`. **No raw Hono handlers.**

```typescript
app.post(
  "/",
  h({ auth: true, body: createTaskSchema, status: 201 }, async ({ user, body }) => {
    return taskService.create(user.id, body);
  }),
);
```

**Config options:** `auth: true | string[]`, `body: ZodType`, `query: ZodType`, `status: number`, `rateLimit`,
`debounce`

- `auth` not set → `user` unavailable (TS compile error)
- Return value auto-wrapped in `ok()`. Errors auto-wrapped by `globalErrorHandler` via `err()`
- Route handlers **never** call `ok()`/`err()` manually

## Service Pattern

Shared services from `@aibuddy/core`: `create{Domain}Service(repo)` — depends on repository interface, not DB directly.

Route-local assembly (preferred for route-only services):

```typescript
import { createProjectService } from "@aibuddy/core";

import { createProjectRepository } from "@/repositories/project-repository";

const projectService = createProjectService(createProjectRepository(db));
```

Cross-route shared services (used by execution services) live in `service-registry.ts`.

Server-only services (execution, admin, title) still use: `create{Domain}Service(db, ...deps)` → file:
`services/{domain}-service.ts`

### Contract-first services (REQUIRED)

`core` is the contract-based stable layer: every public surface it exports is an **authored interface**, declared before
— and independently of — its implementation. Services are no part of the exception. Author `interface {Domain}Service`,
then annotate the factory's return type with it so the compiler enforces conformance:

```typescript
// ① Contract — authored first. This is the reviewable, documented public surface.
export interface TaskService {
  /** Paginated task list, pinned-first then updatedAt desc. */
  list(userId: string): Promise<Task[]>;
  // … one entry per exposed method, with EXPLICIT return types (never inferred inline shapes)
}

// ② Implementation — the `: TaskService` annotation makes a missing/mismatched method a compile error.
export function createTaskService(repo: TaskRepository): TaskService {
  return {
    async list(userId: string): Promise<Task[]> { ... },
  };
}
```

- **Do NOT** use `export type TaskService = ReturnType<typeof createTaskService>` — that derives the "contract" from the
  implementation, so the public surface changes silently and can't be reviewed or documented as a contract. It is
  retired for all `core` services.
- The `: TaskService` **return-type annotation** (not `satisfies`) is the enforcement mechanism: it widens the public
  type to exactly the interface and fails the build the moment the impl drifts. Zero drift risk.
- JSDoc lives on the **interface** (the contract), not scattered across the impl body.
- Injected collaborator ports (`ApiKeyValidator`, `KnowledgeSummarizer`, `CredentialInjector`, …) and `{Name}Deps` /
  `{Name}Options` bags are already authored interfaces — keep them that way.

> **Tension with "never an indirection layer with one implementation" (CLAUDE.md core requirement):** that rule targets
> **runtime** indirection — a delegating wrapper that adds a call hop. An authored service interface adds **no runtime
> hop**; it is a pure type declaration. Its justification is not "swap implementations" (services have one) but **an
> explicit, stable, reviewable public surface** — a first-class goal of the `core` layer. The two do not conflict.

### Factory function organization — three levels

```typescript
// ① Module-level private — pure helpers, no access to injected deps
function maskKey(raw: string): string { ... }

export function createApiKeyService(repo: ApiKeyRepository, encryption: KeyEncryption) {
  // ② Closure-level private — needs injected deps, not exposed to callers
  async function assertExists(userId: string, provider: string) {
    const row = await repo.findByProvider(userId, provider);
    if (!row) throw AppError.notFound("API key not found");
    return row;
  }

  // ③ Public — returned object, visible to callers
  return {
    async remove(userId: string, provider: string) {
      await assertExists(userId, provider);
    },
  };
}
```

| Level                 | Placement                       | Access to deps    | When to use                                                                  |
| --------------------- | ------------------------------- | ----------------- | ---------------------------------------------------------------------------- |
| Module-level private  | Outside factory                 | No                | Pure transforms, mappers, utilities                                          |
| Closure-level private | Inside factory, before `return` | Yes               | Internal logic needing deps (validation, sub-steps of complex orchestration) |
| Public                | Inside `return { }`             | Yes (via closure) | API exposed to callers                                                       |

Rule: if a helper doesn't need injected deps → module-level. If it does but shouldn't be exposed → closure-level.

## Mapper Pattern

Pure functions. Naming: **`to{TargetType}()`**

```typescript
// Internal types — not exported
type TaskRow = typeof task.$inferSelect;
type NewTask = typeof task.$inferInsert;

// DB → API
export function toTask(row: TaskRow): Task { ... }
// API → DB
export function toNewTask(userId: string, data: {...}): NewTask { ... }
```

| Type             | Convention    | Example                 |
| ---------------- | ------------- | ----------------------- |
| DB select result | `{Entity}Row` | `TaskRow`, `MessageRow` |
| DB insert input  | `New{Entity}` | `NewTask`, `NewMessage` |
| API type         | Domain name   | `Task`, `TaskDetail`    |

`{Entity}Row` / `New{Entity}` are mapper-internal, not exported.

## Error Handling

Service throws `AppError`: `AppError.notFound()`, `.validation()`, `.forbidden()`, `.conflict()`

Route never try-catch. `app.onError(globalErrorHandler)` handles all.

## Logging

`event` is always the first required parameter. `traceId`/`userId` auto-injected from `AsyncLocalStorage`.

```typescript
const log = createLogger("task-service");
log.info("task.created", { taskId, userId });
log.error("stream.failed", { taskId, err }, "Stream failed");
```

## Auth

- `h({ auth: true })` → JWT session, injects `user: AuthUser`
- `h({ auth: ["admin"] })` → + role check via `requireRoles`
- `AuthUser` = better-auth session fields. Full profile → query DB in service

## Validation

Zod schemas in `@aibuddy/common/schemas/`. Passed via `h({ body: schema, query: schema })`. Invalid → 422.

## File Structure

```
apps/server/src/
  index.ts                          → App setup, global middleware, route registration
  service-registry.ts               → Cross-route shared service instances
  auth.ts                           → better-auth config
  db/                               → Drizzle client + schema
  lib/                              → types, h(), AppError (re-export), error-handler, logger
  middleware/                        → auth, require-roles, request-context
  routes/{domain}.ts                → h() declarations, create repo+service inline or import from registry
  repositories/{domain}-repository.ts → PG implementations of @aibuddy/core interfaces
  services/{domain}-service.ts      → Server-only services (execution, admin, title)
  mappers/{domain}-mapper.ts        → PG row ↔ API type transforms (used by repositories)
```

## Path Aliases & Import Order

`@/*` → `src/*`. Order: Node builtins → third-party → `@aibuddy/core` → `@aibuddy/common` → `@/lib`, `@/middleware` →
`@/db`, `@/repositories`, `@/services`, `@/mappers`
