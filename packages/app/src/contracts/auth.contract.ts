import type { User } from "@zapvol/common";

export interface AuthService {
  login(credentials: { email: string; password: string }): Promise<User>;
  register(data: { email: string; password: string; username?: string; name?: string }): Promise<User>;
  logout(): Promise<void>;
  getSession(): Promise<User | null>;
  forgotPassword(email: string): Promise<void>;
  resetPassword(token: string, password: string): Promise<void>;
  loginWithOAuth?(provider: "google" | "github"): Promise<void>;
}
