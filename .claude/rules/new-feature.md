# Developing a New Feature

Example: adding "API Key Management" feature.

## Phase 1: Data Layer

1. **Types** — `@zapvol/common/src/types/api-key.ts` → export from `types/index.ts`
2. **Schemas** — `@zapvol/common/src/schemas/api-key.ts` → export from `schemas/index.ts`

## Phase 2: Server

3. **Mapper** — `apps/server/src/mappers/api-key-mapper.ts`
4. **Service** — `apps/server/src/services/api-key-service.ts` (`createApiKeyService(db)`)
5. **Route** — `apps/server/src/routes/api-keys.ts` (h() declarations + service calls only)

## Phase 3: Client Contract + API

6. **Contract** — `@zapvol/app/src/contracts/api-key.contract.ts` (export from index.ts)
7. **API Module** — `@zapvol/app/src/api/modules/api-key.ts` (method names MUST match contract)

## Phase 4: Context + Hooks

8. **ServiceProvider** — add to `service-context.tsx` + `useApiKeyService` hook
9. **React Query Hooks** — `@zapvol/app/src/hooks/queries/use-api-key.ts`

## Phase 5: UI

10. **Page** — `@zapvol/app/src/pages/{module}/api-key-page.tsx`
11. **i18n** — `@zapvol/i18n/src/locales/{en,zh}/api-key.json` + register in `i18n.ts`

## Phase 6: Wiring

12. **Route config** — add to `route-config.tsx` module routes array
13. **Services** — add `apiKey: api.apiKey` in `web/main.tsx` / `desktop/main.tsx`

## Files touched

| File                                 | Action                     |
| ------------------------------------ | -------------------------- |
| `common/types/{name}.ts`             | new                        |
| `common/schemas/{name}.ts`           | new (if validation needed) |
| `server/mappers/{name}-mapper.ts`    | new                        |
| `server/services/{name}-service.ts`  | new                        |
| `server/routes/{name}.ts`            | new                        |
| `app/contracts/{name}.contract.ts`   | new                        |
| `app/api/modules/{name}.ts`          | new                        |
| `app/api/client.ts`                  | 1 line                     |
| `app/context/service-context.tsx`    | 2 lines                    |
| `app/hooks/queries/use-{name}.ts`    | new                        |
| `app/pages/{module}/{name}-page.tsx` | new                        |
| `app/route-config.tsx`               | add route entry            |
| `i18n/locales/{lang}/{name}.json`    | new                        |
| `i18n/src/i18n.ts`                   | register namespace         |
| `web/main.tsx` or `desktop/main.tsx` | 1 line                     |
