# Developing a New Feature

Example: adding "API Key Management" feature.

## Phase 1: Data Layer

1. **Types** — `@aibuddy/common/src/types/api-key.ts` → export from `types/index.ts`
2. **Schemas** — `@aibuddy/common/src/schemas/api-key.ts` → export from `schemas/index.ts`

## Phase 2: Shared Backend (repository interface + service)

3. **Repository interface** — `@aibuddy/core/src/repositories/api-key-repository.ts` → export from `index.ts`
4. **Service** — `@aibuddy/core/src/services/api-key-service.ts` (`createApiKeyService(repo)`) → export from
   `index.ts`

## Phase 3: Server (PG repository + route)

> **New table / column?** Edit `apps/server/src/db/schemas/*.ts`, then
> `pnpm --filter=@aibuddy/server db:generate`, review the generated `drizzle/NNNN_*.sql`, and commit it WITH the
> schema change. `db:push` (local sync) writes no migration file, so prod would miss the change — CI's drift guard
> fails the PR if a migration is missing. See [Database Migrations](../../CLAUDE.md#database-migrations-strict--prevents-prod-schema-drift).

5. **Mapper** — `apps/server/src/mappers/api-key-mapper.ts`
6. **PG Repository** — `apps/server/src/repositories/api-key-repository.ts` (implements interface)
7. **Route** — `apps/server/src/routes/api-keys.ts` (create repo+service inline, h() declarations)

## Phase 4: Desktop (SQLite repository + handler)

8. **SQLite Repository** — `apps/desktop/src/main/repositories/api-key-repository.ts` (implements interface)
9. **Handler** — `apps/desktop/src/main/handlers/api-key-handler.ts` (IPC glue)
10. **Preload** — add IPC channels to `preload/index.ts` whitelist
11. **Handler index** — wire repo+service in `handlers/index.ts`

## Phase 5: Client Contract + API

12. **Contract** — `@aibuddy/app/src/contracts/api-key.contract.ts` (export from index.ts)
13. **API Module** — `@aibuddy/app/src/api/modules/api-key.ts` (method names MUST match contract)
14. **IPC Wrapper** — `apps/desktop/src/renderer/ipc/api-key-service.ts`

## Phase 6: Context + Hooks

15. **ServiceProvider** — add to `service-context.tsx` + `useApiKeyService` hook
16. **React Query Hooks** — `@aibuddy/app/src/hooks/queries/use-api-key.ts`

## Phase 7: UI

17. **Page** — `@aibuddy/app/src/pages/{module}/api-key-page.tsx`
18. **i18n** — `@aibuddy/app/src/i18n/locales/{en,zh}/api-key.json` + register in `i18n.ts`

## Phase 8: Wiring

19. **Route config** — add to `route-config.tsx` module routes array
20. **Web main** — add `apiKey: api.apiKey` in `web/main.tsx`
21. **Desktop main** — add `apiKey: createApiKeyService()` in `desktop/renderer/main.tsx`

## Files touched

| File                                             | Action                      |
| ------------------------------------------------ | --------------------------- |
| `common/types/{name}.ts`                         | new                         |
| `common/schemas/{name}.ts`                       | new (if validation needed)  |
| `core/repositories/{name}-repository.ts`         | new (interface)             |
| `core/services/{name}-service.ts`                | new (shared logic)          |
| `core/index.ts`                                  | export new types            |
| `server/mappers/{name}-mapper.ts`                | new                         |
| `server/repositories/{name}-repository.ts`       | new (PG implementation)     |
| `server/routes/{name}.ts`                        | new                         |
| `desktop/main/repositories/{name}-repository.ts` | new (SQLite implementation) |
| `desktop/main/handlers/{name}-handler.ts`        | new                         |
| `desktop/main/handlers/index.ts`                 | wire repo+service           |
| `desktop/preload/index.ts`                       | add IPC channels            |
| `desktop/renderer/ipc/{name}-service.ts`         | new                         |
| `app/contracts/{name}.contract.ts`               | new                         |
| `app/api/modules/{name}.ts`                      | new                         |
| `app/api/client.ts`                              | 1 line                      |
| `app/context/service-context.tsx`                | 2 lines                     |
| `app/hooks/queries/use-{name}.ts`                | new                         |
| `app/pages/{module}/{name}-page.tsx`             | new                         |
| `app/route-config.tsx`                           | add route entry             |
| `app/i18n/locales/{lang}/{name}.json`            | new                         |
| `app/i18n/i18n.ts`                               | register namespace          |
| `web/main.tsx`                                   | 1 line                      |
| `desktop/renderer/main.tsx`                      | 1 line                      |
