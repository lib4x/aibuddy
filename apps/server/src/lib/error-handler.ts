// globalErrorHandler now lives in @zapvol/http (transport-neutral). Re-exported
// here so `app.onError(globalErrorHandler)` and existing imports are unchanged.
export { globalErrorHandler } from "@zapvol/http";
