import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";

import { AppProviders, createApiClient, useReactRouterAdapter } from "@zapvol/app";

import App from "./app";
import { createWebAuthService } from "./services/web-auth-service";
import { createWebAgentTransport } from "./transport/web-agent-transport";

import "./globals.css";

const api = createApiClient();
const transport = createWebAgentTransport();
const services = {
  auth: createWebAuthService(),
  agent: api.agent,
  agentPrompt: api.agentPrompt,
  aiText: api.aiText,
  chat: api.chat,
  user: api.user,
  apiKey: api.apiKey,
  project: api.project,
  task: api.task,
  model: api.model,
  mcp: api.mcp,
  skill: api.skill,
  credit: api.credit,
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
