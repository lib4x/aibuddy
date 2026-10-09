import React, { createContext, useContext } from "react";

import type { SettingItemId } from "@/layouts/setting-sidebar";
import type { NavModule } from "@/route-config";

/**
 * App 级配置 Context
 *
 * 由各端在 Provider 中注入，控制共享组件的行为差异。
 */
export interface AppConfig {
  /** 隐藏的一级导航模块（如桌面端不显示 admin） */
  excludeModules?: NavModule[];
  /** 隐藏的 Settings 二级菜单项（如桌面端不显示 general/sessions/billing） */
  excludeSettingItems?: SettingItemId[];
}

const AppConfigContext = createContext<AppConfig>({});

export function AppConfigProvider({ config, children }: { config: AppConfig; children: React.ReactNode }) {
  return <AppConfigContext value={config}>{children}</AppConfigContext>;
}

export function useAppConfig() {
  return useContext(AppConfigContext);
}
