# Desktop Release Runbook

How to build, sign, and ship the Aibuddy desktop app. Distribution target is
**internal Stage-2** (GitHub Releases + auto-update), not the app stores.

## Key numbers

| Thing              | Value                                                        |
| ------------------ | ------------------------------------------------------------ |
| Packager           | electron-builder ^25                                         |
| Updater            | electron-updater ^6 (GitHub provider)                        |
| Release tag        | `desktop-v*` (distinct from server's `v*`)                   |
| Targets            | Windows NSIS · macOS dmg (arm64 + x64) · Linux AppImage      |
| Native module      | better-sqlite3-multiple-ciphers (rebuilt per-Electron via `electron-rebuild` in postinstall) |
| Output dir         | `apps/desktop/release/`                                      |

## Local build (no signing, no publish)

```bash
# Fast smoke test — unpacked app dir, no installer:
pnpm --filter @aibuddy/desktop package:dir
# Full installer for the current OS (writes to apps/desktop/release/):
pnpm --filter @aibuddy/desktop package
```

`package:dir` is the quickest way to confirm the bundle boots and the
better-sqlite3-multiple-ciphers native module loads inside a packaged Electron.
Run the produced binary from `apps/desktop/release/*-unpacked/` (or the mounted
dmg).

The `package*` / `release` scripts run `pnpm -w run build:desktop` (turbo) first,
**not** a bare `electron-vite build`. That matters: the main bundle externalizes
the `@aibuddy/*` leaf packages (ai, memory, tool, skill, knowledge, compaction,
sandbox, workbench, errors, logger) — they are `require()`d at runtime from their
built `dist`, which is gitignored. Turbo builds those deps before electron-builder
packs them; a bare `electron-vite build` would ship an app that crashes on launch
with "Cannot find module '@aibuddy/ai'".

## Cutting a release

Releases are built and published by CI (`.github/workflows/desktop-release.yml`)
on a version tag:

```bash
# bump apps/desktop/package.json "version" first, commit, then:
git tag desktop-v0.1.0
git push origin desktop-v0.1.0
```

CI fans out over macOS/Windows/Linux, runs `pnpm --filter @aibuddy/desktop
release` (which is `electron-vite build && electron-builder --publish always`),
and uploads the installers plus `latest.yml` / `latest-mac.yml` /
`latest-linux.yml` to that tag's GitHub Release. Shipped clients read those YAML
manifests to auto-update.

## Signing & notarization (blocked on certs)

Until certs exist, CI still builds and publishes — output is just **unsigned**,
which is acceptable for internal distribution (users click through SmartScreen /
right-click-Open on first launch). To remove those prompts, add the secrets
below (Settings → Secrets and variables → Actions). No workflow edits needed;
the env wiring already reads them.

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

## pnpm packaging caveat

electron-builder ^25 understands pnpm's symlinked `node_modules`. If a packaged
build ever fails to resolve a runtime dependency, the fix is to ensure the
externalized deps are hoisted for the desktop package — either build in CI
(clean install, which is what the workflow does) or add a local `.npmrc` with
`node-linker=hoisted` scoped to this app. Do **not** hoist the whole monorepo.

Only genuinely native modules must stay external + unpacked (see `asarUnpack`
in `electron-builder.yml`): the encrypted-DB driver `better-sqlite3-multiple-ciphers`
(and its base `better-sqlite3`, pulled in transitively). Everything else is pure
JS — bundled into `out/` by electron-vite, or `require()`d from a leaf package's
built `dist` (see the build-first note above).

**`npmRebuild: false`** is set in `electron-builder.yml`. electron-builder's own
rebuild step walks the *shared* pnpm store and dies on dangling cross-platform
optional deps that belong to unrelated workspace packages (e.g.
`@cloudflare/workerd-darwin-64` via apps/web's `wrangler` — not a desktop dep).
The only native module we ship is already rebuilt for Electron by the package's
`postinstall` (`electron-rebuild -w better-sqlite3-multiple-ciphers`), so the
builder's rebuild is redundant as well as fragile.

## Verify a build

1. Install the produced artifact on a clean machine / VM.
2. App launches, creates `aibuddy.db` under the OS userData path.
3. Add an API key → run a task → confirm local agent execution + streaming.
4. (After a second release exists) confirm the running app detects and installs
   the update on next quit.
