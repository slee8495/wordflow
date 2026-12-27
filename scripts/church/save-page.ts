// Saves one church-site page the way the loop reads it (for looking at its HTML when the layout
// changes). Run: npx tsx scripts/church/save-page.ts <url> <out.html>
import fs from "node:fs";
import { fetchChurchPage } from "@/lib/churchFetch";

fetchChurchPage(process.argv[2]).then((html) => {
  fs.writeFileSync(process.argv[3], html);
  console.log(process.argv[3], html.length);
});
