// Compiles docs/ONBOARDING.md into app/docs/onboarding.json so the /docs page can
// import it as a bundled string (reliable on Vercel — no runtime file reads).
// Run after editing ONBOARDING.md:  node docs/build-onboarding-json.mjs
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const md = readFileSync(join(here, "ONBOARDING.md"), "utf8");
const outDir = join(here, "..", "app", "docs");
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "onboarding.json"), JSON.stringify({ md }) + "\n");
console.log(`wrote app/docs/onboarding.json (${md.length} chars)`);
