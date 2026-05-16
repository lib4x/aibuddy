/**
 * Auth token storage (localStorage).
 *
 * 由 better-auth 的 bearer 插件签发 —— 登录响应里 set-auth-token header 携带,
 * 客户端写入后所有后续请求以 Authorization: Bearer <token> 携带。
 *
 * key 沿用既有的 "authToken"(原本就被 prompt-input / complete 等几处读取,
 * 这次补上写入侧后即生效)。
 */

const STORAGE_KEY = "authToken";

export function getAuthToken(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(STORAGE_KEY);
}

export function setAuthToken(token: string): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(STORAGE_KEY, token);
}

export function clearAuthToken(): void {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(STORAGE_KEY);
}
