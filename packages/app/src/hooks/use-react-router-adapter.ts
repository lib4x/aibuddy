import { useMemo } from "react";
import { Link as RouterLink, useLocation, useNavigate } from "react-router-dom";

import type { RouterAdapter } from "@/context/router-context";

/**
 * 将 React Router v7 适配为 RouterAdapter
 *
 * Web 用 BrowserRouter，Desktop 用 HashRouter，
 * 但适配器本身完全相同，因此放在共享包。
 */
export function useReactRouterAdapter(): RouterAdapter {
  const location = useLocation();
  const nav = useNavigate();

  return useMemo(
    () => ({
      pathname: location.pathname,
      navigate: (to: string) => nav(to),
      Link: RouterLink,
    }),
    [location.pathname, nav],
  );
}
