import i18next from "i18next";
import { initReactI18next } from "react-i18next";

import enAdmin from "./locales/en/admin.json";
import enAuth from "./locales/en/auth.json";
import enCareer from "./locales/en/career.json";
import enChat from "./locales/en/chat.json";
import enCommon from "./locales/en/common.json";
import enDeliverables from "./locales/en/deliverables.json";
import enEvaluation from "./locales/en/evaluation.json";
import enJob from "./locales/en/job.json";
import enKnowledge from "./locales/en/knowledge.json";
import enMemory from "./locales/en/memory.json";
import enMenu from "./locales/en/menu.json";
import enModel from "./locales/en/model.json";
import enRbac from "./locales/en/rbac.json";
import enSchedule from "./locales/en/schedule.json";
import enSettings from "./locales/en/settings.json";
import enStudio from "./locales/en/studio.json";
import enTask from "./locales/en/task.json";
import enTeam from "./locales/en/team.json";
import enTheme from "./locales/en/theme.json";
import enToolkit from "./locales/en/toolkit.json";
import enTools from "./locales/en/tools.json";
import enWorkbench from "./locales/en/workbench.json";
import zhAdmin from "./locales/zh/admin.json";
import zhAuth from "./locales/zh/auth.json";
import zhCareer from "./locales/zh/career.json";
import zhChat from "./locales/zh/chat.json";
import zhCommon from "./locales/zh/common.json";
import zhDeliverables from "./locales/zh/deliverables.json";
import zhEvaluation from "./locales/zh/evaluation.json";
import zhJob from "./locales/zh/job.json";
import zhKnowledge from "./locales/zh/knowledge.json";
import zhMemory from "./locales/zh/memory.json";
import zhMenu from "./locales/zh/menu.json";
import zhModel from "./locales/zh/model.json";
import zhRbac from "./locales/zh/rbac.json";
import zhSchedule from "./locales/zh/schedule.json";
import zhSettings from "./locales/zh/settings.json";
import zhStudio from "./locales/zh/studio.json";
import zhTask from "./locales/zh/task.json";
import zhTeam from "./locales/zh/team.json";
import zhTheme from "./locales/zh/theme.json";
import zhToolkit from "./locales/zh/toolkit.json";
import zhTools from "./locales/zh/tools.json";
import zhWorkbench from "./locales/zh/workbench.json";

export const namespaces = [
  "common",
  "auth",
  "chat",
  "menu",
  "task",
  "team",
  "theme",
  "settings",
  "toolkit",
  "tools",
  "admin",
  "knowledge",
  "memory",
  "deliverables",
  "evaluation",
  "studio",
  "model",
  "schedule",
  "workbench",
  "career",
  "job",
  "rbac",
] as const;

export type Namespace = (typeof namespaces)[number];

const resources = {
  en: {
    common: enCommon,
    auth: enAuth,
    chat: enChat,
    menu: enMenu,
    task: enTask,
    team: enTeam,
    theme: enTheme,
    settings: enSettings,
    toolkit: enToolkit,
    tools: enTools,
    admin: enAdmin,
    knowledge: enKnowledge,
    memory: enMemory,
    deliverables: enDeliverables,
    evaluation: enEvaluation,
    studio: enStudio,
    model: enModel,
    schedule: enSchedule,
    workbench: enWorkbench,
    career: enCareer,
    job: enJob,
    rbac: enRbac,
  },
  zh: {
    common: zhCommon,
    auth: zhAuth,
    chat: zhChat,
    menu: zhMenu,
    task: zhTask,
    team: zhTeam,
    theme: zhTheme,
    settings: zhSettings,
    toolkit: zhToolkit,
    tools: zhTools,
    admin: zhAdmin,
    knowledge: zhKnowledge,
    memory: zhMemory,
    deliverables: zhDeliverables,
    evaluation: zhEvaluation,
    studio: zhStudio,
    model: zhModel,
    schedule: zhSchedule,
    workbench: zhWorkbench,
    career: zhCareer,
    job: zhJob,
    rbac: zhRbac,
  },
} as const;

export type Language = keyof typeof resources;

export const supportedLanguages: { code: Language; label: string }[] = [
  { code: "en", label: "English" },
  { code: "zh", label: "中文" },
];

function detectLanguage(): Language {
  if (typeof navigator === "undefined") return "en";
  const lang = navigator.language.split("-")[0];
  return lang in resources ? (lang as Language) : "en";
}

export function createI18n(lng?: Language) {
  const instance = i18next.createInstance();

  instance.use(initReactI18next).init({
    resources,
    lng: lng ?? detectLanguage(),
    fallbackLng: "en",
    defaultNS: "common",
    ns: namespaces as unknown as string[],
    interpolation: {
      escapeValue: false,
    },
  });

  return instance;
}
