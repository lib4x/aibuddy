import { createRoot } from "react-dom/client";

import { BridgeProvider } from "../../context/bridge-context";
import { createRuntimeBridgeService } from "../../services/bridge-service-runtime";
import App from "./App";

import "../../globals.css";

const service = createRuntimeBridgeService();

createRoot(document.getElementById("root")!).render(
  <BridgeProvider service={service}>
    <App />
  </BridgeProvider>,
);
