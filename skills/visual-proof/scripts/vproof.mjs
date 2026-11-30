#!/usr/bin/env node
// vproof: what a visitor would run into on a web page, measured in a real browser, with the evidence kept.
//
//   node vproof.mjs <url> [--out DIR] [--viewports phone,desktop] [--schemes light,dark] [--locale en-US]
//                         [--no-act] [--max-acts 24] [--browser chromium|firefox|webkit] [--headed] [--fail]
//   node vproof.mjs compare <beforeDir> <afterDir> [--out DIR] [--fail]
//
// A defect here is something a person runs into, stated with the number that proves it and the oracle that
// measured it: text drawn over text, a control that jumps under the pointer after a click, a browser bar
// painted another colour than the page under it, a page wider than the phone, a broken image, an error in
// the console, a failed request, and whatever axe-core reports against WCAG 2.2 A and AA. Nothing else is
// called a defect. What the interface is made of (type sizes, colours, radii, spacing) is counted and shown,
// never scored: whether 13.5 px should become 14 px is a decision, not a finding.
//
// Every state starts in a fresh browser context: no cookies, no stored theme, a first visit. Motion is asked
// to stop (prefers-reduced-motion) so two runs of the same page give the same pixels. On Linux, Chromium is
// started without font hinting: hinted glyphs come out about 3% wider than on Windows, macOS and phones,
// which is enough to wrap a line that never wraps for a visitor.

import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import { platform, release } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { renderReport } from "./report.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const VERSION = "0.1.0";
const MEASURE = readFileSync(join(HERE, "measure.js"), "utf8");
const WCAG = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
// A phone announces itself the way the engine's real phones do, so a site that serves phones differently
// serves this run the same way: Chrome on Android for Chromium, Safari on an iPhone for WebKit.
const PHONE_UA = {
  chromium: "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36",
  webkit: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
};
const VIEWPORTS = {
  phone: { width: 390, height: 844, dpr: 3, mobile: true },
  tablet: { width: 820, height: 1180, dpr: 2, mobile: true },
  laptop: { width: 1280, height: 800, dpr: 1, mobile: false },
  desktop: { width: 1440, height: 900, dpr: 1, mobile: false },
};
const MAX_SHOT_HEIGHT = 4000;
const PER_GROUP = 8;

// ---- loading what the project already has --------------------------------------------------------------

