// RequestContext (ALS) now lives in @zapvol/http so the package's h()/middleware
// and the server share ONE AsyncLocalStorage instance. Re-exported here so
// existing `@/lib/request-context` imports (logger, middleware) are unchanged.
export { RequestContext, type RequestContextData } from "@zapvol/http";
