import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SaveButton } from "@/components/ui/save-button";
import { Separator } from "@/components/ui/separator";
import githubLogo from "@/assets/logos/github.svg";
import googleLogo from "@/assets/logos/google.svg";
import { useRouter } from "@/context/router-context";
import { useAuthClient } from "@/context/service-context";
import { useRegister } from "@/hooks/use-auth";
import { useTurnstile } from "@/hooks/use-turnstile";

export function SignupPage() {
  const { t } = useTranslation("auth");
  const { navigate, Link } = useRouter();
  const register = useRegister();
  const auth = useAuthClient();
  const turnstile = useTurnstile();
  const [validationError, setValidationError] = useState<string | null>(null);

  const handleSubmit = async (formData: FormData) => {
    if (!turnstile.ready) return;
    setValidationError(null);
    const email = formData.get("email") as string;
    const password = formData.get("password") as string;
    const confirmPassword = formData.get("confirmPassword") as string;
    const name = (formData.get("name") as string) || undefined;

    if (password.length < 6) {
      setValidationError(t("validation.passwordMin"));
      return;
    }
    if (password !== confirmPassword) {
      setValidationError(t("validation.passwordMismatch"));
      return;
    }

    try {
      await register.mutateAsync({ email, password, name, captchaToken: turnstile.token });
      navigate("/tasks");
    } catch {
      // error available via register.error
    } finally {
      turnstile.reset();
    }
  };

  const handleOAuth = async (provider: "google" | "github") => {
    if (auth.loginWithOAuth) {
      try {
        await auth.loginWithOAuth(provider);
      } catch {
        // handled by service
      }
    }
  };

  const errorMessage = validationError || (register.error ? t("signupFailed", "Registration failed") : null);

  return (
    <div className="flex min-h-svh items-center justify-center p-6">
      <div className="w-full max-w-sm space-y-6">
        <div className="space-y-2 text-center">
          <h1 className="text-2xl font-semibold tracking-tight">{t("signupHeadline", "Create your account")}</h1>
          <p className="text-muted-foreground text-sm">{t("signupDescription", "Get started for free")}</p>
        </div>

        {/* OAuth */}
        {auth.loginWithOAuth && (
          <>
            <div className="grid grid-cols-2 gap-2">
              <Button
                variant="outline"
                type="button"
                onClick={() => handleOAuth("google")}
                disabled={register.isPending}
                className="h-10"
              >
                <img src={googleLogo} alt="" className="size-4" />
                Google
              </Button>
              <Button
                variant="outline"
                type="button"
                onClick={() => handleOAuth("github")}
                disabled={register.isPending}
                className="h-10"
              >
                <img src={githubLogo} alt="" className="size-4" />
                GitHub
              </Button>
            </div>

            <div className="flex items-center gap-3">
              <Separator className="flex-1" />
              <span className="text-muted-foreground text-xs">{t("orContinueWith", "or")}</span>
              <Separator className="flex-1" />
            </div>
          </>
        )}

        {errorMessage && (
          <div className="bg-destructive/10 text-destructive rounded-md px-3 py-2 text-center text-sm">
            {errorMessage}
          </div>
        )}

        <form action={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="name">{t("name", "Name")}</Label>
            <Input
              id="name"
              name="name"
              placeholder={t("namePlaceholder", "Your name")}
              disabled={register.isPending}
              autoComplete="name"
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="email">{t("email")}</Label>
            <Input
              id="email"
              name="email"
              type="email"
              placeholder="name@example.com"
              required
              disabled={register.isPending}
              autoComplete="email"
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="password">{t("password")}</Label>
            <Input
              id="password"
              name="password"
              type="password"
              placeholder={t("passwordPlaceholder", "At least 6 characters")}
              required
              disabled={register.isPending}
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
              disabled={register.isPending}
              autoComplete="new-password"
            />
          </div>

          {turnstile.widget}
          <SaveButton
            type="submit"
            pending={register.isPending}
            disabled={!turnstile.ready}
            label={t("signup")}
            savingLabel={t("signingUp")}
            className="h-10 w-full"
          />
        </form>

        <p className="text-muted-foreground text-center text-sm">
          {t("hasAccount", "Already have an account?")}{" "}
          <Link to="/login" className="text-foreground font-medium hover:underline">
            {t("login")}
          </Link>
        </p>
      </div>
    </div>
  );
}
