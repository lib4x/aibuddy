---
paths:
  - "apps/server/src/routes/**/*.ts"
  - "packages/app/src/api/**/*.ts"
  - "packages/common/src/schemas/**/*.ts"
---

# API Design Guide

## URL Design (RESTful + RPC hybrid)

**RESTful (CRUD):** plural nouns, HTTP verb expresses action

```
GET    /api/chats              → list
POST   /api/chats              → create
GET    /api/chats/:id          → get
PATCH  /api/chats/:id          → update
DELETE /api/chats/:id          → delete
GET    /api/chats/:id/messages → sub-resource
```

**RPC (non-CRUD):** POST + verb-noun path

```
POST   /api/api-keys/validate
POST   /api/tasks/:id/abort
```

**Rules:** plural nouns, kebab-case, max 2 nesting levels, route files named after resource.

## Response Format

All endpoints return `Result<T>`:

```typescript
// Success
{ "success": true, "data": T }
// Error
{ "success": false, "error": { "code": "NOT_FOUND", "message": "..." } }
```

Use `ok(data)` and `err(code, message)` from `@aibuddy/common`. In server routes, these are handled automatically by
`h()` and `globalErrorHandler`.

## API Client

`createApiClient(baseURL)` returns namespaced modules: `api.chat.listChats()`, `api.task.create(data)`

Internal `createRequest(baseURL)` handles fetch, `Result<T>` unwrapping, and error handling. Web uses empty baseURL
(Vite proxy), Desktop passes full server URL.

## Validation Schemas

Zod schemas in `@aibuddy/common/schemas/{domain}.ts`. Shared by server (validation in `h()`) and client (type reuse).
