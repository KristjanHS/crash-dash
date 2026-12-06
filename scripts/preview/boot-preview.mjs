// Shared boot for the headless preview checks (`preview:shot`, `preview:ticks`, `preview:mobile-audit`):
// load Playwright's chromium, spawn the mock preview server as a child, and poll it until it answers.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const serverPath = fileURLToPath(new URL("./server.mjs", import.meta.url));

// Exits 1 with the install hint when Playwright is absent (it is an optional dev dependency).
export async function loadChromium() {
  try {
    return (await import("playwright")).chromium;
  } catch {
    console.error("Playwright not installed. Run: npm i -D playwright && npx playwright install chromium");
    process.exit(1);
  }
}

// `--import tsx`: server.mjs → mock-data.mjs imports src/*.ts for its labels, which plain `node`
// cannot resolve (`.js` specifiers, tsconfig is noEmit with no dist/). Mirrors `npm run preview`.
export function spawnPreviewServer(port) {
  return spawn(process.execPath, ["--import", "tsx", serverPath], {
    env: { ...process.env, PORT: String(port) },
    stdio: "ignore",
  });
}

// Polls `${base}/api/status` every 100ms until it answers 2xx; throws after `attempts` tries.
export async function waitReady(base, attempts = 50) {
  for (let i = 0; i < attempts; i++) {
    try {
      if ((await fetch(`${base}/api/status`)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("preview server did not become ready");
}
