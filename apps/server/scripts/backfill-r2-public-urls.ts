/**
 * One-off backfill — repair avatar / cover URLs that were stored as **bare R2
 * keys** while `R2_PUBLIC_URL` was unset on the server.
 *
 * Root cause: `createR2Client().upload()` returns `publicUrl ? \`${publicUrl}/${key}\`
 * : key`. With `R2_PUBLIC_URL` empty it returned the bare key (e.g.
 * `files/<uuid>.webp`), which the frontend renders as `<img src="files/…">` and
 * the browser resolves against the app origin (app.aibuddy.day) — even though the
 * real object lives at assets.aibuddy.day. Once R2_PUBLIC_URL is set, NEW uploads
 * are correct; this script fixes the rows already persisted.
 *
 * What it rewrites (a "bare key" = non-null, not http(s)://, not "/…", not
 * "data:", and contains a "/"):
 *   - upload.url                     → base + "/" + upload.path        (authoritative record)
 *   - agent.avatar                   → base + "/" + avatar             (AvatarUploader → /api/upload)
 *   - chat_conversation.avatar       → base + "/" + avatar             (may inherit an agent's bare key)
 *   - system_skill_setting.cover_image_url → base + "/" + cover_image_path (admin setCover)
 *
 * Idempotent — already-absolute (http) values are skipped. Dry-run by default;
 * pass `--apply` to write.
 *
 * Run against production (injects Railway env incl. DATABASE_URL + R2_PUBLIC_URL):
 *   railway run tsx apps/server/scripts/backfill-r2-public-urls.ts          # dry-run
 *   railway run tsx apps/server/scripts/backfill-r2-public-urls.ts --apply  # write
 */
import "dotenv/config";

import { and, eq, isNotNull, notLike, sql } from "drizzle-orm";

import { db } from "../src/db";
import { agent, chatConversation, systemSkillSetting, upload, user } from "../src/db/schemas";

const APPLY = process.argv.includes("--apply");

