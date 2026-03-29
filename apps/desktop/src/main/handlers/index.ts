import type { BrowserWindow } from "electron";

import type { DesktopDatabase } from "../db";
import { registerAgentHandlers } from "./agent-handler";
import { registerApiKeyHandlers } from "./api-key-handler";
import { registerChatHandlers } from "./chat-handler";
import { registerCreditHandlers } from "./credit-handler";
import { registerMcpHandlers } from "./mcp-handler";
import { registerModelHandlers } from "./model-handler";
import { registerProjectHandlers } from "./project-handler";
import { registerSkillHandlers } from "./skill-handler";
import { registerTaskHandlers } from "./task-handler";
import { registerUserHandlers } from "./user-handler";

export function registerAllHandlers(db: DesktopDatabase, getWindow: () => BrowserWindow | null) {
  registerTaskHandlers(db);
  registerChatHandlers();
  registerApiKeyHandlers(db);
  registerModelHandlers(db);
  registerUserHandlers();
  registerProjectHandlers();
  registerMcpHandlers();
  registerSkillHandlers(db);
  registerCreditHandlers();
  registerAgentHandlers(db, getWindow);
}
