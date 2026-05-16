import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";

import { AppProviders, assertClientToolConfigsConsistent, createApiClient, useReactRouterAdapter } from "@zapvol/app";

import App from "./app";
import { createAuthService } from "./services/auth-service";
import { createAgentTransport } from "./transport/agent-transport";

import "./globals.css";

assertClientToolConfigsConsistent();

const api = createApiClient();
const transport = createAgentTransport();
const services = {
  auth: createAuthService(),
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
  upload: api.upload,
  admin: api.admin,
};

function Root() {
  const router = useReactRouterAdapter();

  return (
    <AppProviders platform="web" transport={transport} services={services} router={router}>
      <App />
    </AppProviders>
  );
}

createRoot(document.getElementById("root")!).render(
  <BrowserRouter>
    <Root />
  </BrowserRouter>,
);