/** A stored value that is a bare R2 key needing the public host prepended. */
function isBareKey(value: string | null): value is string {
  if (!value) return false;
  if (/^https?:\/\//i.test(value)) return false; // already absolute
  if (value.startsWith("/")) return false; // local /api/upload or bundled /images asset
  if (value.startsWith("data:")) return false; // inline data URI
  return value.includes("/"); // "<prefix>/<uuid>.<ext>"
}

function resolveBase(): string {
  const raw = process.env.R2_PUBLIC_URL?.trim();
  if (!raw || !/^https?:\/\//i.test(raw)) {
    throw new Error(
      `R2_PUBLIC_URL must be an absolute http(s) URL to backfill (got: ${JSON.stringify(raw)}). ` +
        `Set it (e.g. https://assets.aibuddy.day) before running.`,
    );
  }
  return raw.replace(/\/+$/, ""); // strip trailing slash
}

async function diagnose() {
  console.log("=== DIAGNOSE: all avatar/image/cover values ===\n");
  const agents = await db.select({ slug: agent.slug, avatar: agent.avatar }).from(agent);
  console.log(`agent (${agents.length}):`);
  for (const a of agents) if (a.avatar) console.log(`  ${a.slug}: ${a.avatar}`);
  const users = await db.select({ id: user.id, email: user.email, image: user.image }).from(user);
  console.log(`\nuser (${users.length}):`);
  for (const u of users) if (u.image) console.log(`  ${u.email}: ${u.image}`);
  const chats = await db.select({ id: chatConversation.id, avatar: chatConversation.avatar }).from(chatConversation);
  console.log(`\nchat (${chats.length}):`);
  for (const c of chats) if (c.avatar) console.log(`  ${c.id}: ${c.avatar}`);
  const covers = await db
    .select({ name: systemSkillSetting.name, url: systemSkillSetting.coverImageUrl })
    .from(systemSkillSetting);
  console.log(`\nskill covers (${covers.length}):`);
  for (const c of covers) if (c.url) console.log(`  ${c.name}: ${c.url}`);
  process.exit(0);
}

async function main() {
  if (process.argv.includes("--diagnose")) return diagnose();
  const base = resolveBase();
  console.log(`R2 public base: ${base}`);
  console.log(APPLY ? "MODE: APPLY (writing changes)\n" : "MODE: DRY-RUN (no writes; pass --apply to write)\n");

  let total = 0;

  // 1. upload.url — the authoritative record. Broken rows have url === path (bare key) or null.
  const uploads = await db
    .select({ id: upload.id, path: upload.path, url: upload.url })
    .from(upload)
    .where(eq(upload.storageType, "r2"));
  let uploadFixed = 0;
  for (const row of uploads) {
    const correct = `${base}/${row.path}`;
    if (row.url === correct) continue; // already correct
    // Only rewrite when current url is absent or a bare key — never clobber a real http URL to a different host.
    if (row.url && /^https?:\/\//i.test(row.url) && row.url !== row.path) continue;
    console.log(`upload ${row.id}: ${JSON.stringify(row.url)} -> ${correct}`);
    if (APPLY) await db.update(upload).set({ url: correct }).where(eq(upload.id, row.id));
    uploadFixed++;
  }
  console.log(`upload.url: ${uploadFixed} row(s)\n`);
  total += uploadFixed;

  // 2. agent.avatar
  const agents = await db.select({ id: agent.id, slug: agent.slug, avatar: agent.avatar }).from(agent);
  let agentFixed = 0;
  for (const a of agents) {
    if (!isBareKey(a.avatar)) continue;
    const correct = `${base}/${a.avatar}`;
    console.log(`agent ${a.slug}: ${a.avatar} -> ${correct}`);
    if (APPLY) await db.update(agent).set({ avatar: correct, updatedAt: new Date() }).where(eq(agent.id, a.id));
    agentFixed++;
  }
  console.log(`agent.avatar: ${agentFixed} row(s)\n`);
  total += agentFixed;

  // 3. chat_conversation.avatar
  const chats = await db
    .select({ id: chatConversation.id, avatar: chatConversation.avatar })
    .from(chatConversation);
  let chatFixed = 0;
  for (const ch of chats) {
    if (!isBareKey(ch.avatar)) continue;
    const correct = `${base}/${ch.avatar}`;
    console.log(`chat ${ch.id}: ${ch.avatar} -> ${correct}`);
    if (APPLY)
      await db.update(chatConversation).set({ avatar: correct }).where(eq(chatConversation.id, ch.id));
    chatFixed++;
  }
  console.log(`chat_conversation.avatar: ${chatFixed} row(s)\n`);
  total += chatFixed;

  // 3b. user.image — profile avatar (better-auth column). Usually an external OAuth
  //     URL (http, skipped), but a self-uploaded avatar via /api/upload lands here as a bare key.
  const users = await db.select({ id: user.id, image: user.image }).from(user);
  let userFixed = 0;
  for (const u of users) {
    if (!isBareKey(u.image)) continue;
    const correct = `${base}/${u.image}`;
    console.log(`user ${u.id}: ${u.image} -> ${correct}`);
    if (APPLY) await db.update(user).set({ image: correct }).where(eq(user.id, u.id));
    userFixed++;
  }
  console.log(`user.image: ${userFixed} row(s)\n`);
  total += userFixed;

  // 4. system_skill_setting.cover_image_url — fix from the sibling cover_image_path (the key).
  const covers = await db
    .select({
      name: systemSkillSetting.name,
      url: systemSkillSetting.coverImageUrl,
      path: systemSkillSetting.coverImagePath,
    })
    .from(systemSkillSetting)
    .where(and(isNotNull(systemSkillSetting.coverImageUrl), notLike(systemSkillSetting.coverImageUrl, "http%")));
  let coverFixed = 0;
  for (const c of covers) {
    const key = c.path ?? c.url; // path is the canonical key; fall back to the (bare-key) url
    if (!isBareKey(key)) continue;
    const correct = `${base}/${key}`;
    console.log(`skill ${c.name}: ${c.url} -> ${correct}`);
    if (APPLY)
      await db
        .update(systemSkillSetting)
        .set({ coverImageUrl: correct, updatedAt: new Date() })
        .where(eq(systemSkillSetting.name, c.name));
    coverFixed++;
  }
  console.log(`system_skill_setting.cover_image_url: ${coverFixed} row(s)\n`);
  total += coverFixed;

  console.log(`${APPLY ? "Updated" : "Would update"} ${total} row(s) total.`);
  process.exit(0);
}

void main().catch((e) => {
  console.error(e);
  process.exit(1);
});
