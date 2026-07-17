import { createRoot } from "react-dom/client";
import { HashRouter } from "react-router-dom";

import {
  AppProviders,
  assertClientToolConfigsConsistent,
  assertToolIconsConsistent,
  useReactRouterAdapter,
} from "@zapvol/app";

import App from "./app";
import { createAgentClient } from "./ipc/agent";
import { createApiKeyClient } from "./ipc/api-key";
import { createAuthClient } from "./ipc/auth";
import { createBrowserExtensionClient } from "./ipc/browser-extension";
import { createChatClient } from "./ipc/chat";
import { createCreditClient } from "./ipc/credit";
import { createDeliverablesClient } from "./ipc/deliverables";
import { createKanbanClient } from "./ipc/kanban";
import { createMcpClient } from "./ipc/mcp";
import { createModelClient } from "./ipc/model";
import { createProjectClient } from "./ipc/project";
import { createScheduleClient } from "./ipc/schedule";
import { createSkillClient } from "./ipc/skill";
import { createTaskClient } from "./ipc/task";
import { createUserClient } from "./ipc/user";
import { createAgentTransport } from "./transport/agent-transport";

import "./globals.css";

assertClientToolConfigsConsistent();
assertToolIconsConsistent();

const transport = createAgentTransport();
const clients = {
  auth: createAuthClient(),
  agent: createAgentClient(),
  chat: createChatClient(),
  user: createUserClient(),
  apiKey: createApiKeyClient(),
  browserExtension: createBrowserExtensionClient(),
  project: createProjectClient(),
  schedule: createScheduleClient(),
  task: createTaskClient(),
  model: createModelClient(),
  mcp: createMcpClient(),
  skill: createSkillClient(),
  credit: createCreditClient(),
  kanban: createKanbanClient(),
  deliverables: createDeliverablesClient(),
};

function Root() {
  const router = useReactRouterAdapter();

  return (
    <AppProviders platform="desktop" transport={transport} clients={clients} router={router}>
      <App />
    </AppProviders>
  );
}

createRoot(document.getElementById("root")!).render(
  <HashRouter>
    <Root />
  </HashRouter>,
);
