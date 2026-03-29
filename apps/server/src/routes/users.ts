import { Hono } from "hono";

import { changePasswordSchema, updateAvatarSchema, updateProfileSchema } from "@zapvol/common";

import { h } from "@/lib/h";
import type { AppEnv } from "@/lib/types";
import { db } from "@/db";
import { createUserService } from "@/services/user-service";

const app = new Hono<AppEnv>();
const userService = createUserService(db);

// GET /api/users/me
app.get(
  "/me",
  h({ auth: true }, async ({ user }) => {
    return userService.getMe(user.id);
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

export default app;
