import type { Result } from "@zapvol/common";

export class ApiError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export type RequestFn = <T>(path: string, options?: RequestInit) => Promise<T>;

export function createRequest(baseURL: string): RequestFn {
  return async <T>(path: string, options?: RequestInit): Promise<T> => {
    const res = await fetch(`${baseURL}${path}`, {
      ...options,
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        ...options?.headers,
      },
    });

    if (!res.ok) {
      throw new ApiError("HTTP_ERROR", `${res.status} ${res.statusText}`);
    }

    const result: Result<T> = await res.json();

    if (!result.success) {
      throw new ApiError(result.error.code, result.error.message);
    }

    return result.data;
  };
}
