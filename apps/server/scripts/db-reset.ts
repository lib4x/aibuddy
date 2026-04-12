/**
 * Database reset script
 *
 * WARNING: Drops all tables and re-seeds. Development only.
 *
 * Usage: pnpm db:reset
 */

import "dotenv/config";

import { execSync } from "child_process";
import * as readline from "readline";
import { sql } from "drizzle-orm";

import { db } from "../src/db";

function askConfirmation(): Promise<boolean> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question("\nWARNING: This will drop ALL tables and data!\nContinue? (yes/no): ", (answer) => {
      rl.close();
      resolve(answer.toLowerCase() === "yes");
    });
  });
}

async function main() {
  if (process.env.NODE_ENV === "production") {
    console.error("Cannot reset in production!");
    process.exit(1);
  }

  const confirmed = await askConfirmation();
  if (!confirmed) {
    console.log("Cancelled.");
    process.exit(0);
  }

  try {
    console.log("Dropping all tables...");
    await db.execute(sql`DROP SCHEMA public CASCADE`);
    await db.execute(sql`CREATE SCHEMA public`);
    await db.execute(sql`GRANT ALL ON SCHEMA public TO public`);
    console.log("Tables dropped.\n");

    console.log("Pushing schemas...");
    execSync("pnpm db:push", { stdio: "inherit", cwd: process.cwd() });

    console.log("\nSeeding...");
    execSync("pnpm db:seed", { stdio: "inherit", cwd: process.cwd() });

    console.log("\nDatabase reset complete.");
    process.exit(0);
  } catch (error) {
    console.error("Reset failed:", error);
    process.exit(1);
  }
}

main().then((r) => {
  console.log("");
});