// Playwright and axe-core are taken from the project under test when it has them, else from this folder.
const requireFrom = (id) => {
  for (const base of [process.cwd(), HERE]) {
    try {
      return createRequire(join(base, "_.js"))(id);
    } catch {}
  }
  return null;
};
const resolveFrom = (id) => {
  for (const base of [process.cwd(), HERE]) {
    try {
      return createRequire(join(base, "_.js")).resolve(id);
    } catch {}
  }
  return null;
};
// Wherever the skill lands (a plugin cache, a copied skills folder, a fresh clone), the first run fetches its
// two pinned packages into this folder, says so, and never again. A project that has its own Playwright and
// axe-core is used as it is and nothing is installed.
const shell = (cmd, cwd) => spawnSync(cmd, { cwd, stdio: "inherit", shell: true });
function bootstrap() {
  if (existsSync(join(HERE, "node_modules", "playwright")) && existsSync(join(HERE, "node_modules", "axe-core"))) return;
  console.error(`vproof: first run in ${HERE}: installing playwright and axe-core (pinned in package.json)`);
  if (shell("npm install --no-audit --no-fund --loglevel=error", HERE).status !== 0) {
    throw new Error(`npm install failed in ${HERE}; run it there by hand`);
  }
}
const loadPlaywright = () => {
  const find = () => requireFrom("playwright") || requireFrom("@playwright/test") || requireFrom("playwright-core");
  let pw = find();
  if (!pw) {
    bootstrap();
    pw = find();
  }
  if (!pw) throw new Error(`Playwright is missing. Run: npm install --prefix "${HERE}"`);
  return pw;
};
const resolveAxe = () => {
  let path = resolveFrom("axe-core/axe.min.js");
  if (!path) {
    bootstrap();
    path = resolveFrom("axe-core/axe.min.js");
  }
  return path;
};
// A Playwright without its browser build downloads it once, with the same Playwright that will drive it.
async function launch(engine, name, options) {
  try {
    return await engine.launch(options);
  } catch (e) {
    if (!/Executable doesn't exist|playwright install/i.test(String(e.message))) throw e;
    const pkg = resolveFrom("playwright/package.json") || resolveFrom("@playwright/test/package.json") || resolveFrom("playwright-core/package.json");
    if (!pkg) throw e;
    console.error(`vproof: no ${name} build for this Playwright yet: downloading it once`);
    if (shell(`node "${join(dirname(pkg), "cli.js")}" install ${name}`, dirname(pkg)).status !== 0) throw e;
    return engine.launch(options);
  }
}

// ---- small helpers -------------------------------------------------------------------------------------

const r1 = (n) => Math.round(n * 10) / 10;
const quote = (s) => `“${s}”`;
const signed = (v) => (v > 0 ? `+${v}` : v < 0 ? `−${Math.abs(v)}` : "0");
const pathOf = (url) => {
  try {
    const u = new URL(url);
    return u.pathname + u.search;
  } catch {
    return url;
  }
};
const parseArgs = (argv) => {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) out._.push(a);
    else if (argv[i + 1] !== undefined && !argv[i + 1].startsWith("--")) out[a.slice(2)] = argv[++i];
    else out[a.slice(2)] = true;
  }
  return out;
};
const stamp = () => new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");

async function settle(page, ms = 150) {
  await page
    .evaluate((ms) => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, ms)))), ms)
    .catch(() => {});
}

// After a click: wait for the network to go quiet, then until no control moves between two looks.
async function settleStable(page) {
  await page.waitForLoadState("networkidle", { timeout: 1500 }).catch(() => {});
  let previous = "";
  for (let i = 0; i < 25; i++) {
    await page.waitForTimeout(80);
    const now = await page
      .evaluate(() =>
        [...document.querySelectorAll("[data-vproof]")]
          .map((e) => {
            const b = e.getBoundingClientRect();
            return `${b.x.toFixed(1)},${b.y.toFixed(1)}`;
          })
          .join(";"),
      )
      .catch(() => "");
    if (now === previous && i >= 3) return;
    previous = now;
  }
}

// Scroll through once so lazy images load and reveal-on-scroll content shows, then back to the top.
async function wakeUp(page) {
  await page
    .evaluate(async () => {
      const step = innerHeight;
      for (let y = 0, n = 0; y < document.documentElement.scrollHeight && n < 20; y += step, n++) {
        scrollTo(0, y);
        await new Promise((done) => setTimeout(done, 60));
      }
      scrollTo(0, 0);
    })
    .catch(() => {});
}

const measure = (page, mode) => page.evaluate(`(${MEASURE})(${JSON.stringify({ mode })})`);

// ---- defects -------------------------------------------------------------------------------------------

