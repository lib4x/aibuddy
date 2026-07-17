import { useTranslation } from "react-i18next";

import { MiraptorWordmark } from "@/components/miraptor-wordmark";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { ZapvolLogo } from "@/components/zapvol-logo";
import githubLogo from "@/assets/logos/github.svg";
import googleLogo from "@/assets/logos/google.svg";
import { useRouter } from "@/context/router-context";
import { useAuthClient } from "@/context/service-context";
import { useLogin } from "@/hooks/use-auth";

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

  const handleSubmit = async (formData: FormData) => {
    const email = formData.get("email") as string;
    const password = formData.get("password") as string;
    try {
      await login.mutateAsync({ email, password });
      navigate(resolveReturnUrl());
    } catch {
      // error available via login.error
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
        {/* Brand lockup — logo + wordmark + tagline. */}
        <div className="space-y-1.5 text-center">
          <div className="flex items-center justify-center gap-2">
            <ZapvolLogo className="h-7 w-auto" />
            <MiraptorWordmark className="text-2xl" />
          </div>
          <p className="text-muted-foreground text-sm">{t("brand.tagline")}</p>
        </div>
        <div className="space-y-2 text-center">
          <h1 className="text-2xl font-semibold tracking-tight">{t("loginHeadline", "Welcome back")}</h1>
          <p className="text-muted-foreground text-sm">{t("loginDescription", "Enter your credentials to sign in")}</p>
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
            {t("invalidCredentials")}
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

          <Button type="submit" disabled={login.isPending} className="h-10 w-full">
            {login.isPending ? t("loggingIn") : t("login")}
          </Button>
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
