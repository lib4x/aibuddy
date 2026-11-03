import type { User } from "@aibuddy/common";

export interface AuthClient {
  getTurnstileConfig?(): Promise<{ siteKey: string | null }>;
  login(credentials: { email: string; password: string; captchaToken?: string }): Promise<User>;
  register(data: {
    email: string;
    password: string;
    username?: string;
    name?: string;
    captchaToken?: string;
  }): Promise<User>;
  logout(): Promise<void>;
  getSession(): Promise<User | null>;
  forgotPassword(email: string): Promise<void>;
  resetPassword(token: string, password: string): Promise<void>;
  loginWithOAuth?(provider: "google" | "github"): Promise<void>;
}
