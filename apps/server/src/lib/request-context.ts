// RequestContext (ALS) now lives in @aibuddy/http so the package's h()/middleware
// and the server share ONE AsyncLocalStorage instance. Re-exported here so
// existing `@/lib/request-context` imports (logger, middleware) are unchanged.
export { RequestContext, type RequestContextData } from "@aibuddy/http";
