import { useTranslation } from "react-i18next";

import { AibuddyLogo } from "@/components/aibuddy-logo";
import { AibuddyWordmark } from "@/components/aibuddy-wordmark";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SaveButton } from "@/components/ui/save-button";
import { Separator } from "@/components/ui/separator";
import githubLogo from "@/assets/logos/github.svg";
import googleLogo from "@/assets/logos/google.svg";
import { useRouter } from "@/context/router-context";
import { useAuthClient } from "@/context/service-context";
import { useLogin } from "@/hooks/use-auth";
import { useTurnstile } from "@/hooks/use-turnstile";

/** Restrict returnUrl to relative paths on this origin to avoid open-redirect abuse. */
function resolveReturnUrl(): string {
  const raw = new URLSearchParams(window.location.search).get("returnUrl");
  if (!raw) return "/tasks";
  const decoded = decodeURIComponent(raw);
  // Must start with `/` but not `//` (protocol-relative) to stay same-origin.
  if (!decoded.startsWith("/") || decoded.startsWith("//")) return "/tasks";
  return decoded;
}

export function LoginPage() {
  const { t } = useTranslation("auth");
  const { navigate, Link } = useRouter();
  const login = useLogin();
  const auth = useAuthClient();
  const turnstile = useTurnstile();

  const handleSubmit = async (formData: FormData) => {
    if (!turnstile.ready) return;
    const email = formData.get("email") as string;
    const password = formData.get("password") as string;
    try {
      await login.mutateAsync({ email, password, captchaToken: turnstile.token });
      navigate(resolveReturnUrl());
    } catch {
      // error available via login.error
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

  return (
    <div className="flex min-h-svh items-center justify-center p-6">
      <div className="w-full max-w-sm space-y-6">
        {/* Brand lockup */}
        <div className="text-center">
          <div className="flex items-center justify-center gap-2">
            <AibuddyLogo className="h-7 w-auto" />
            <AibuddyWordmark className="text-3xl" />
          </div>
        </div>
        <div className="text-center">
          <h1 className="text-2xl font-semibold tracking-tight">{t("loginHeadline", "Welcome back")}</h1>
        </div>

        {/* OAuth */}
        {auth.loginWithOAuth && (
          <>
            <div className="grid grid-cols-2 gap-2">
              <Button
                variant="outline"
                type="button"
                onClick={() => handleOAuth("google")}
                disabled={login.isPending}
                className="h-10"
              >
                <img src={googleLogo} alt="" className="size-4" />
                Google
              </Button>
              <Button
                variant="outline"
                type="button"
                onClick={() => handleOAuth("github")}
                disabled={login.isPending}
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

        {login.error && (
          <div className="bg-destructive/10 text-destructive rounded-md px-3 py-2 text-center text-sm">
            {t("loginFailed")}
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
              disabled={login.isPending}
              autoComplete="email"
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="password">{t("password")}</Label>
              <Link
                to="/forgot-password"
                className="text-muted-foreground hover:text-foreground text-xs transition-colors"
              >
                {t("forgotPassword")}
              </Link>
            </div>
            <Input
              id="password"
              name="password"
              type="password"
              required
              disabled={login.isPending}
              autoComplete="current-password"
            />
          </div>

          {turnstile.widget}
          <SaveButton
            type="submit"
            pending={login.isPending}
            disabled={!turnstile.ready}
            label={t("login")}
            savingLabel={t("loggingIn")}
            className="h-10 w-full"
          />
        </form>

        <p className="text-muted-foreground text-center text-sm">
          {t("noAccount", "Don't have an account?")}{" "}
          <Link to="/signup" className="text-foreground font-medium hover:underline">
            {t("signup")}
          </Link>
        </p>
      </div>
    </div>
  );
}
