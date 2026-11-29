// README screenshot: the live /overview page, first desktop viewport, written to docs/img/overview.png.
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
  await page.screenshot({ path: OUT, fullPage: false });
  const { size } = await stat(OUT);
  console.log(`${URL_} → ${OUT} (${size} bytes)`);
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
