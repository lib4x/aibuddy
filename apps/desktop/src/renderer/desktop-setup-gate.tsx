import type { ReactNode } from "react";
import { Loader2, TriangleAlert } from "lucide-react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";

import { useApiKeyList, useUserModelList } from "@aibuddy/app";

// Desktop-only first-run guard. Desktop is BYOK: with no API key + no model there
// is no tier/agent to run, so the work surfaces (tasks, teams, …) would only error.
// Instead of a bespoke wizard, we reuse the real setup surface — /settings/api-keys,
// which already adds+validates keys AND manages per-provider models. This gate just
// (1) redirects the work surfaces there until setup is done, and (2) shows a small
// progressive hint. Rendered INSIDE HashRouter + AppProviders (see renderer/main.tsx),
// so react-router + the api-key/model query hooks are both available.

const zh = navigator.language.toLowerCase().startsWith("zh");
const S = {
  needKey: zh ? "先添加并验证一个 API Key 才能开始。" : "Add and validate an API key to get started.",
  needModel: zh
    ? "就差一步 —— 再添加至少一个模型即可完成设置。"
    : "Almost there — add at least one model to finish setup.",
  openApiKeys: zh ? "去设置" : "Set up",
};

const API_KEYS_PATH = "/settings/api-keys";

export function DesktopSetupGate({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { data: keys, isLoading: keysLoading } = useApiKeyList();
  const { data: models, isLoading: modelsLoading } = useUserModelList();

  if (keysLoading || modelsLoading) {
    return (
      <div className="bg-background text-muted-foreground flex h-screen items-center justify-center">
        <Loader2 className="size-6 animate-spin" />
      </div>
    );
  }

  const hasKey = (keys?.length ?? 0) > 0;
  const hasModel = (models?.length ?? 0) > 0;

  // Fully set up → the app runs normally.
  if (hasKey && hasModel) return <>{children}</>;

  // Not set up yet. Keep the user in Settings (its own sidebar keeps working); bounce
  // every other surface to the API-keys page, where the real setup happens.
  if (!pathname.startsWith("/settings")) return <Navigate to={API_KEYS_PATH} replace />;

  const onApiKeys = pathname.startsWith(API_KEYS_PATH);
  return (
    <>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex justify-center px-4">
        <div className="pointer-events-auto flex items-center gap-3 rounded-full border border-amber-300/70 bg-amber-50 px-4 py-2 text-sm text-amber-900 shadow-lg dark:border-amber-500/30 dark:bg-amber-950/85 dark:text-amber-200">
          <TriangleAlert className="size-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <span>{hasKey ? S.needModel : S.needKey}</span>
          {!onApiKeys && (
            <button
              type="button"
              onClick={() => navigate(API_KEYS_PATH)}
              className="rounded-full bg-amber-600 px-3 py-1 text-xs font-medium text-white transition-colors hover:bg-amber-700"
            >
              {S.openApiKeys}
            </button>
          )}
        </div>
      </div>
    </>
  );
}