function defectsFromMeasure(m, where) {
  const out = [];
  const observations = [];
  for (const o of m.overlaps) {
    const item = {
      class: "overlap",
      ...where,
      what: `${quote(o.texts[0])} and ${quote(o.texts[1])} are drawn over each other`,
      numbers: { width: o.ix, height: o.iy },
      box: o.box,
      oracle: "ink boxes of the two runs of text (capitals to baseline) and the paint stack at their crossing",
      sig: `overlap|${where.viewport}|${where.scheme}|${[...o.texts].sort().join(" + ")}`,
    };
    if (o.verdict === "both-visible") out.push(item);
    else observations.push({ ...item, note: o.verdict === "covered" ? `covered by ${o.cover}` : "paint order could not be read" });
  }
  if (m.theme.mismatch) {
    const rule = m.theme.metas.find((x) => x.active);
    out.push({
      class: "theme-bar",
      ...where,
      what: `the browser bar is ${m.theme.bar} over a ${m.theme.under} page`,
      numbers: { channelGap: m.theme.gap },
      box: { x: 0, y: 0, w: m.vw, h: 24 },
      oracle: `active <meta name="theme-color"${rule && rule.media ? ` media="${rule.media}"` : ""}> against the first opaque background under the top edge`,
      sig: `theme-bar|${where.viewport}|${where.scheme}`,
    });
  }
  if (m.overflow && (!m.overflow.clipped || m.overflow.culprits.length)) {
    const c = m.overflow.culprits[0];
    out.push({
      class: "overflow",
      ...where,
      what: m.overflow.clipped
        ? `content is cut off at the right edge${c ? `: ${c.what} reaches ${c.right} px on a ${m.vw} px screen` : ""}`
        : `the page is ${m.overflow.scrollWidth} px wide on a ${m.vw} px screen and scrolls sideways${c ? `: ${c.what} reaches ${c.right} px` : ""}`,
      numbers: { scrollWidth: m.overflow.scrollWidth, viewport: m.vw },
      box: c ? c.box : null,
      oracle: "document scroll width against the viewport, culprits read from element boxes",
      sig: `overflow|${where.viewport}|${where.scheme}`,
    });
  }
  for (const b of m.broken) {
    out.push({
      class: "broken-image",
      ...where,
      what: `an image did not load: ${pathOf(b.src)}`,
      numbers: {},
      box: b.box,
      oracle: "img.complete with no natural size",
      sig: `broken-image|${where.viewport}|${where.scheme}|${pathOf(b.src)}`,
    });
  }
  return { out, observations };
}

async function runAxe(page, axePath) {
  await page.addScriptTag({ path: axePath });
  return page.evaluate(async (tags) => {
    const result = await window.axe.run(document, { runOnly: { type: "tag", values: tags }, resultTypes: ["violations"] });
    return result.violations.map((v) => ({
      id: v.id,
      impact: v.impact,
      help: v.help,
      url: v.helpUrl,
      count: v.nodes.length,
      nodes: v.nodes.slice(0, 6).map((n) => {
        const flat = n.target.flat().join(" ");
        let box = null;
        try {
          const el = typeof n.target[0] === "string" && n.target.length === 1 ? document.querySelector(n.target[0]) : null;
          const r = el && el.getBoundingClientRect();
          if (r && r.width) box = { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height };
        } catch {}
        return { target: flat.slice(0, 160), summary: (n.failureSummary || "").replace(/\s+/g, " ").trim().slice(0, 300), box };
      }),
    }));
  }, WCAG);
}

