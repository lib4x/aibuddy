import { z } from "zod";

export const loginFormSchema = z.object({
  email: z.string().min(1, "auth.validation.emailRequired").email("auth.validation.emailInvalid"),
  password: z.string().min(1, "auth.validation.passwordRequired"),
});
export type LoginFormValues = z.infer<typeof loginFormSchema>;

export const signupFormSchema = z
  .object({
    email: z.string().min(1, "auth.validation.emailRequired").email("auth.validation.emailInvalid"),
    username: z.string().optional(),
    name: z.string().optional(),
    password: z.string().min(6, "auth.validation.passwordMin"),
    confirmPassword: z.string().min(1, "auth.validation.confirmPasswordRequired"),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "auth.validation.passwordMismatch",
    path: ["confirmPassword"],
  });
export type SignupFormValues = z.infer<typeof signupFormSchema>;

export const forgotPasswordFormSchema = z.object({
  email: z.string().min(1, "auth.validation.emailRequired").email("auth.validation.emailInvalid"),
});
export type ForgotPasswordFormValues = z.infer<typeof forgotPasswordFormSchema>;

export const resetPasswordFormSchema = z
  .object({
    token: z.string().min(1),
    password: z.string().min(6, "auth.validation.passwordMin"),
    confirmPassword: z.string().min(1, "auth.validation.confirmPasswordRequired"),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "auth.validation.passwordMismatch",
    path: ["confirmPassword"],
  });
export type ResetPasswordFormValues = z.infer<typeof resetPasswordFormSchema>;
