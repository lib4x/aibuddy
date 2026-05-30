import { Hono } from "hono";
import { z } from "zod";

import { changePasswordSchema, updateAvatarSchema, updateProfileSchema } from "@zapvol/common";
import { createUserService } from "@zapvol/backend";

import { h } from "@/lib/h";
import { createLogger } from "@/lib/logger";
import type { AppEnv } from "@/lib/types";
import { db } from "@/db";
import { createUserRepository } from "@/repositories/user-repository";

const app = new Hono<AppEnv>();
const userService = createUserService(createUserRepository(db), createLogger("user"));

// GET /api/users/me
app.get(
  "/me",
  h({ auth: true }, async ({ user }) => {
    return userService.getProfile(user.id);
  }),
);

// PATCH /api/users/me/profile
app.patch(
  "/me/profile",
  h({ auth: true, body: updateProfileSchema }, async ({ user, body }) => {
    return userService.updateProfile(user.id, body);
  }),
);

// PATCH /api/users/me/password
app.patch(
  "/me/password",
  h({ auth: true, body: changePasswordSchema }, async ({ user, body }) => {
    return userService.changePassword(user.id, body);
  }),
);

// PATCH /api/users/me/avatar
app.patch(
  "/me/avatar",
  h({ auth: true, body: updateAvatarSchema }, async ({ user, body }) => {
    return userService.updateAvatar(user.id, body.avatar);
  }),
);

// GET /api/users/search?q=xxx — invite-candidate lookup; returns up to 20 matches,
// excludes the caller. Empty query (< 2 chars) returns [].
app.get(
  "/search",
  h({ auth: true, query: z.object({ q: z.string().optional() }) }, async ({ user, validQuery }) => {
    return userService.searchUsers(user.id, validQuery.q ?? "");
  }),
);

export default app;
