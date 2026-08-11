import type { User } from "@aibuddy/common";
import type { AuthClient } from "@aibuddy/app";

// Desktop is single-user and local-first. The real access gate is the vault
// passcode (see VaultGate + main/security) — by the time the app tree mounts,
// the machine owner has already unlocked. So app-level auth is a no-op that
// always reports the local user; there is no separate login screen.
const LOCAL_USER: User = {
  id: "local-user",
  email: "local@aibuddy.app",
  username: "local",
  name: "You",
  avatar: null,
  isInvited: true,
  isVerified: true,
  roles: [],
  primaryAuthMethod: "credentials",
};

export function createAuthClient(): AuthClient {
  return {
    async login() {
      return LOCAL_USER;
    },
    async register() {
      return LOCAL_USER;
    },
    async logout() {
      // No-op: the vault gate (restart to re-lock) is the real session boundary.
    },
    async getSession() {
      return LOCAL_USER;
    },
    async forgotPassword() {
      // Desktop: passcode is managed by the vault, not here.
    },
    async resetPassword() {
      // Desktop: passcode is managed by the vault, not here.
    },
  };
}
