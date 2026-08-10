/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly AIBUDDY_APP_URL: string;
  readonly AIBUDDY_ASSETS_URL: string;
  /** Opt-in switch: route task streams over the shared WebSocket instead of HTTP/SSE. */
  readonly VITE_TASK_WS_TRANSPORT?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

declare module "*.svg" {
  const src: string;
  export default src;
}
