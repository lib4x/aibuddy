import { createRoot } from "react-dom/client";

import { BridgeProvider } from "../../context/bridge-context";
import { createRuntimeBridgeService } from "../../services/bridge-service-runtime";
import App from "./App";

import "../../globals.css";

export default defineContentScript({
  // Skip chrome://, about:, file://, and the pairing page itself — nothing useful on non-http(s) surfaces,
  // and no point overlaying our own web app either.
  matches: ["http://*/*", "https://*/*"],
  excludeMatches: ["http://localhost:8000/extension/pair*", "https://app.aibuddy.day/extension/pair*"],
  cssInjectionMode: "ui",
  runAt: "document_idle",
  async main(ctx) {
    console.info("[aibuddy] floating-ball mounted on", window.location.hostname);
    const ui = await createShadowRootUi(ctx, {
      name: "aibuddy-floating-ball",
      position: "inline",
      anchor: "body",
      onMount: (container) => {
        const root = createRoot(container);
        root.render(
          <BridgeProvider service={createRuntimeBridgeService()}>
            <App />
          </BridgeProvider>,
        );
        return root;
      },
      onRemove: (root) => {
        root?.unmount();
      },
    });
    ui.mount();
  },
});
