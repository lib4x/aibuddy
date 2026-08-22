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
import { DesktopSetupGate } from "./desktop-setup-gate";
import { VaultGate } from "./vault-gate";
import { createAgentClient } from "./ipc/agent";
import { createAuthClient } from "./ipc/auth";
import { createChatClient } from "./ipc/chat";
import { createDeliverablesClient } from "./ipc/deliverables";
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
  // Pure IPC — native + streaming domains only. auth: local stub · task +
  // agent:run: streaming (transport stays IPC).
  // getSession reflects the persisted user_profile (avatar/name) via loopback.
  auth: createAuthClient(api.user),
  task: createTaskClient(),

  // Pure loopback HTTP (createApp) — shared route mounted + behaves identically
  // over SQLite. mcp included: desktop injects a real stdio-capable client
  // manager, so /api/mcp-servers mounts and the agent can use user-installed
  // (e.g. chrome-devtools) MCP servers — a desktop-only capability.
  project: api.project,
  apiKey: api.apiKey,
  credit: api.credit,
  skill: api.skill,
  schedule: api.schedule,
  model: api.model,
  mcp: api.mcp,
  knowledge: api.knowledge,

  // Mixed — delegate the covered methods to the loopback client, keep only the
  // genuine desktop gaps local (see each ipc/*.ts):
  //   user  → password no-op · single-user search · inline-dataURL avatar · unpersisted prefs
  //   agent → all CRUD via loopback (local user granted admin); listAllAgents stays IPC (no shared route)
  //   chat  → 6 CRUD via loopback; channels rejected (web-only) · prefs stubbed (no preferenceService)
  //   deliverables → 3 JSON via loopback; rawObjectUrl stays IPC (api module fetches /raw with a relative URL)
  user: createUserClient(api.user),
  agent: createAgentClient(api.agent),
  chat: createChatClient(api.chat),
  deliverables: createDeliverablesClient(api.deliverables),
};

function Root() {
  const router = useReactRouterAdapter();

  return (
    <AppProviders platform="desktop" transport={transport} clients={clients} router={router}>
      <DesktopSetupGate>
        <App />
      </DesktopSetupGate>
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
