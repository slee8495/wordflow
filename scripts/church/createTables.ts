// One-off: applies scripts/church/createTables.sql (additive, idempotent).
// Run: npx tsx --env-file=.env.local scripts/church/createTables.ts
import fs from "node:fs";
import path from "node:path";
import postgres from "postgres";

async function main() {
  const sql = postgres(process.env.DATABASE_URL!, { ssl: "require" });
  await sql.unsafe(fs.readFileSync(path.join(__dirname, "createTables.sql"), "utf8"));
  console.log("church tables applied.");
  await sql.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
