import { createRoot } from "react-dom/client";
import { HashRouter } from "react-router-dom";

import { AppProviders, assertClientToolConfigsConsistent, useReactRouterAdapter } from "@zapvol/app";

import App from "./app";
import { createAgentService } from "./ipc/agent";
import { createApiKeyService } from "./ipc/api-key";
import { createAuthService } from "./ipc/auth";
import { createBrowserExtensionService } from "./ipc/browser-extension";
import { createChatService } from "./ipc/chat";
import { createCreditService } from "./ipc/credit";
import { createKanbanService } from "./ipc/kanban";
import { createMcpService } from "./ipc/mcp";
import { createModelService } from "./ipc/model";
import { createProjectService } from "./ipc/project";
import { createScheduleService } from "./ipc/schedule";
import { createSkillService } from "./ipc/skill";
import { createTaskService } from "./ipc/task";
import { createUserService } from "./ipc/user";
import { createAgentTransport } from "./transport/agent-transport";

import "./globals.css";

assertClientToolConfigsConsistent();

const transport = createAgentTransport();
const services = {
  auth: createAuthService(),
  agent: createAgentService(),
  chat: createChatService(),
  user: createUserService(),
  apiKey: createApiKeyService(),
  browserExtension: createBrowserExtensionService(),
  project: createProjectService(),
  schedule: createScheduleService(),
  task: createTaskService(),
  model: createModelService(),
  mcp: createMcpService(),
  skill: createSkillService(),
  credit: createCreditService(),
  kanban: createKanbanService(),
};

function Root() {
  const router = useReactRouterAdapter();

  return (
    <AppProviders platform="desktop" transport={transport} services={services} router={router}>
      <App />
    </AppProviders>
  );
}

createRoot(document.getElementById("root")!).render(
  <HashRouter>
    <Root />
  </HashRouter>,
);
