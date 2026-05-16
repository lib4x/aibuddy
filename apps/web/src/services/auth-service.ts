import type { User } from "@zapvol/common";
import type { AuthService } from "@zapvol/app";

import { authClient } from "../lib/auth-client";

function mapUser(u: { id: string; email: string; name: string | null; image?: string | null }): User {
  return {
    id: u.id,
    email: u.email,
    username: null,
    name: u.name,
    avatar: u.image ?? null,
    isInvited: false,
    isVerified: false,
    roles: [],
    primaryAuthMethod: "credentials",
  };
}

export function createAuthService(): AuthService {
  return {
    async login(credentials) {
      const { data, error } = await authClient.signIn.email(credentials);
      if (error || !data) throw new Error(error?.message || "Login failed");
      // signIn 响应没有 set-auth-jwt(jwt 插件 after-hook 只匹配 /get-session)。
      // 必须显式跑一次 getSession 让 JWT 落进 localStorage,否则后续 API 没 Bearer 一律 401。
      await authClient.getSession();
      return mapUser(data.user);
    },

    async register(input) {
      const { data, error } = await authClient.signUp.email({
        email: input.email,
        password: input.password,
        name: input.name || input.email.split("@")[0],
      });
      if (error || !data) throw new Error(error?.message || "Registration failed");
      await authClient.getSession();
      return mapUser(data.user);
    },

    async logout() {
      await authClient.signOut();
    },

    async getSession() {
      const { data } = await authClient.getSession();
      if (!data?.user) return null;
      return mapUser(data.user);
    },

    async forgotPassword(email) {
      const { error } = await authClient.forgetPassword({ email, redirectTo: "/reset-password" });
      if (error) throw new Error(error.message || "Failed to send reset email");
    },

    async resetPassword(token, password) {
      const { error } = await authClient.resetPassword({ newPassword: password, token });
      if (error) throw new Error(error.message || "Failed to reset password");
    },

    async loginWithOAuth(provider) {
      await authClient.signIn.social({ provider, callbackURL: "/tasks" });
    },
  };
}