// Press every safe control (a tab, a radio, a toggle button) and watch the row it belongs to. A row that
// moves under the pointer is a defect; anything else that moved is noted, not judged.
//
// A move counts when layout moved the control: its position on screen plus whatever inner scrollers
// scrolled (a carousel that brings the picked item into view has moved nothing), and its offset position,
// which leaves transforms out (a sphere that turns its labels toward you has moved nothing either). Both
// must agree. That is the same notion of a shift as Cumulative Layout Shift, which nevertheless never sees
// these: shifts within 500 ms of a click carry hadRecentInput and are left out of the score by definition.
//
// Every row starts from the page as first loaded, so the order rows are tried in cannot hide a jump: after a
// language with phrases of equal length is picked, switching voices would move nothing.
async function explore(page, url, controls, where, out, opt, run) {
  const groups = new Map();
  for (const c of controls.filter((c) => c.safe)) {
    if (!groups.has(c.group)) groups.set(c.group, []);
    groups.get(c.group).push(c);
  }
  let budget = opt.maxActs;
  let first = true;
  for (let members of groups.values()) {
    if (budget <= 0) break;
    const label = members.slice(0, 3).map((c) => quote(c.name || c.role)).join(", ") + (members.length > 3 ? ", …" : "");
    if (!first) {
      await page.goto(url, { waitUntil: "load", timeout: 60_000 });
      await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
      await settle(page, 300);
      const fresh = (await measure(page, "tag")).controls;
      members = members.map((m) => fresh.find((f) => f.key === m.key)).filter(Boolean);
    }
    first = false;
    const start = page.url();
    const moves = [];
    let shots = null;
    let elsewhere = 0;
    for (const c of members.slice(0, PER_GROUP)) {
      if (budget-- <= 0) break;
      const sel = `[data-vproof="${c.idx}"]`;
      if (!(await page.$(sel))) continue;
      await page.$eval(sel, (el) => el.scrollIntoView({ block: "center", inline: "nearest" })).catch(() => {});
      await settle(page);
      const before = (await measure(page, "controls")).controls;
      const self = before.find((x) => x.idx === c.idx);
      if (!self) continue;
      const row = before.filter((x) => x.group === self.group);
      // A row that moves with nobody touching it (an orbit, a marquee, an auto-advancing carousel) cannot be
      // judged by a click: it is looked at twice first, and left alone if it drifts.
      await page.waitForTimeout(300);
      const again = (await measure(page, "controls")).controls;
      const drifts = row.some((x) => {
        const y = again.find((z) => z.idx === x.idx);
        return y && (Math.abs(y.ax - x.ax) >= 1 || Math.abs(y.ay - x.ay) >= 1);
      });
      if (drifts) {
        run.observations.push({ class: "moves-by-itself", ...where, what: `the row ${label} moves with nobody touching it; not pressed` });
        break;
      }
      const vp = page.viewportSize();
      const left = Math.max(0, Math.min(...row.map((x) => x.x)) - 24);
      const top = Math.max(0, Math.min(...row.map((x) => x.y)) - 24);
      const clip = {
        x: left,
        y: top,
        width: Math.max(40, Math.min(vp.width, Math.max(...row.map((x) => x.x + x.w)) + 24) - left),
        height: Math.max(40, Math.min(vp.height, Math.max(...row.map((x) => x.y + x.h)) + 24) - top),
      };
      const shotBefore = await page.screenshot({ clip }).catch(() => null);
      try {
        await page.click(sel, { timeout: 3000, noWaitAfter: true });
      } catch (e) {
        run.observations.push({ class: "act-failed", ...where, what: `could not press ${quote(c.name)}: ${String(e.message).split("\n")[0]}` });
        continue;
      }
      await settleStable(page);
      if (page.url() !== start) {
        run.observations.push({ class: "act-navigated", ...where, what: `pressing ${quote(c.name)} left the page for ${page.url()}` });
        break;
      }
      const after = (await measure(page, "controls")).controls;
      const find = (x) => after.find((y) => x.idx !== null && y.idx === x.idx) || after.find((y) => y.key === x.key);
      const delta = (x) => {
        const y = find(x);
        if (!y) return null;
        const d = { dx: r1(y.ax - x.ax), dy: r1(y.ay - x.ay) };
        const laidOut = x.lx === null || y.lx === null || Math.abs(y.lx - x.lx) >= 1 || Math.abs(y.ly - x.ly) >= 1;
        return laidOut ? d : { dx: 0, dy: 0 };
      };
      const big = (d) => !!d && (Math.abs(d.dx) >= 1 || Math.abs(d.dy) >= 1);
      const d = delta(self);
      const rowMoves = row.filter((x) => x !== self).map(delta).filter(big);
      if (big(d) || rowMoves.length) {
        const worst = [d, ...rowMoves].filter(Boolean).reduce((w, m) => Math.max(w, Math.abs(m.dx), Math.abs(m.dy)), 0);
        moves.push({ name: c.name, dx: d ? d.dx : null, dy: d ? d.dy : null, worst: r1(worst), self: big(d) });
        if (!shots && shotBefore) {
          const shotAfter = await page.screenshot({ clip }).catch(() => null);
          if (shotAfter) {
            const n = out.defects.length + run.defects.length + 1;
            shots = { before: `shots/${where.viewport}-${where.scheme}-row${n}-before.png`, after: `shots/${where.viewport}-${where.scheme}-row${n}-after.png` };
            writeFileSync(join(opt.out, shots.before), shotBefore);
            writeFileSync(join(opt.out, shots.after), shotAfter);
          }
        }
      }
      const rowKeys = new Set(row.map((x) => x.key));
      elsewhere += before.filter((x) => !rowKeys.has(x.key)).map(delta).filter(big).length;
    }
    if (moves.length) {
      const worst = Math.max(...moves.map((m) => m.worst));
      out.defects.push({
        class: "jump",
        ...where,
        what: `the row ${label} moves when you pick in it: ${moves.map((m) => `${quote(m.name)} ${m.self ? signed(Math.abs(m.dy) >= Math.abs(m.dx) ? m.dy : m.dx) : `row ${m.worst}`} px`).join(", ")}`,
        numbers: { worst, clicks: moves.length },
        moves,
        shots,
        box: null,
        oracle: "layout positions of the row's controls before and after each click (screen position net of inner scrolling, confirmed by offset position)",
        sig: `jump|${where.viewport}|${label}`,
      });
    }
    if (elsewhere) run.observations.push({ class: "moved-elsewhere", ...where, what: `picking in the row ${label} moved ${elsewhere} other control position(s)` });
  }
}

