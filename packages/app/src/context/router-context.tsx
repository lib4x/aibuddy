import { createContext, useContext, type AnchorHTMLAttributes, type ComponentType, type ReactNode } from "react";

/**
 * 路由适配器接口
 *
 * 抽象了 React Router (Web BrowserRouter / Desktop HashRouter) 的差异。
 * packages/app 中的所有组件通过此接口消费路由能力，
 * 各端注入各自的实现。
 */
export interface RouterAdapter {
  /** 当前路径 */
  pathname: string;
  /** 导航到指定路径 */
  navigate: (to: string) => void;
  /** 链接组件 */
  Link: ComponentType<AnchorHTMLAttributes<HTMLAnchorElement> & { to: string }>;
}

const RouterContext = createContext<RouterAdapter | null>(null);

export function RouterProvider({ adapter, children }: { adapter: RouterAdapter; children: ReactNode }) {
  return <RouterContext value={adapter}>{children}</RouterContext>;
}

export function useRouter(): RouterAdapter {
  const ctx = useContext(RouterContext);
  if (!ctx) throw new Error("useRouter must be used within RouterProvider");
  return ctx;
}
