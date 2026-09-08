// Publish the built desktop update-feed artifacts to the Cloudflare R2 bucket that
// backs auto-update (electron-builder.yml → publish: { provider: generic, url }).
//
// electron-updater on each installed app fetches `<publish.url>/latest.yml`, then
// downloads the installer + its .blockmap from the same prefix. So this uploads the
// manifests, installers, and blockmaps that `package.mjs` produced in release/.
//
// Prerequisites (one-time):
//   1. An R2 bucket, made public behind the SAME host as electron-builder.yml
//      publish.url (a Cloudflare custom domain in front of the bucket, or the
//      pub-<hash>.r2.dev dev URL).
//   2. wrangler authenticated — either `wrangler login`, or set
//      CLOUDFLARE_API_TOKEN (+ CLOUDFLARE_ACCOUNT_ID) with R2 write scope.
//   3. env R2_BUCKET = bucket name. Optional R2_PREFIX = key prefix
//      (default "desktop", must match the path segment in publish.url).
//
// Usage:  R2_BUCKET=aibuddy-downloads node scripts/publish-r2.mjs
//
// IMPORTANT: upload the installers/blockmaps FIRST and latest.yml LAST. If a client
// reads latest.yml before the installer it points at is up, its download 404s.
// This script already orders them that way.

import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const isWin = process.platform === "win32";
const appDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const releaseDir = join(appDir, "release");

const bucket = process.env.R2_BUCKET;
const prefix = process.env.R2_PREFIX ?? "desktop";
if (!bucket) throw new Error("Set R2_BUCKET to the target Cloudflare R2 bucket name.");

// Only the files electron-updater consumes. YAML manifests go last (see note above).
const isManifest = (f) => /^latest(-mac|-linux)?\.yml$/i.test(f);
const isPayload = (f) => /\.(exe|blockmap|dmg|zip|AppImage)$/i.test(f);

const all = readdirSync(releaseDir);
const payloads = all.filter(isPayload);
const manifests = all.filter(isManifest);
if (!manifests.length) throw new Error(`No latest*.yml in ${releaseDir} — run \`pnpm package:*\` first.`);

const wrangler = join(appDir, "node_modules", ".bin", isWin ? "wrangler.cmd" : "wrangler");
const putObject = (file) => {
  const key = `${prefix}/${file}`;
  console.log(`• ${file} → r2://${bucket}/${key}`);
  execFileSync(wrangler, ["r2", "object", "put", `${bucket}/${key}`, `--file=${join(releaseDir, file)}`, "--remote"], {
    stdio: "inherit",
    shell: isWin,
  });
};

for (const f of payloads) putObject(f); // installers + blockmaps first
for (const f of manifests) putObject(f); // manifests last
console.log(`✓ published ${payloads.length + manifests.length} files to r2://${bucket}/${prefix}/`);
