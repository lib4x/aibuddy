import { createRoot } from "react-dom/client";
import { HashRouter } from "react-router-dom";

import { AppProviders, useReactRouterAdapter } from "@zapvol/app";

import App from "./app";
import { createDesktopApiKeyService } from "./services/desktop-api-key-service";
import { createDesktopAuthService } from "./services/desktop-auth-service";
import { createDesktopChatService } from "./services/desktop-chat-service";
import { createDesktopCreditService } from "./services/desktop-credit-service";
import { createDesktopMcpService } from "./services/desktop-mcp-service";
import { createDesktopModelService } from "./services/desktop-model-service";
import { createDesktopProjectService } from "./services/desktop-project-service";
import { createDesktopSkillService } from "./services/desktop-skill-service";
import { createDesktopTaskService } from "./services/desktop-task-service";
import { createDesktopUserService } from "./services/desktop-user-service";
import { createDesktopAgentTransport } from "./transport/desktop-agent-transport";

import "./globals.css";

const transport = createDesktopAgentTransport();
const services = {
  auth: createDesktopAuthService(),
  chat: createDesktopChatService(),
  user: createDesktopUserService(),
  apiKey: createDesktopApiKeyService(),
  project: createDesktopProjectService(),
  task: createDesktopTaskService(),
  model: createDesktopModelService(),
  mcp: createDesktopMcpService(),
  skill: createDesktopSkillService(),
  credit: createDesktopCreditService(),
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
