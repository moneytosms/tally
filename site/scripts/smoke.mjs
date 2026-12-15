// Run against `npm run build` + `npm run preview`, including the Pages base path.
// Checks what breaks silently: overflow at phone, tablet and desktop widths, both themes, no-JS,
// reduced motion, console errors, placeholder screenshots, guide + search.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import cfg from "../site.config.mjs";

const url = process.env.SITE_URL ?? `http://127.0.0.1:4321${cfg.base}/`;
const origin = new URL(url).origin;
const output = path.resolve(process.env.QA_OUTPUT_DIR ?? "test-results/site");
await mkdir(output, { recursive: true });
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
  ?? (existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined);
const browser = await chromium.launch({ executablePath, headless: true });

const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
const widths = [320, 390, 768, 1440];
const sections = ["top", "bill", "kolam", "upi", "film", "more", "screens", "import", "self-host"];

async function checkTrail(page, label) {
  const summary = page.locator(".hero .why summary");
  assert.match(await summary.innerText(), /Sam owes Asha/);
  assert.match(await summary.innerText(), /₹3,235.00/);
  await summary.press("Enter");
  const trail = page.locator(".hero .trail");
  assert.ok(await trail.isVisible(), `${label}: proof hidden`);
  assert.equal(await trail.locator("tbody tr").count(), 5);
  assert.match(await trail.locator("tfoot").innerText(), /−₹3,235.00/);
  assert.ok(await trail.evaluate((el) => el.scrollWidth <= el.clientWidth), `${label}: clipped proof`);
  await summary.press("Enter");
}

async function checkViewer(page, label) {
  const link = page.locator(".phone__frame").first();
  await link.press("Enter");
  const dialog = page.getByRole("dialog", { name: "The ledger" });
  await dialog.waitFor();
  await dialog.locator("img").evaluate((image) => image.decode());
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  assert.ok(await link.evaluate((el) => document.activeElement === el), `${label}: lost gallery focus`);
}

let runs = 0;
// Extra pages of a multipage landing: any dist/**/index.html outside guide, search, assets.
const extraRoutes = readdirSync("dist", { recursive: true })
  .map((f) => f.replaceAll("\\", "/"))
  .filter((f) => f.endsWith("/index.html") && !/^(guide|pagefind|_astro)\//.test(f))
  .map((f) => f.slice(0, -"index.html".length));

try {
  for (const width of widths) {
    for (const colorScheme of ["light", "dark"]) {
      const label = `${width}-${colorScheme}`;
      const context = await browser.newContext({ viewport: { width, height: 900 }, colorScheme });
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      assert.equal((await page.goto(url)).status(), 200);
      await page.evaluate(() => document.fonts.ready);
      assert.equal(await page.getByText("Screenshot pending").count(), 0, `${label}: placeholder screenshot`);
      assert.deepEqual(await page.locator("main > section").evaluateAll((els) => els.map((e) => e.id)), sections, `${label}: landing sections`);
      await checkTrail(page, label);
      for (const id of sections) {
        await page.locator(`#${id}`).scrollIntoViewIfNeeded();
        if (id === "screens") await checkViewer(page, label);
        assert.equal(await overflow(page), false, `${label}/${id}: horizontal overflow`);
      }
      await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
      // Some headless builds cannot rasterise the entire illustrated page at once.
      const capture = { path: path.join(output, `${label}.png`) };
      try {
        await page.screenshot({ ...capture, fullPage: true });
      } catch (error) {
        if (!String(error).includes("Unable to capture screenshot")) throw error;
        console.warn(`${label}: saving viewport instead of full-page screenshot`);
        await page.screenshot(capture);
      }

      await page.goto(`${origin}${cfg.base}/guide/`);
      assert.equal(await overflow(page), false, `${label}/guide: horizontal overflow`);
      if (width >= 960) {
        const term = (await page.locator(".guide__menu a").first().innerText()).split(/\s+/)[0];
        await page.locator(".pagefind-ui__search-input").fill(term);
        await page.locator(".pagefind-ui__result-link").first().waitFor();
        const href = await page.locator(".pagefind-ui__result-link").first().getAttribute("href");
        assert.ok(new URL(href, page.url()).pathname.startsWith(`${cfg.base}/guide/`), `search loses base: ${href}`);
      }
      for (const route of extraRoutes) {
        assert.equal((await page.goto(`${origin}${cfg.base}/${route}`)).status(), 200, `${label}/${route}: status`);
        await checkTrail(page, mode);
    assert.notEqual(await page.locator(".kolam__fig").evaluate((el) => getComputedStyle(el).position), "sticky", mode);
    assert.equal(await page.locator(".kolam.is-plan").count(), 1, mode);
    if (mode === "no-js") {
      const response = await page.request.get(await page.locator(".phone__frame").first().evaluate((a) => a.href));
      assert.equal(response.status(), 200, "no-js: full-size screenshot");
      assert.match(response.headers()["content-type"], /^image\//);
    }
    assert.ok(await page.locator("h1").first().isVisible(), `${label}/${route}: h1 hidden`);
        assert.equal(await overflow(page), false, `${label}/${route}: horizontal overflow`);
      }
      assert.deepEqual(errors, [], `${label}: browser exceptions`);
      await context.close();
      runs++;
    }
  }
  for (const [mode, width, height] of [["no-js", 375, 812], ["reduced-motion", 1440, 900], ["landscape", 844, 390], ["short", 1024, 480]]) {
    const context = await browser.newContext({ viewport: { width, height }, javaScriptEnabled: mode !== "no-js", reducedMotion: mode === "reduced-motion" ? "reduce" : "no-preference" });
    const page = await context.newPage();
    await page.goto(url);
    await checkTrail(page, mode);
    assert.notEqual(await page.locator(".kolam__fig").evaluate((el) => getComputedStyle(el).position), "sticky", mode);
    assert.equal(await page.locator(".kolam.is-plan").count(), 1, mode);
    if (mode === "no-js") {
      const response = await page.request.get(await page.locator(".phone__frame").first().evaluate((a) => a.href));
      assert.equal(response.status(), 200, "no-js: full-size screenshot");
      assert.match(response.headers()["content-type"], /^image\//);
    }
    assert.ok(await page.locator("h1").isVisible(), `${mode}: hero hidden`);
    assert.equal(await overflow(page), false, `${mode}: horizontal overflow`);
    await context.close();
    runs++;
  }
  console.log(`Site smoke passed: ${runs} runs (${widths.length} widths x 2 themes, no-js, reduced-motion and short screens), guide search checked.`);
} finally {
  await browser.close();
}