// ---- one run -------------------------------------------------------------------------------------------

export async function capture(url, opt) {
  const pw = loadPlaywright();
  const engine = pw[opt.browser];
  if (!engine) throw new Error(`unknown browser ${opt.browser}`);
  const args = opt.browser === "chromium" && platform() === "linux" ? ["--font-render-hinting=none"] : [];
  const browser = await launch(engine, opt.browser, { headless: !opt.headed, args });
  const axePath = resolveAxe();
  const run = {
    tool: "vproof",
    version: VERSION,
    url,
    started: new Date().toISOString(),
    host: `${platform()} ${release()}`,
    browser: `${opt.browser} ${browser.version()}`,
    args,
    locale: opt.locale,
    axe: axePath ? JSON.parse(readFileSync(join(dirname(axePath), "package.json"), "utf8")).version : null,
    viewports: opt.viewports,
    schemes: opt.schemes,
    states: [],
    defects: [],
    observations: [],
  };
  mkdirSync(join(opt.out, "shots"), { recursive: true });
  const origin = new URL(url).origin;
  for (const vpName of opt.viewports) {
    const vp = VIEWPORTS[vpName];
    if (!vp) throw new Error(`unknown viewport ${vpName}: use ${Object.keys(VIEWPORTS).join(", ")}`);
    for (const [si, scheme] of opt.schemes.entries()) {
      const where = { viewport: vpName, scheme };
      const context = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
        deviceScaleFactor: vp.dpr,
        isMobile: vp.mobile && opt.browser !== "firefox",
        hasTouch: vp.mobile,
        userAgent: vp.mobile ? PHONE_UA[opt.browser] : undefined,
        colorScheme: scheme,
        reducedMotion: "reduce",
        locale: opt.locale,
        bypassCSP: true,
      });
      const page = await context.newPage();
      const errors = [];
      const failed = [];
      page.on("pageerror", (e) => errors.push(String(e.message || e)));
      page.on("console", (msg) => msg.type() === "error" && errors.push(msg.text()));
      page.on("response", (r) => r.status() >= 400 && r.url().startsWith(origin) && failed.push({ status: r.status(), url: r.url() }));
      await page.goto(url, { waitUntil: "load", timeout: 60_000 });
      await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
      await page.evaluate(() => document.fonts && document.fonts.ready.then(() => true)).catch(() => {});
      await wakeUp(page);
      await settle(page, 300);

      const tag = `${vpName}-${scheme}`;
      const shot = `shots/${tag}.png`;
      const height = await page.evaluate(() => document.documentElement.scrollHeight);
      await page.screenshot({
        path: join(opt.out, shot),
        fullPage: true,
        clip: { x: 0, y: 0, width: vp.width, height: Math.min(height, MAX_SHOT_HEIGHT) },
      });
      const m = await measure(page, "full");
      run.states.push({ ...where, size: vp, shot, title: m.title, page: { width: m.vw, height: m.height, scrollWidth: m.scrollWidth, shotHeight: Math.min(height, MAX_SHOT_HEIGHT) }, theme: m.theme, runs: m.runs, inventory: m.inventory });

      const found = defectsFromMeasure(m, where);
      run.defects.push(...found.out);
      run.observations.push(...found.observations);

      if (axePath) {
        const violations = await runAxe(page, axePath).catch((e) => {
          run.observations.push({ class: "axe-failed", ...where, what: String(e.message).split("\n")[0] });
          return [];
        });
        for (const v of violations) {
          run.defects.push({
            class: `axe:${v.id}`,
            ...where,
            what: `${v.help} (${v.count} element${v.count === 1 ? "" : "s"})`,
            numbers: { elements: v.count },
            nodes: v.nodes,
            box: v.nodes.find((n) => n.box)?.box || null,
            impact: v.impact,
            help: v.url,
            oracle: `axe-core ${run.axe}, WCAG 2.2 A/AA rules`,
            sig: `axe:${v.id}|${where.viewport}|${where.scheme}`,
          });
        }
      } else if (si === 0 && vpName === opt.viewports[0]) {
        run.observations.push({ class: "axe-missing", ...where, what: `axe-core not found; run npm install --prefix "${HERE}"` });
      }

      if (opt.act && si === 0) {
        const out = { defects: [] };
        await explore(page, url, m.controls, where, out, opt, run);
        run.defects.push(...out.defects);
      }

      // Chrome echoes every failed request into the console; the request itself is judged once, below (same
      // origin) or as a broken image (whatever origin), so the echo is not counted again.
      const echoes = /^Failed to load resource: /;
      for (const text of [...new Set(errors.filter((e) => !echoes.test(e)).map((e) => e.slice(0, 300)))]) {
        run.defects.push({ class: "console", ...where, what: `console error: ${text}`, numbers: {}, box: null, oracle: "page errors and console.error during the visit", sig: `console|${where.viewport}|${where.scheme}|${text.replace(/\d+/g, "#").slice(0, 80)}` });
      }
      const seen = new Set();
      for (const f of failed) {
        const k = `${f.status}|${pathOf(f.url)}`;
        if (seen.has(k)) continue;
        seen.add(k);
        run.defects.push({ class: "http", ...where, what: `HTTP ${f.status} for ${pathOf(f.url)}`, numbers: { status: f.status }, box: null, oracle: "responses from the page's own origin", sig: `http|${where.viewport}|${where.scheme}|${k}` });
      }
      await context.close();
    }
  }
  await browser.close();
  run.finished = new Date().toISOString();
  run.defects.forEach((d, i) => (d.id = `D${i + 1}`));
  return run;
}

