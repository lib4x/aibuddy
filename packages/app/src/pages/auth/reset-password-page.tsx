import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useRouter } from "@/context/router-context";
import { useResetPassword } from "@/hooks/use-auth";

export function ResetPasswordPage() {
  const { t } = useTranslation("auth");
  const { navigate, Link } = useRouter();
  const resetPassword = useResetPassword();
  const [validationError, setValidationError] = useState<string | null>(null);
  const [isSuccess, setIsSuccess] = useState(false);

  const params = new URLSearchParams(window.location.search);
  const token = params.get("token");

  const handleSubmit = async (formData: FormData) => {
    setValidationError(null);
    if (!token) return;

    const password = formData.get("password") as string;
    const confirmPassword = formData.get("confirmPassword") as string;

    if (password.length < 6) {
      setValidationError(t("validation.passwordMin"));
      return;
    }
    if (password !== confirmPassword) {
      setValidationError(t("validation.passwordMismatch"));
      return;
    }

    try {
      await resetPassword.mutateAsync({ token, password });
      setIsSuccess(true);
    } catch {
      // error available via resetPassword.error
    }
  };

  const errorMessage =
    validationError || (resetPassword.error ? t("resetPasswordFailed", "Failed to reset password") : null);

  return (
    <div className="flex min-h-svh items-center justify-center p-6">
      <div className="w-full max-w-sm space-y-6">
        {!token ? (
          <div className="space-y-4 text-center">
            <h1 className="text-2xl font-semibold tracking-tight">{t("invalidResetLink", "Invalid reset link")}</h1>
            <p className="text-muted-foreground text-sm">
              {t("invalidResetLinkDescription", "This password reset link is invalid or has expired.")}
            </p>
            <Link to="/forgot-password" className="text-foreground inline-block text-sm font-medium hover:underline">
              {t("requestNewLink", "Request a new link")}
            </Link>
          </div>
        ) : isSuccess ? (
          <div className="space-y-4 text-center">
            <h1 className="text-2xl font-semibold tracking-tight">{t("passwordReset", "Password reset")}</h1>
            <p className="text-muted-foreground text-sm">
              {t("passwordResetSuccess", "Your password has been reset. Please sign in with your new password.")}
            </p>
            <Button onClick={() => navigate("/login")} className="h-10">
              {t("login")}
            </Button>
          </div>
        ) : (
          <>
            <div className="space-y-2 text-center">
              <h1 className="text-2xl font-semibold tracking-tight">{t("resetPasswordTitle", "Set new password")}</h1>
              <p className="text-muted-foreground text-sm">
                {t("resetPasswordDescription", "Enter your new password, at least 6 characters")}
              </p>
            </div>

            {errorMessage && (
              <div className="bg-destructive/10 text-destructive rounded-md px-3 py-2 text-center text-sm">
                {errorMessage}
              </div>
            )}

            <form action={handleSubmit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="password">{t("newPassword", "New Password")}</Label>
                <Input
                  id="password"
                  name="password"
                  type="password"
                  placeholder={t("passwordPlaceholder", "At least 6 characters")}
                  required
                  autoComplete="new-password"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="confirmPassword">{t("confirmPassword", "Confirm Password")}</Label>
                <Input
                  id="confirmPassword"
                  name="confirmPassword"
                  type="password"
                  required
                  autoComplete="new-password"
                />
              </div>

              <Button type="submit" className="h-10 w-full" disabled={resetPassword.isPending}>
                {resetPassword.isPending ? t("resetting", "Resetting...") : t("resetPassword", "Reset Password")}
              </Button>
            </form>

            <p className="text-muted-foreground text-center text-sm">
              <Link to="/login" className="text-foreground font-medium hover:underline">
                {t("backToLogin", "Back to login")}
              </Link>
            </p>
          </>
        )}
      </div>
    </div>
  );
}
