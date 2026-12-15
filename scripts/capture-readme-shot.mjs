// README screenshots of the live /overview page, written to docs/img/: families.png (the families board),
// danger-ledger.png (the ledger; the pointer never enters it, so no cell tooltip is open) and indicator-detail.png
// (Indicator detail with the S&P IT leg picked).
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
const FAMILIES_OUT = img("families.png");
const LEDGER_OUT = img("danger-ledger.png");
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
  const ledger = page.locator("#dangerField");
  // Before any shot: only a cell with drill-down content carries `data-tip`, so neither the skeleton nor the
  // "signals n/a" fallback grid is photographed.
  await ledger.locator("td.sig[data-tip]").first().waitFor({ timeout: 30_000 });
  await page.locator("#familiesBoard").screenshot({ path: FAMILIES_OUT });
  await ledger.screenshot({ path: LEDGER_OUT });

  const detail = page.locator("#zone-d");
  await detail.locator("select.leg-picker").selectOption(DETAIL_LEG);
  await detail.locator("svg[data-chart-slot]").first().waitFor({ timeout: 30_000 });
  await page.waitForLoadState("networkidle");
  if ((await detail.innerText()).includes("No history yet")) {
    throw new Error(`Indicator detail for ${DETAIL_LEG} shows a "No history yet" row`);
  }
  await page.mouse.move(0, 0);
  await detail.screenshot({ path: DETAIL_OUT });

  for (const out of [FAMILIES_OUT, LEDGER_OUT, DETAIL_OUT]) {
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