// ---- before and after ----------------------------------------------------------------------------------

export function compareRuns(before, after) {
  const b = new Map(before.defects.map((d) => [d.sig, d]));
  const a = new Map(after.defects.map((d) => [d.sig, d]));
  return {
    fixed: [...b.keys()].filter((k) => !a.has(k)).map((k) => b.get(k)),
    remaining: [...a.keys()].filter((k) => b.has(k)).map((k) => a.get(k)),
    introduced: [...a.keys()].filter((k) => !b.has(k)).map((k) => a.get(k)),
  };
}

const summarize = (run) => {
  const lines = [];
  for (const s of run.states) {
    const mine = run.defects.filter((d) => d.viewport === s.viewport && d.scheme === s.scheme);
    const by = {};
    for (const d of mine) by[d.class] = (by[d.class] || 0) + 1;
    lines.push(`  ${s.viewport}/${s.scheme}: ${mine.length ? Object.entries(by).map(([k, v]) => `${k} ${v}`).join(", ") : "no defects"}`);
  }
  return lines.join("\n");
};

// ---- command line --------------------------------------------------------------------------------------

async function main() {
  const a = parseArgs(process.argv.slice(2));
  if (a.version) return console.log(VERSION);
  if (a._[0] === "compare") {
    const [, beforeDir, afterDir] = a._;
    if (!beforeDir || !afterDir) throw new Error("usage: vproof compare <beforeDir> <afterDir> [--out DIR]");
    const before = JSON.parse(readFileSync(join(beforeDir, "run.json"), "utf8"));
    const after = JSON.parse(readFileSync(join(afterDir, "run.json"), "utf8"));
    const outDir = resolve(a.out || join(afterDir, "..", `compare-${stamp()}`));
    mkdirSync(outDir, { recursive: true });
    const diff = compareRuns(before, after);
    writeFileSync(join(outDir, "compare.json"), JSON.stringify(diff, null, 2));
    writeFileSync(join(outDir, "report.html"), renderReport(after, { outDir, runDir: resolve(afterDir), before, beforeDir: resolve(beforeDir), diff }));
    console.log(`fixed ${diff.fixed.length}, still there ${diff.remaining.length}, new ${diff.introduced.length}`);
    console.log(`report: ${join(outDir, "report.html")}`);
    if (a.fail && (diff.remaining.length || diff.introduced.length)) process.exitCode = 1;
    return;
  }
  const url = a._[0];
  if (!url) {
    console.log("usage: vproof <url> [--out DIR] [--viewports phone,desktop] [--schemes light,dark] [--locale en-US] [--no-act] [--fail]");
    console.log("       vproof compare <beforeDir> <afterDir> [--out DIR] [--fail]");
    process.exitCode = 2;
    return;
  }
  const host = new URL(url).host.replace(/[^\w.-]/g, "_");
  const opt = {
    out: resolve(a.out || join("vproof-runs", `${host}-${stamp()}`)),
    viewports: String(a.viewports || "phone,desktop").split(","),
    schemes: String(a.schemes || "light,dark").split(","),
    locale: a.locale || "en-US",
    act: !a["no-act"],
    maxActs: Number(a["max-acts"] || 24),
    browser: a.browser || "chromium",
    headed: !!a.headed,
  };
  mkdirSync(opt.out, { recursive: true });
  const run = await capture(url, opt);
  writeFileSync(join(opt.out, "run.json"), JSON.stringify(run, null, 2));
  let before = null;
  if (a.compare && existsSync(join(a.compare, "run.json"))) before = JSON.parse(readFileSync(join(a.compare, "run.json"), "utf8"));
  const diff = before ? compareRuns(before, run) : null;
  writeFileSync(join(opt.out, "report.html"), renderReport(run, { outDir: opt.out, runDir: opt.out, before, beforeDir: a.compare ? resolve(a.compare) : null, diff }));
  console.log(`vproof ${VERSION} · ${run.browser} · ${run.host}`);
  console.log(`${url}: ${run.defects.length} defect(s), ${run.observations.length} observation(s)`);
  console.log(summarize(run));
  if (diff) console.log(`against ${a.compare}: fixed ${diff.fixed.length}, still there ${diff.remaining.length}, new ${diff.introduced.length}`);
  console.log(`report: ${join(opt.out, "report.html")}`);
  if (a.fail && run.defects.length) process.exitCode = 1;
}

const invoked = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) {
  main().catch((e) => {
    console.error(`vproof: ${e.message}`);
    process.exitCode = 2;
  });
}
