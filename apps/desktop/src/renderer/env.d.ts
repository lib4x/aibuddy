/// <reference types="vite/client" />

// The `window.electron` contextBridge surface is declared once, in
// @aibuddy/app's desktop-title-bar.tsx (an imported module whose `declare
// global` reaches both web and desktop). Keeping a second declaration here
// would conflict, so it lives there as the single source of truth.
