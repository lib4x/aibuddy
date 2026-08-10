// globalErrorHandler now lives in @aibuddy/http (transport-neutral). Re-exported
// here so `app.onError(globalErrorHandler)` and existing imports are unchanged.
export { globalErrorHandler } from "@aibuddy/http";
