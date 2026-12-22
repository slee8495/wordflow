// Checks the APNs key/team pairing: sends to a made-up device token. "BadDeviceToken" (400) means
// Apple accepted our key; "InvalidProviderToken" (403) means the key id / team id don't match.
// Run: npx tsx --env-file=.env.local scripts/church/try-apns.ts
import { sendApns } from "@/lib/apns";

async function main() {
  const fake = "0".repeat(64);
  for (const env of ["production", "sandbox"]) {
    console.log(env, await sendApns([{ token: fake, env }], { badge: 0 }));
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
