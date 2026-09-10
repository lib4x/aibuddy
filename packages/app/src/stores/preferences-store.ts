import { create } from "zustand";
import { useShallow } from "zustand/react/shallow";

/**
 * 设备级用户偏好(per-device,localStorage)。**不**同步到服务端 ——
 * 服务端只该管账户级偏好(邮件通知、push 推送等)。
 *
 * 选用单一 versioned bag 存储:
 * - 一个 localStorage key,跨 tab 同步只订阅一个 storage 事件
 * - 未来 schema 演化只管一个 `__v` 版本号即可
 * - 偏好天然成组,一个 settings 页同时读写
 *
 * 调用方走 atomic hook(`useDesktopNotificationPrefs` 等)而不是直接订阅整个 store,
 * 确保子片段无关变化不触发渲染。
 */

// ============================================================================
// Schema
// ============================================================================

const SCHEMA_VERSION = 1;

export interface DesktopNotificationPrefs {
  /** 主开关:即使权限是 granted,关掉这个也不弹原生通知。 */
  enabled: boolean;
  /** 任务自然完成时弹通知。 */
  completed: boolean;
  /** 任务进入 HITL 等待时弹通知。 */
  hitl: boolean;
  /** 任务出错时弹通知。 */
  errored: boolean;
}

interface PreferencesSchemaV1 {
  __v: 1;
  notifications: {
    desktop: DesktopNotificationPrefs;
    /** 用户手动关掉了侧边栏"开启浏览器通知"提示卡 —— 永久不再弹这张卡。 */
    enablePromptDismissed: boolean;
  };
}

const DEFAULT_PREFERENCES: PreferencesSchemaV1 = {
  __v: SCHEMA_VERSION,
  notifications: {
    desktop: {
      enabled: true,
      completed: true,
      hitl: true,
      errored: true,
    },
    enablePromptDismissed: false,
  },
};

// ============================================================================
// localStorage I/O
// ============================================================================

const STORAGE_KEY = "aibuddy:preferences";

function loadPreferences(): PreferencesSchemaV1 {
  if (typeof window === "undefined") return DEFAULT_PREFERENCES;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_PREFERENCES;
    const parsed = JSON.parse(raw) as Partial<PreferencesSchemaV1> | null;
    if (!parsed || typeof parsed !== "object") return DEFAULT_PREFERENCES;

    // 版本迁移:目前只有 v1,任何不识别的版本都退回默认
    if (parsed.__v !== SCHEMA_VERSION) return DEFAULT_PREFERENCES;

    // 字段缺失兜底:浅合并,保证旧版本数据加新字段时有合理默认
    return {
      __v: SCHEMA_VERSION,
      notifications: {
        desktop: {
          ...DEFAULT_PREFERENCES.notifications.desktop,
          ...(parsed.notifications?.desktop ?? {}),
        },
        enablePromptDismissed:
          parsed.notifications?.enablePromptDismissed ?? DEFAULT_PREFERENCES.notifications.enablePromptDismissed,
      },
    };
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

function persistPreferences(prefs: PreferencesSchemaV1): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // quota / 隐私模式 —— 静默,内存里仍生效
  }
}

// ============================================================================
// Store
// ============================================================================

interface PreferencesState extends PreferencesSchemaV1 {
  setDesktopNotification: (key: keyof DesktopNotificationPrefs, value: boolean) => void;
  /** 一次性更新 desktop 通知偏好(用于批量 / 重置)。 */
  updateDesktopNotifications: (patch: Partial<DesktopNotificationPrefs>) => void;
  /** 关掉侧边栏"开启浏览器通知"提示卡,永久不再显示。 */
  dismissNotificationPrompt: () => void;
}

export const usePreferencesStore = create<PreferencesState>((set) => ({
  ...loadPreferences(),

  setDesktopNotification: (key, value) =>
    set((state) => {
      const next: PreferencesSchemaV1 = {
        __v: SCHEMA_VERSION,
        notifications: {
          ...state.notifications,
          desktop: { ...state.notifications.desktop, [key]: value },
        },
      };
      persistPreferences(next);
      return next;
    }),

  updateDesktopNotifications: (patch) =>
    set((state) => {
      const next: PreferencesSchemaV1 = {
        __v: SCHEMA_VERSION,
        notifications: {
          ...state.notifications,
          desktop: { ...state.notifications.desktop, ...patch },
        },
      };
      persistPreferences(next);
      return next;
    }),

  dismissNotificationPrompt: () =>
    set((state) => {
      const next: PreferencesSchemaV1 = {
        __v: SCHEMA_VERSION,
        notifications: { ...state.notifications, enablePromptDismissed: true },
      };
      persistPreferences(next);
      return next;
    }),
}));

// ============================================================================
// 跨 tab 同步 —— storage event 监听别的 tab 写入,本 tab 反映过来
// ============================================================================

if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key !== STORAGE_KEY || e.newValue === null) return;
    try {
      const parsed = JSON.parse(e.newValue) as PreferencesSchemaV1 | null;
      if (parsed?.__v === SCHEMA_VERSION) {
        usePreferencesStore.setState({
          __v: parsed.__v,
          notifications: parsed.notifications,
        });
      }
    } catch {
      // ignore malformed
    }
  });
}

// ============================================================================
// Atomic hooks
// ============================================================================

/** 读取桌面通知偏好(只在该子片段变化时触发渲染)。 */
export const useDesktopNotificationPrefs = (): DesktopNotificationPrefs =>
  usePreferencesStore(useShallow((s) => s.notifications.desktop));

/** 侧边栏"开启浏览器通知"提示卡是否已被用户永久关掉。 */
export const useNotificationPromptDismissed = (): boolean =>
  usePreferencesStore((s) => s.notifications.enablePromptDismissed);

/** 偏好的 setter actions,引用稳定。 */
export const usePreferenceActions = () =>
  usePreferencesStore(
    useShallow((s) => ({
      setDesktopNotification: s.setDesktopNotification,
      updateDesktopNotifications: s.updateDesktopNotifications,
      dismissNotificationPrompt: s.dismissNotificationPrompt,
    })),
  );
