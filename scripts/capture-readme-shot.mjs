// README screenshots of the live /overview page, written to docs/img/: overview.png (first desktop viewport) and
// danger-ledger.png (the ledger alone; the pointer never enters it, so no cell tooltip is open).
//
//   npm run shot:readme                      # live deployment
//   SHOT_URL=http://localhost:4321/overview npm run shot:readme   # mock preview (`npm run preview`)
//
// Requires the Playwright browser once:  npx playwright install chromium
import { mkdir, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { DISMISS_KEY } from "../public/disclaimer.js";

const URL_ = process.env.SHOT_URL || "https://crash-dash-pearl.vercel.app/overview";
const OUT = fileURLToPath(new URL("../docs/img/overview.png", import.meta.url));
const LEDGER_OUT = fileURLToPath(new URL("../docs/img/danger-ledger.png", import.meta.url));
const MAX_BYTES = 400_000;

let chromium;
try {
  ({ chromium } = await import("playwright"));
} catch {
  console.error("Playwright not installed. Run: npm i -D playwright && npx playwright install chromium");
  process.exit(1);
}

await mkdir(fileURLToPath(new URL("../docs/img/", import.meta.url)), { recursive: true });
const browser = await chromium.launch();
let exitCode = 0;
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  // The first-visit disclaimer bar is fixed-position and would cover the page in the shot.
  await page.addInitScript((k) => localStorage.setItem(k, "1"), DISMISS_KEY);
  const res = await page.goto(URL_, { waitUntil: "networkidle", timeout: 30_000 });
  if (!res || !res.ok()) throw new Error(`GET ${URL_} → HTTP ${res?.status() ?? "no response"}`);
  const ledger = page.locator("#dangerField");
  // Before either shot: only a cell with drill-down content carries `data-tip`, so neither the skeleton nor the
  // "signals n/a" fallback grid is photographed.
  await ledger.locator("td.sig[data-tip]").first().waitFor({ timeout: 30_000 });
  await page.screenshot({ path: OUT, fullPage: false });
  await ledger.screenshot({ path: LEDGER_OUT });
  for (const out of [OUT, LEDGER_OUT]) {
    const { size } = await stat(out);
    console.log(`${URL_} → ${out} (${size} bytes)`);
    if (size > MAX_BYTES) {
      console.error(`FAILED: ${size} bytes exceeds the ${MAX_BYTES}-byte budget for a README image`);
      exitCode = 1;
    }
  }
} catch (e) {
  console.error(`FAILED: ${e.message}`);
  exitCode = 1;
} finally {
  await browser.close();
}
process.exit(exitCode);
