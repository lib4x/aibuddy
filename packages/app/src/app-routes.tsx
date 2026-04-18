import { Navigate, Route, Routes } from "react-router-dom";

import { AuthGuard } from "@/components/auth-guard";
import { GhostGuard } from "@/components/ghost-guard";
import { usePlatform } from "@/context/platform-context";
import { MainLayout } from "@/layouts/main-layout";
import { ForgotPasswordPage } from "@/pages/auth/forgot-password-page";
import { LoginPage } from "@/pages/auth/login-page";
import { ResetPasswordPage } from "@/pages/auth/reset-password-page";
import { SignupPage } from "@/pages/auth/signup-page";
import { ErrorPage } from "@/pages/error/error-page";
import { NotFoundPage } from "@/pages/error/not-found-page";
import { ExtensionPairPage } from "@/pages/extension/pair-page";
import { getVisibleModules, isPlatformVisible } from "@/route-config";

/**
 * Shared route definitions.
 *
 * Public routes wrapped in GhostGuard (redirects to /tasks if already logged in).
 * Protected routes auto-generated from MODULE_CONFIG, filtered by platform.
 */
export function AppRoutes() {
  const platform = usePlatform();
  const modules = getVisibleModules(platform);

  return (
    <Routes>
      {/* Error boundary — catches runtime errors in any route */}
      <Route errorElement={<ErrorPage />}>
        {/* Public — Auth (GhostGuard redirects away if already logged in) */}
        <Route
          path="/login"
          element={
            <GhostGuard>
              <LoginPage />
            </GhostGuard>
          }
        />
        <Route
          path="/signup"
          element={
            <GhostGuard>
              <SignupPage />
            </GhostGuard>
          }
        />
        <Route
          path="/forgot-password"
          element={
            <GhostGuard>
              <ForgotPasswordPage />
            </GhostGuard>
          }
        />
        <Route
          path="/reset-password"
          element={
            <GhostGuard>
              <ResetPasswordPage />
            </GhostGuard>
          }
        />

        {/* Extension pairing — chrome-origin handoff page, no sidebar chrome */}
        <Route
          path="/extension/pair"
          element={
            <AuthGuard>
              <ExtensionPairPage />
            </AuthGuard>
          }
        />

        {/* Protected — auto-generated from MODULE_CONFIG */}
        <Route element={<MainLayout />}>
          <Route path="/" element={<Navigate to="/tasks" replace />} />

          {modules.flatMap((m) =>
            m.routes
              .filter((r) => isPlatformVisible(r.platform, platform))
              .map((r) => <Route key={r.path} path={r.path} element={r.element} />),
          )}

          {/* 404 — catch-all inside MainLayout so nav stays visible */}
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Route>
      {/* end errorElement wrapper */}
    </Routes>
  );
}
