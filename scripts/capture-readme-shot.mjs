// README screenshot of the live /overview page, written to docs/img/indicator-detail.png (Indicator detail with
// the S&P IT leg picked). The families board and ledger are animations: scripts/capture-readme-anim.mjs.
//
//   npm run shot:readme                      # live deployment
//   SHOT_URL=http://localhost:4321/overview npm run shot:readme   # mock preview (`npm run preview`)
//
// Requires the Playwright browser once:  npx playwright install chromium
import { mkdir, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { DISMISS_KEY } from "../public/disclaimer.js";

const URL_ = process.env.SHOT_URL || "https://crash-dash-pearl.vercel.app/overview";
const img = (name) => fileURLToPath(new URL(`../docs/img/${name}`, import.meta.url));
const DETAIL_OUT = img("indicator-detail.png");
const DETAIL_LEG = "S&P IT";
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
  // Before any shot: only a ledger cell with drill-down content carries `data-tip`, so neither the skeleton nor
  // the "signals n/a" fallback grid is photographed.
  await page.locator("#dangerField td.sig[data-tip]").first().waitFor({ timeout: 30_000 });

  const detail = page.locator("#zone-d");
  await detail.locator("select.leg-picker").selectOption(DETAIL_LEG);
  await detail.locator("svg[data-chart-slot]").first().waitFor({ timeout: 30_000 });
  const msgs = await detail.locator(".chart-msg").allInnerTexts();
  if (msgs.length) throw new Error(`Indicator detail for ${DETAIL_LEG} shows a message row: ${msgs.join(" | ")}`);
  await page.mouse.move(0, 0);
  await detail.screenshot({ path: DETAIL_OUT });

  const { size } = await stat(DETAIL_OUT);
  console.log(`${URL_} → ${DETAIL_OUT} (${size} bytes)`);
  if (size > MAX_BYTES) {
    console.error(`FAILED: ${size} bytes exceeds the ${MAX_BYTES}-byte budget for a README image`);
    exitCode = 1;
  }
} catch (e) {
  console.error(`FAILED: ${e.message}`);
  exitCode = 1;
} finally {
  await browser.close();
}
process.exit(exitCode);
