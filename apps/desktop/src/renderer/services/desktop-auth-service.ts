import type { User } from "@zapvol/common";
import type { AuthService } from "@zapvol/app";

function makeLocalUser(email: string, name?: string): User {
  return {
    id: "local-user",
    email,
    username: email.split("@")[0],
    name: name || email.split("@")[0],
    avatar: null,
    isInvited: true,
    isVerified: true,
    roles: [],
    primaryAuthMethod: "credentials",
  };
}

export function createDesktopAuthService(): AuthService {
  return {
    async login(credentials) {
      // Desktop: validate locally or via API key
      // TODO: implement proper local auth
      const user = makeLocalUser(credentials.email);
      localStorage.setItem("desktop-session", JSON.stringify(user));
      return user;
    },

    async register(input) {
      const user = makeLocalUser(input.email, input.name);
      localStorage.setItem("desktop-session", JSON.stringify(user));
      return user;
    },

    async logout() {
      localStorage.removeItem("desktop-session");
    },

    async getSession() {
      const stored = localStorage.getItem("desktop-session");
      if (!stored) return null;
      return JSON.parse(stored) as User;
    },

    async forgotPassword() {
      // Desktop: no-op, password is local
    },

    async resetPassword() {
      // Desktop: no-op
    },
  };
}
