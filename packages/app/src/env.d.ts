/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly ZAPVOL_APP_URL: string;
  readonly ZAPVOL_ASSETS_URL: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

declare module "*.svg" {
  const src: string;
  export default src;
}
