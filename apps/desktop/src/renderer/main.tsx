import { createRoot } from "react-dom/client";
import { HashRouter } from "react-router-dom";

import {
  AppProviders,
  assertClientToolConfigsConsistent,
  assertToolIconsConsistent,
  createApiClient,
  useReactRouterAdapter,
} from "@aibuddy/app";

import App from "./app";
import { VaultGate } from "./vault-gate";
import { createAgentClient } from "./ipc/agent";
import { createAuthClient } from "./ipc/auth";
import { createBrowserExtensionClient } from "./ipc/browser-extension";
import { createChatClient } from "./ipc/chat";
import { createDeliverablesClient } from "./ipc/deliverables";
import { createMcpClient } from "./ipc/mcp";
import { createModelClient } from "./ipc/model";
import { createTaskClient } from "./ipc/task";
import { createUserClient } from "./ipc/user";
import { createAgentTransport } from "./transport/agent-transport";

import "./globals.css";

assertClientToolConfigsConsistent();
assertToolIconsConsistent();

// In-process HTTP layer on loopback (Stage 5). The renderer cuts over from IPC
// to `createApiClient` one domain at a time (Stage 6); each cut-over domain uses
// the same HTTP client + contract the web renderer uses. TODO: share the port as
// a constant with the main process; hard-coded for the pilot.
const api = createApiClient("http://localhost:8003");

const transport = createAgentTransport();
const clients = {
  auth: createAuthClient(),
  agent: createAgentClient(),
  chat: createChatClient(),
  user: createUserClient(),
  browserExtension: createBrowserExtensionClient(),
  task: createTaskClient(),
  model: createModelClient(),
  mcp: createMcpClient(),
  deliverables: createDeliverablesClient(),
  // Served by the loopback HTTP layer (createApp) instead of IPC — pure-CRUD
  // domains whose routes are mounted on the desktop app. Streaming (task/agent/
  // chat), preference-bearing (user), admin-gated (agent listAll), and
  // desktop-unmounted (mcp/model/deliverables) domains stay on IPC for now.
  project: api.project,
  apiKey: api.apiKey,
  credit: api.credit,
  kanban: api.kanban,
  skill: api.skill,
  schedule: api.schedule,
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
    <VaultGate>
      <Root />
    </VaultGate>
  </HashRouter>,
);
