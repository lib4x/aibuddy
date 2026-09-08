/**
 * Business error thrown by services.
 * Server: caught by global error handler, converted to HTTP error response.
 * Desktop: caught by IPC handler, forwarded to renderer.
 */
export class AppError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status: number = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }

  static notFound(message: string) {
    return new AppError("NOT_FOUND", message, 404);
  }

  static forbidden(message: string) {
    return new AppError("FORBIDDEN", message, 403);
  }

  static validation(message: string) {
    return new AppError("VALIDATION", message, 400);
  }

  static conflict(message: string) {
    return new AppError("CONFLICT", message, 409);
  }

  /** Credit / quota exhausted — the client should surface an upgrade / "come back tomorrow" prompt. */
  static insufficientCredits(message: string) {
    return new AppError("INSUFFICIENT_CREDITS", message, 402);
  }
}
