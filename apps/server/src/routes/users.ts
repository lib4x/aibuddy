import { Hono } from "hono";
import { z } from "zod";

import { changePasswordSchema, preferencesSchema, updateAvatarSchema, updateProfileSchema } from "@zapvol/common";
import { createPreferenceService, createUserService } from "@zapvol/backend";

import { h } from "@/lib/h";
import { createLogger } from "@/lib/logger";
import type { AppEnv } from "@/lib/types";
import { db } from "@/db";
import { createPreferenceRepository } from "@/repositories/preference-repository";
import { createUserRepository } from "@/repositories/user-repository";

const app = new Hono<AppEnv>();
const userService = createUserService(createUserRepository(db), createLogger("user"));
const preferenceService = createPreferenceService(createPreferenceRepository(db));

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

// GET /api/users/me/preferences — the user's global default preference (latest), null if unset
app.get(
  "/me/preferences",
  h({ auth: true }, async ({ user }) => {
    return preferenceService.findGlobalDefault(user.id);
  }),
);

// PUT /api/users/me/preferences — append a new global default revision
app.put(
  "/me/preferences",
  h({ auth: true, body: preferencesSchema }, async ({ user, body }) => {
    await preferenceService.saveGlobalDefault(user.id, body);
    return { ok: true };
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
