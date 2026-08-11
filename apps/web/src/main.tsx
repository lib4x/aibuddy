import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";

import {
  AppProviders,
  assertClientToolConfigsConsistent,
  assertToolIconsConsistent,
  createApiClient,
  registerModules,
  useReactRouterAdapter,
} from "@aibuddy/app";
import { ADMIN_MODULE, createAdminApiClient } from "@aibuddy/web-admin";

import App from "./app";
import { createAuthClient } from "./client/auth-client";
import { createAgentTransport } from "./transport/agent-transport";

import "./globals.css";

assertClientToolConfigsConsistent();
assertToolIconsConsistent();

// Admin is a web-only surface — register it before render so the route/nav helpers
// see it. desktop never imports @aibuddy/web-admin, so admin is absent there entirely.
registerModules([ADMIN_MODULE]);

const api = createApiClient();
const adminApi = createAdminApiClient();
const transport = createAgentTransport();
const clients = {
  auth: createAuthClient(),
  agent: api.agent,
  agentPrompt: api.agentPrompt,
  aiText: api.aiText,
  chat: api.chat,
  user: api.user,
  apiKey: api.apiKey,
  browserExtension: api.browserExtension,
  project: api.project,
  schedule: api.schedule,
  task: api.task,
  team: api.team,
  model: api.model,
  mcp: api.mcp,
  skill: api.skill,
  credit: api.credit,
  kanban: api.kanban,
  knowledge: api.knowledge,
  deliverables: api.deliverables,
  upload: api.upload,
  admin: adminApi.admin,
  rbac: adminApi.rbac,
};

function Root() {
  const router = useReactRouterAdapter();

  return (
    <AppProviders platform="web" transport={transport} clients={clients} router={router}>
      <App />
    </AppProviders>
  );
}

createRoot(document.getElementById("root")!).render(
  <BrowserRouter>
    <Root />
  </BrowserRouter>,
);
