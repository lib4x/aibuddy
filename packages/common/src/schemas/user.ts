import { z } from "zod";

export const updateProfileSchema = z.object({
  name: z.string().trim().optional(),
  username: z.string().trim().min(3, "Username must be at least 3 characters").optional(),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, "Current password is required"),
  newPassword: z.string().min(8, "New password must be at least 8 characters"),
});

export const updateAvatarSchema = z.object({
  avatar: z.string().min(1, "Avatar URL is required"),
});
