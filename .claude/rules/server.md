---
paths:
  - "apps/server/**/*.ts"
---

# Server Development Guide

## Three-Layer Architecture

```
routes/          → HTTP glue only: h() declaration + service call
services/        → All business logic: DB operations, validation, cross-service calls
mappers/         → Pure functions: DB row ↔ API type transformations
```

**Strict layer boundaries:**

| Layer       | Can                                                             | Cannot                                               |
| ----------- | --------------------------------------------------------------- | ---------------------------------------------------- |
| **Route**   | Declare `h()` config, call service **once**, return result      | Touch `db`, write business logic, do data transforms |
| **Service** | Operate db, call other services, throw `AppError`, call mappers | Touch Hono context (`c`), import from routes         |
| **Mapper**  | Transform DB row → API type (and reverse), pure functions       | Touch db, write business logic, throw errors         |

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

Factory function: `create{Domain}Service(db, ...deps)` → file: `{domain}-service.ts`

```typescript
export function createTaskService(db: Database) {
  return {
    async list(userId: string): Promise<Task[]> { ... },
  };
}
export type TaskService = ReturnType<typeof createTaskService>;
```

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

Zod schemas in `@zapvol/common/schemas/`. Passed via `h({ body: schema, query: schema })`. Invalid → 422.

## File Structure

```
apps/server/src/
  index.ts              → App setup, global middleware, route registration
  auth.ts               → better-auth config
  db/                   → Drizzle client + schema
  lib/                  → types, h(), AppError, error-handler, logger, request-context
  middleware/            → auth, require-roles, request-context
  routes/{domain}.ts    → h() declarations only
  services/{domain}-service.ts  → Business logic
  mappers/{domain}-mapper.ts    → Data transforms
```

## Path Aliases & Import Order

`@/*` → `src/*`. Order: Node builtins → third-party → `@zapvol/common` → `@/lib`, `@/middleware` → `@/db`, `@/services`,
`@/mappers`
