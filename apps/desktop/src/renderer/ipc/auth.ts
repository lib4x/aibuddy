import type { User } from "@aibuddy/common";
import type { AuthClient, UserClient } from "@aibuddy/app";

// Desktop is single-user and local-first. Access is gated by the OS account:
// the local DB is encrypted with a key held in the OS keychain (see
// main/security/db-key-vault), decrypted transparently at boot. So app-level
// auth is a no-op that always reports the local user; there is no login screen.
// (A future remote-login layer can sit above this without changing it.)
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

/**
 * The session mirrors the persisted `user_profile` (avatar, name, username) via
 * the loopback user API. Without this, `getSession()` returned a frozen stub, so
 * an uploaded avatar / edited profile written to `user_profile` never showed up
 * in the UI (which reads identity from `useSession()`). Falls back to the static
 * local user if the loopback profile isn't reachable yet.
 */
export function createAuthClient(userApi: UserClient): AuthClient {
  async function currentUser(): Promise<User> {
    try {
      const p = await userApi.getProfile();
      return {
        id: p.id,
        email: p.email,
        username: p.username ?? LOCAL_USER.username,
        name: p.name ?? LOCAL_USER.name,
        avatar: p.avatar,
        isInvited: p.isInvited,
        isVerified: p.isVerified,
        roles: p.roles,
        primaryAuthMethod: p.primaryAuthMethod,
      };
    } catch {
      return LOCAL_USER;
    }
  }

  return {
    async login() {
      return currentUser();
    },
    async register() {
      return currentUser();
    },
    async logout() {
      // No-op: desktop has no session boundary today (OS account is the gate).
    },
    async getSession() {
      return currentUser();
    },
    async forgotPassword() {
      // Desktop: no passcode concept; the OS account is the gate.
    },
    async resetPassword() {
      // Desktop: no passcode concept; the OS account is the gate.
    },
  };
}
