# Desktop Release Runbook

How to build, sign, and ship the Aibuddy desktop app. Distribution target is
**internal Stage-2** (GitHub Releases + auto-update), not the app stores.

## Key numbers

| Thing         | Value                                                                    |
| ------------- | ------------------------------------------------------------------------ |
| Packager      | electron-builder ^25                                                     |
| Updater       | electron-updater ^6 · **generic feed → Cloudflare R2** (unsigned)        |
| Release tag   | `desktop-v*` (distinct from server's `v*`)                              |
| Targets       | Windows NSIS · macOS dmg (arm64 + x64) · Linux AppImage                  |
| Native module | better-sqlite3-multiple-ciphers (+ `better-sqlite3` alias, see below)    |
| Build driver  | `scripts/package.mjs` (pnpm-deploy based — **not** bare electron-builder) |
| Output dir    | `apps/desktop/release/` (override with `PACKAGE_OUTPUT_DIR`)             |

## Local build (no signing, no publish)

```bash
# Fast smoke test — unpacked app dir, no installer:
pnpm --filter @aibuddy/desktop package:dir
# Single-file installer for the current OS (writes to apps/desktop/release/):
pnpm --filter @aibuddy/desktop package:win      # or :mac / :linux
```

`package:dir` is the quickest way to confirm the bundle boots and the
better-sqlite3 native module loads inside a packaged Electron. Run the produced
binary from `apps/desktop/release/*-unpacked/` (or the mounted dmg).

> **Windows local builds need Developer Mode ON** (Settings → System → For
> developers → Developer Mode). electron-builder downloads `winCodeSign` and
> extracts macOS dylib **symlinks** from it; creating symlinks on Windows
> requires a privilege that standard, non-elevated sessions lack, so extraction
> fails with `客户端没有所需的特权 / a required privilege is not held`. Developer
> Mode (or an elevated shell) grants it. CI runners already have it.

## How packaging works (`scripts/package.mjs`)

The `package*` / `release` npm scripts are all `pnpm -w run build:desktop && node
scripts/package.mjs [electron-builder args]`. Two phases:

**Phase 1 — `pnpm -w run build:desktop` (turbo).** Builds every workspace dep's
`dist` **and** `apps/desktop/out`. This must run first: the main bundle
externalizes the `@aibuddy/*` leaf packages (ai, memory, tool, skill, knowledge,
compaction, sandbox, workbench, errors, logger) — they are `require()`d at
runtime from their built `dist`, which is gitignored. A bare `electron-vite
build` would ship an app that crashes with "Cannot find module '@aibuddy/ai'".

**Phase 2 — `scripts/package.mjs`.** Does five things, in order:

1. **Clean** `release/` and the staging dir `.desktop-package-stage/`.
2. **`pnpm deploy --prod --legacy --ignore-scripts`** → a self-contained copy of
   the app whose `node_modules` is real and whose internal symlinks resolve
   **inside** the copy. This is the crux — see "Why pnpm deploy" below.
   - `CI=true` — `pnpm deploy` runs `install --production` internally, which pnpm
     11 blocks non-interactively (`confirmModulesPurge`) without it.
   - `--ignore-scripts` — the app's own `postinstall` runs `electron-rebuild`, a
     devDep absent under `--production`; it would crash the deploy. Step 3 covers
     the native addon instead.
3. **Copy the prebuilt native addon.** `better_sqlite3.node` (already built for
   the Electron ABI by the repo's own `electron-rebuild` postinstall on `pnpm
   install`) is copied from the repo's pnpm store into the matching entry in the
   staged store. Both `better-sqlite3` (alias) and `better-sqlite3-multiple-ciphers`
   resolve to that one entry, so a single copy serves both.
4. **Copy `skills/`** from the repo root into the staged app (electron-builder.yml
   picks them up via `extraResources: from: skills`).
5. **Run electron-builder** from the staged copy, passing
   `--config.electronVersion=<exact>` (deploy stripped the electron devDep, so the
   version can't be auto-detected) and `--config.directories.output=<release>`.

### Why pnpm deploy (the "must be under appDir" fix)

This is a pnpm workspace, so every runtime dep in `apps/desktop/node_modules` is
a symlink whose target lives **outside** `apps/desktop/` — `@aibuddy/*` point into
`../../packages/*`, third-party deps into the root `../../node_modules/.pnpm`
store. electron-builder's asar packer computes each shipped file's path relative
to the app dir and hard-fails the moment one escapes it:

```
⨯ packages\ai\dist\index.js must be under ...\apps\desktop\   failedTask=build
```

There is no per-file exclusion that fixes this — every shipped node_modules file
escapes. `pnpm deploy` is the pnpm-native cure: it produces a self-contained tree
whose symlinks all resolve internally, so every path is under the app dir.

(Earlier revisions of this doc claimed "electron-builder understands pnpm's
symlinked node_modules." It does not, for an asar build in this monorepo layout —
hence `package.mjs`.)

### The `better-sqlite3` alias

`apps/desktop/package.json` declares:

```json
"better-sqlite3": "npm:better-sqlite3-multiple-ciphers@^12.8.0"
```

The app opens the DB with the encrypted fork `better-sqlite3-multiple-ciphers`,
but `drizzle-orm/better-sqlite3`'s driver does a top-level `require("better-sqlite3")`
at load time. Unpacked (dev) that resolves via pnpm's symlink tree; **packed into
an asar it does not** — plain `better-sqlite3` was only an auto-installed peer
buried in `.pnpm/`, and that placement doesn't survive packing. The result was a
main-process crash **before any window** (Electron shows a native dialog titled
`Error`). The alias makes `better-sqlite3` a direct, top-level dependency (so it
survives packing) that reuses the same native module — no second binary, and
drizzle gets the encrypted variant it's designed to work with.

### Native module handling

Only genuinely native modules must stay external **and** unpacked from the asar
(a `.node` cannot be `dlopen`'d from inside the archive) — see `asarUnpack` in
`electron-builder.yml`. That's `better-sqlite3-multiple-ciphers` and its
`better-sqlite3` alias. Everything else is pure JS: bundled into `out/` by
electron-vite, or `require()`d from a leaf package's built `dist`.

**`npmRebuild: false`** stays set. With pnpm, electron-builder's own rebuild
shells out to `pnpm install`, which re-triggers the app's `electron-rebuild`
postinstall (absent under `--production`) and dies. Instead, `package.mjs` step 3
copies the Electron-ABI `.node` the repo already built. (Caveat: this copies a
single arch. macOS multi-arch dmgs would need a per-arch rebuild — revisit when
mac distribution is live.)

### Windows: release/ can get AV-locked

Windows Defender memory-maps the freshly built ~590 MB `app.asar`, and that map
can outlive the build — leaving `release/` un-deletable (even rename fails; the
Restart Manager reports no user-mode owner). The next build then fails at the
clean step with `EPERM`. Two ways out:

- Set `PACKAGE_OUTPUT_DIR=apps/desktop/release2` to build to a fresh dir.
- Reboot to drop the kernel handle, then build normally.

`electron.exe`/`Aibuddy.exe` also spawn a `crashpad_handler.exe` that can outlive
a killed app and keep the asar mapped — kill it too if a lock lingers.

## Upgrades (auto-update via Cloudflare R2)

The app self-updates — `updater.ts` runs electron-updater on launch with
`autoDownload` + `autoInstallOnAppQuit`. On each launch a shipped app fetches
`<publish.url>/latest.yml`, and if it names a higher `version` than the installed
one, downloads the installer (delta via `.blockmap`) in the background and installs
it **silently on the next quit**.

**This is why auto-update is the right upgrade path:** because it installs *after*
the app quits, it never hits the NSIS "应用无法关闭 / cannot be closed" prompt.
Handing users a fresh `setup.exe` for every version does (they must close the app
first). So: **first install = manual `setup.exe`; every upgrade after = automatic.**

The feed is **Cloudflare R2** via electron-updater's `generic` provider
(`electron-builder.yml → publish`). The bucket must be public behind the host in
`publish.url`, and must serve `latest.yml` + the installer + `.blockmap`.

### Cutting a release

```bash
# 1. bump apps/desktop/package.json "version" (installed apps only upgrade when
#    latest.yml's version is HIGHER), commit.
# 2. build + upload to R2 in one step (needs R2_BUCKET + wrangler auth — see below):
R2_BUCKET=<bucket> pnpm --filter @aibuddy/desktop release
```

`release` = `build:desktop` → `package.mjs` (build the current OS installer) →
`publish-r2.mjs` (upload `release/{latest.yml,*-setup.exe,*.blockmap}` to R2,
installers first and `latest.yml` last so a client never reads a manifest before
its payload is up). To upload an already-built `release/` without rebuilding:
`R2_BUCKET=<bucket> pnpm --filter @aibuddy/desktop publish:r2`.

> **electron-builder's `--publish` does NOT upload to a generic feed** (generic is
> download-only for the client). That's why upload is a separate wrangler step
> (`publish-r2.mjs`), not `electron-builder --publish always`.

### One-time R2 setup

1. Create an R2 bucket and make it public behind the Cloudflare custom domain
   **`assets.aibuddy.day`** (already set as `publish.url` →
   `https://assets.aibuddy.day/desktop`).
2. Point `electron-builder.yml → publish.url` at `<public-host>/<prefix>` and set
   `R2_PREFIX` (default `desktop`) to that same `<prefix>`.
3. Authenticate wrangler: `wrangler login`, or set `CLOUDFLARE_API_TOKEN`
   (+ `CLOUDFLARE_ACCOUNT_ID`) with R2 write scope.

(The `desktop-v*` tag + `.github/workflows/desktop-release.yml` CI path can drive
the same `release` script once R2 credentials are added as Actions secrets — CI has
the symlink privilege and a clean install, so the Developer-Mode + AV-lock notes
above are local-Windows-only concerns.)

## Signing & notarization (blocked on certs)

Current decision: **ship unsigned.** Auto-update still works — electron-updater
verifies each download against the `sha512` in `latest.yml`, not against a code
signature. Users just click through SmartScreen / right-click-Open on first launch.

> **Caveat if you sign later:** going from unsigned → signed changes the publisher
> identity, and Windows can make already-installed *unsigned* copies reject the
> first *signed* update (they won't auto-upgrade — those users need a one-time
> manual re-install). So if signing is on the roadmap, do it before you have a
> large installed base. To remove the prompts, add the secrets below (Settings →
> Secrets and variables → Actions); no workflow edits needed.

### Windows (Authenticode)

Need a code-signing certificate (`.pfx`). Then:

```bash
base64 -w0 cert.pfx           # → paste as WIN_CSC_LINK
```

- `WIN_CSC_LINK` — base64 of the `.pfx`
- `WIN_CSC_KEY_PASSWORD` — the `.pfx` password

An EV certificate avoids SmartScreen reputation warm-up; an OV cert works but
accrues reputation slowly.

### macOS (Developer ID + notarization)

Need an Apple Developer account and a **Developer ID Application** cert exported
as `.p12`:

```bash
base64 -i cert.p12 | pbcopy    # → paste as MAC_CSC_LINK
```

- `MAC_CSC_LINK` — base64 of the `.p12`
- `MAC_CSC_KEY_PASSWORD` — the `.p12` password
- `APPLE_ID` — Apple account email
- `APPLE_APP_SPECIFIC_PASSWORD` — generate at appleid.apple.com → App-Specific Passwords
- `APPLE_TEAM_ID` — from the Apple Developer membership page

electron-builder notarizes automatically once these are present (hardened
runtime + `build/entitlements.mac.plist` are already configured).

## Verify a build

1. Install the produced artifact on a clean machine / VM.
2. App launches into its UI (window title `aibuddy`, **not** an `Error` dialog)
   and creates `aibuddy.db` under the OS userData path — that confirms the native
   module loaded and `initDatabase()` ran.
3. Add an API key → run a task → confirm local agent execution + streaming.
4. (After a second release exists) confirm the running app detects and installs
   the update on next quit.
