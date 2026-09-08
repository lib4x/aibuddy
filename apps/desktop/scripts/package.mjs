// Package the desktop app for distribution.
//
// Why this script exists (and we don't just call `electron-builder` directly):
// this is a pnpm workspace. Every runtime dep in apps/desktop/node_modules is a
// symlink whose target lives OUTSIDE apps/desktop — @aibuddy/* point into
// ../../packages/*, third-party deps point into the root ../../node_modules/.pnpm
// store. electron-builder's asar packer computes each shipped file's path relative
// to the app dir and hard-fails the moment one escapes it:
//
//     ⨯ packages\ai\dist\index.js must be under ...\apps\desktop\   failedTask=build
//
// There is no per-file exclusion that fixes this — every shipped node_modules file
// escapes. The pnpm-native cure is `pnpm deploy`: it produces a self-contained copy
// of the app whose node_modules is real and whose symlinks all resolve INSIDE the
// deploy dir. We then run electron-builder against that copy, so every path is under
// the app dir and the packer is happy.
//
// Usage:  node scripts/package.mjs [electron-builder args...]
//   node scripts/package.mjs --dir      # unpacked app dir (fast, no installer)
//   node scripts/package.mjs --win      # NSIS installer (single Aibuddy-<v>-setup.exe)
//   node scripts/package.mjs --win --publish always
//
// Assumes the workspace build already ran (the package.json scripts chain
// `pnpm -w run build:desktop` before this — turbo builds every workspace dep's
// dist AND apps/desktop/out, both of which the deploy copies).

import { execFileSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const isWin = process.platform === "win32";
const here = dirname(fileURLToPath(import.meta.url));
const appDir = resolve(here, ".."); // apps/desktop
const repoRoot = resolve(appDir, "../.."); // monorepo root
const stageDir = join(repoRoot, ".desktop-package-stage"); // deploy target (gitignored)
// Final artifacts land here. Overridable via PACKAGE_OUTPUT_DIR — handy on Windows
// when a prior build's app.asar is still memory-mapped (AV/indexer) and release/
// can't be cleared; point at a fresh dir to sidestep the lock.
const outputDir = process.env.PACKAGE_OUTPUT_DIR
  ? resolve(process.env.PACKAGE_OUTPUT_DIR)
  : join(appDir, "release");

// electron is a devDep, so `--prod` deploy strips it. electron-builder then can't
// read the electron version from node_modules and refuses a range ("^41.2.0") — so
// resolve the exact installed version here and pass it in explicitly.
const electronVersion = createRequire(join(appDir, "package.json"))("electron/package.json").version;

const run = (cmd, args, cwd, extraEnv) =>
  execFileSync(cmd, args, { cwd, stdio: "inherit", shell: isWin, env: { ...process.env, ...extraEnv } });

// 1. Clean previous artifacts + stage (also stops the old ~300MB release/ from
//    being copied into the deploy).
rmSync(outputDir, { recursive: true, force: true });
rmSync(stageDir, { recursive: true, force: true });

// 2. Deploy → a real, self-contained node_modules with all symlinks internal.
//    --ignore-scripts: the deployed app's own postinstall runs `electron-rebuild`,
//    a devDep absent under --production, so it would crash the deploy. The native
//    addon it would have built is instead copied in by step 2b below.
//    CI=true: `pnpm deploy` runs `install --production` internally, which pnpm 11
//    blocks non-interactively ("confirmModulesPurge") unless it thinks it's in CI.
console.log("• pnpm deploy → self-contained app copy");
run(
  "pnpm",
  ["--filter=@aibuddy/desktop", "deploy", "--prod", "--legacy", "--ignore-scripts", stageDir],
  repoRoot,
  { CI: "true" },
);

// 2b. The stage was deployed with --ignore-scripts, so the native better-sqlite3
//     addon wasn't (re)built there. Copy the Electron-ABI better_sqlite3.node the repo
//     already built (via its own electron-rebuild postinstall) into the staged pnpm
//     store. The `better-sqlite3` alias and `better-sqlite3-multiple-ciphers` both
//     resolve to this one .pnpm entry, so a single copy serves both.
console.log("• copy prebuilt native better_sqlite3.node into stage");
copyPrebuiltNativeAddon();

// 3. Official/system skills live at the repo root (not a desktop dependency), so the
//    deploy doesn't bring them. Copy them into the staged app; electron-builder.yml's
//    `extraResources: from: skills` picks them up from there.
console.log("• copy skills into staged app");
cpSync(join(repoRoot, "skills"), join(stageDir, "skills"), { recursive: true });

// 4. Pack from the staged copy; artifacts back into apps/desktop/release.
console.log("• electron-builder");
const ebBin = join(appDir, "node_modules", ".bin", isWin ? "electron-builder.cmd" : "electron-builder");
run(
  ebBin,
  [
    ...process.argv.slice(2),
    `--config.electronVersion=${electronVersion}`,
    `--config.directories.output=${outputDir}`,
  ],
  stageDir,
  // Unsigned build: don't let electron-builder hunt for a signing certificate.
  { CSC_IDENTITY_AUTO_DISCOVERY: "false" },
);

console.log(`✓ packaged → ${outputDir}`);

// Copy the prebuilt Electron-ABI better_sqlite3.node from the repo's pnpm store into
// the matching entry in the staged store. Both `better-sqlite3` (alias) and
// `better-sqlite3-multiple-ciphers` resolve to this single .pnpm entry.
function copyPrebuiltNativeAddon() {
  const PKG = "better-sqlite3-multiple-ciphers";
  const addonPath = (base) => {
    const pnpmDir = join(base, "node_modules", ".pnpm");
    const entry = readdirSync(pnpmDir).find((d) => d.startsWith(`${PKG}@`));
    if (!entry) throw new Error(`could not find ${PKG}@* under ${pnpmDir}`);
    return join(pnpmDir, entry, "node_modules", PKG, "build", "Release", "better_sqlite3.node");
  };
  const src = addonPath(repoRoot);
  if (!existsSync(src)) {
    throw new Error(
      `prebuilt native addon missing at ${src}\n` +
        `Run \`pnpm install\` first so the repo's electron-rebuild postinstall builds it for Electron.`,
    );
  }
  const dst = addonPath(stageDir);
  mkdirSync(dirname(dst), { recursive: true });
  copyFileSync(src, dst);
  console.log(`  ${src}\n  → ${dst}`);
}
