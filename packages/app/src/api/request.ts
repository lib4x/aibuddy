import type { Result } from "@aibuddy/common";

import { getAuthToken } from "./auth-token";

export class ApiError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = "ApiError";
  }
}

export type RequestFn = <T>(path: string, options?: RequestInit) => Promise<T>;

export function createRequest(baseURL: string): RequestFn {
  return async <T>(path: string, options?: RequestInit): Promise<T> => {
    const isFormData = options?.body instanceof FormData;
    const token = getAuthToken();
    const res = await fetch(`${baseURL}${path}`, {
      ...options,
      credentials: "include",
      headers: {
        ...(isFormData ? {} : { "Content-Type": "application/json" }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...options?.headers,
      },
    });

    if (!res.ok) {
      // Try to parse structured error from response body
      try {
        const result: Result<T> = await res.json();
        if (!result.success) {
          throw new ApiError(result.error.code, result.error.message);
        }
      } catch (e) {
        if (e instanceof ApiError) throw e;
      }
      throw new ApiError("HTTP_ERROR", `${res.status} ${res.statusText}`);
    }

    const result: Result<T> = await res.json();

    if (!result.success) {
      throw new ApiError(result.error.code, result.error.message);
    }

    return result.data;
  };
}
