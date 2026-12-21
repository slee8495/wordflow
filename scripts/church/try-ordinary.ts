// Prints the newest Ordinary sermon/worship the cron would pick up — reads only, writes nothing.
// Run: npx tsx --env-file=.env.local scripts/church/try-ordinary.ts
import { newestOrdinary } from "@/lib/ordinary";

async function main() {
  console.log("sermon ", await newestOrdinary("sermon"));
  console.log("worship", await newestOrdinary("worship"));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
