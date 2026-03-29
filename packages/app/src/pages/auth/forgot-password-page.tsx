import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useRouter } from "@/context/router-context";
import { useForgotPassword } from "@/hooks/use-auth";

export function ForgotPasswordPage() {
  const { t } = useTranslation("auth");
  const { Link } = useRouter();
  const forgotPassword = useForgotPassword();
  const [isSubmitted, setIsSubmitted] = useState(false);
  const [submittedEmail, setSubmittedEmail] = useState("");

  const handleSubmit = async (formData: FormData) => {
    const email = formData.get("email") as string;
    try {
      await forgotPassword.mutateAsync(email);
      setSubmittedEmail(email);
      setIsSubmitted(true);
    } catch {
      // error available via forgotPassword.error
    }
  };

  return (
    <div className="flex min-h-svh items-center justify-center p-6">
      <div className="w-full max-w-sm space-y-6">
        {isSubmitted ? (
          <div className="space-y-4 text-center">
            <h1 className="text-2xl font-semibold tracking-tight">{t("checkEmail", "Check your email")}</h1>
            <p className="text-muted-foreground text-sm">
              {t("resetEmailSent", "If an account exists for {{email}}, you will receive a password reset link.", {
                email: submittedEmail,
              })}
            </p>
            <Link to="/login" className="text-foreground inline-block text-sm font-medium hover:underline">
              {t("backToLogin", "Back to login")}
            </Link>
          </div>
        ) : (
          <>
            <div className="space-y-2 text-center">
              <h1 className="text-2xl font-semibold tracking-tight">{t("forgotPasswordTitle", "Forgot password")}</h1>
              <p className="text-muted-foreground text-sm">
                {t("forgotPasswordDescription", "Enter your email and we'll send you a reset link")}
              </p>
            </div>

            {forgotPassword.error && (
              <div className="bg-destructive/10 text-destructive rounded-md px-3 py-2 text-center text-sm">
                {t("forgotPasswordFailed", "Failed to send reset email")}
              </div>
            )}

            <form action={handleSubmit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="email">{t("email")}</Label>
                <Input
                  id="email"
                  name="email"
                  type="email"
                  placeholder="name@example.com"
                  required
                  autoComplete="email"
                />
              </div>

              <Button type="submit" className="h-10 w-full" disabled={forgotPassword.isPending}>
                {forgotPassword.isPending ? t("sending", "Sending...") : t("sendResetLink", "Send reset link")}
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
