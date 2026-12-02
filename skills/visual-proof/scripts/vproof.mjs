#!/usr/bin/env node
// vproof: what a visitor would run into on a web page, measured in a real browser, with the evidence kept.
//
//   node vproof.mjs <url> [--out DIR] [--viewports phone,desktop] [--schemes light,dark] [--locale en-US]
//                         [--browser chromium|firefox|webkit] [--storage-state FILE] [--no-act] [--no-narrow]
//                         [--max-acts 40] [--per-row 8] [--compare DIR] [--ratchet FILE] [--source-sha SHA]
//                         [--fail] [--strict] [--headed]
//   node vproof.mjs compare <beforeDir> <afterDir> [--out DIR] [--fail]
//   node vproof.mjs verify <runDir>
//   node vproof.mjs ratchet <runDir> [<runDir> ...] (--check FILE | --write FILE)
//
// A defect here is something a person runs into, stated with the number that proves it and the oracle that
// measured it: text drawn over text, a control that jumps under the pointer after a click, a phone's bar
// painted another colour than the page under it, a page wider than the phone, a broken image, an error in the
// console, a failed request, and whatever axe-core reports against WCAG 2.2 A and AA. Nothing else is called a
// defect. What the interface is made of (type sizes, colours, radii, spacing) is counted and shown, never scored.
// Newer checks (faint text axe-core could not judge, text cut off by its box, text spacing, 320 px reflow, focus
// you cannot see, a jump on hover, a load shift, a slow response, a control something lies on) are reported as
// candidates with the same number and oracle until they have been shown not to cry wolf on reference sites.
//
// It looks the way most visitors look: motion as the page plays it, its Content-Security-Policy enforced,
// scrollbars drawn on a desktop, requests to every origin watched. What it reads is read on a held frame:
// finite animations finish, then script-driven motion waits and CSS animations pause, so the screenshot, the
// boxes and the pixels it compares all describe the same instant. Whether two runs of text both show where they
// cross, the colour under the phone's bar and the contrast of text over a gradient are read from pixels.
// Controls are pressed in a second visit with motion reduced, so a moving row holds still for the press.
//
// Coverage is part of the result. On every screen each control is counted as found, as one vproof can
// exercise without leaving a trace, as exercised, blocked (something else lies on top of it), failed, or
// skipped with its reason. Unknowns are listed apart: nothing untested is reported as fine.
//
// The facts go into run.json and court.mjs decides from them alone, so receipt.json can bind the result to
// what produced it (the tool's bytes, browser, options, URL as asked and as served, source commit, evidence
// hashes) and `vproof verify` recomputes both the hashes and the verdict.
//
// Exit codes: 0 nothing found; 1 defects (with --fail), or a ratchet that does not hold; 2 the tool could not
// run; 3 with --strict, controls the limits left unpressed or questions about what a visitor sees left open.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { platform, release } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { COURT_VERSION, compareRuns, judge, ratchetCheck, ratchetFrom, verdictOf } from "./court.mjs";
import { crop, decodePng, differing, dominant, maskedContrast, strokeContrast, textContrast } from "./pixels.mjs";
import { renderReport } from "./report.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const VERSION = "0.4.1";
const RECEIPT_SCHEMA = 3;
const MEASURE = readFileSync(join(HERE, "measure.js"), "utf8");
const KIT = readFileSync(join(HERE, "kit.js"), "utf8");
const TOOL_FILES = ["vproof.mjs", "court.mjs", "pixels.mjs", "measure.js", "kit.js", "report.mjs"];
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
  // WCAG 1.4.10: 320 CSS px wide without sideways scrolling, which is also a 1280 px desktop zoomed to 400%.
  narrow: { width: 320, height: 640, dpr: 2, mobile: true },
};
const MAX_SHOT_HEIGHT = 4000;
const PAIR_LIMIT = 60;
const CONTRAST_LIMIT = 25;
const BOOLEAN = new Set(["no-act", "no-narrow", "fail", "strict", "headed", "version", "help"]);
const TEXT_SPACING = "*{line-height:1.5!important;letter-spacing:.12em!important;word-spacing:.16em!important}p{margin-bottom:2em!important}";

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
const playwrightPackage = () => resolveFrom("playwright/package.json") || resolveFrom("@playwright/test/package.json") || resolveFrom("playwright-core/package.json");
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
    const pkg = playwrightPackage();
    if (!pkg) throw e;
    console.error(`vproof: no ${name} build for this Playwright yet: downloading it once`);
    if (shell(`node "${join(dirname(pkg), "cli.js")}" install ${name}`, dirname(pkg)).status !== 0) throw e;
    return engine.launch(options);
  }
}

// ---- small helpers -------------------------------------------------------------------------------------

const r1 = (n) => Math.round(n * 10) / 10;
const quote = (s) => `“${s}”`;
const sha256 = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");
const parseArgs = (argv) => {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) out._.push(a);
    else if (BOOLEAN.has(a.slice(2))) out[a.slice(2)] = true;
    else if (argv[i + 1] !== undefined && !argv[i + 1].startsWith("--")) out[a.slice(2)] = argv[++i];
    else out[a.slice(2)] = true;
  }
  return out;
};
const stamp = () => new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
const filesUnder = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesUnder(join(dir, e.name)) : [join(dir, e.name)]));

const settle = (page, ms = 150) => page.waitForTimeout(ms).catch(() => {});

// After a press: wait for the network to go quiet, then until no control moves between two looks.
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

const load = async (page, url) => {
  const response = await page.goto(url, { waitUntil: "load", timeout: 60_000 });
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  return response;
};
const measure = (page, mode, extra = {}) => page.evaluate(`(${MEASURE})(${JSON.stringify({ mode, ...extra })})`);
const freeze = (page, ms) => page.evaluate((ms) => window.__vproof.freeze(ms), ms);
const thaw = (page) => page.evaluate(() => window.__vproof.thaw()).catch(() => {});
// Every change of ink is followed by two real frames before anything is read from pixels (see kit.nextFrame).
const hideInk = (page, nodes) => page.evaluate((nodes) => (window.__vproof.hide(nodes), window.__vproof.nextFrame()), nodes);
const showInk = (page) => page.evaluate(() => (window.__vproof.show(), window.__vproof.nextFrame()));
const scrollTo = (page, x, y) => page.evaluate(([x, y]) => (window.scrollTo(x, y), window.__vproof ? window.__vproof.nextFrame() : true), [x, y]);
const scrollPos = (page) => page.evaluate(() => [scrollX, scrollY]);

// A screenshot of a rectangle of the viewport (CSS px), decoded; null when nothing of it is on screen.
async function shotOf(page, rect) {
  const vp = page.viewportSize();
  const x = Math.max(0, Math.floor(rect.x));
  const y = Math.max(0, Math.floor(rect.y));
  const w = Math.min(vp.width, Math.ceil(rect.x + rect.w)) - x;
  const h = Math.min(vp.height, Math.ceil(rect.y + rect.h)) - y;
  if (w < 1 || h < 1) return null;
  const buf = await page.screenshot({ clip: { x, y, width: w, height: h } }).catch(() => null);
  return buf ? decodePng(buf) : null;
}

// ---- the held frame ------------------------------------------------------------------------------------

// Do both runs of a crossing show there? The crossing's pixels are read with both inks hidden, then with each
// one shown alone: a run that changes nothing there is hidden by whatever lies over it. Only crossings wholly on
// screen are read here; the screens below are reached by the sweep in readScreen.
async function readCrossings(page, m, frame, movingNodes) {
  const out = [];
  const vp = page.viewportSize();
  const [sx, sy] = await scrollPos(page);
  let read = 0;
  for (const p of m.pairs) {
    const A = m.inks[p.a];
    const B = m.inks[p.b];
    const item = {
      texts: [A.text, B.text],
      sources: [...new Set([A.source, B.source].filter(Boolean))],
      box: p.box,
      ix: p.ix,
      iy: p.iy,
      frame: frame === "rest" && sy > 0 && (A.fixed || B.fixed) ? "scrolled" : frame,
      at: Math.round(sy),
      pinned: !!(A.fixed || B.fixed),
      moving: !!(A.moving || B.moving || movingNodes.has(A.node) || movingNodes.has(B.node)),
      visible: null,
      checked: false,
    };
    out.push(item);
    const rect = { x: p.region.x - sx, y: p.region.y - sy, w: Math.max(2, p.region.w), h: Math.max(2, p.region.h) };
    if (rect.x < 0 || rect.y < 0 || rect.x + rect.w > vp.width || rect.y + rect.h > vp.height || read >= PAIR_LIMIT) continue;
    read++;
    await hideInk(page, [A.node, B.node]);
    const none = await shotOf(page, rect);
    await hideInk(page, [B.node]);
    const onlyA = await shotOf(page, rect);
    await hideInk(page, [A.node]);
    const onlyB = await shotOf(page, rect);
    await showInk(page);
    if (!none || !onlyA || !onlyB) continue;
    // Shown means legible there: at least a few pixels, and strokes at 2:1 or more against what lies under them,
    // so a ghost of text behind frosted or translucent glass does not count as text drawn over text.
    const sa = strokeContrast(onlyA, none);
    const sb = strokeContrast(onlyB, none);
    item.visible = { a: sa.changed >= 3 && sa.contrast >= 2, b: sb.changed >= 3 && sb.contrast >= 2 };
    item.strokes = { a: sa.contrast, b: sb.contrast };
    item.checked = true;
  }
  return out;
}

// A new place on the page is read the way a visitor sees it: the page is let go, scrolled, and given time to
// answer (a header that takes its background on scroll, a block that fades in as it enters) before it is held.
async function goTo(page, y) {
  await thaw(page);
  await page.evaluate((y) => window.scrollTo(0, y), y).catch(() => {});
  await page.waitForTimeout(350);
}

// Three screenshots of the screen taken while the page moves freely, right before the last hold on each page: a
// region that differs between any two of them is changing by itself (a fade, a colour, a picture or a layer
// sliding under still text), which no position of the text itself shows. The gaps differ (150 ms, then 70 ms):
// a motion that repeats every gap of one cannot repeat every gap of the other.
const RUNNING = new WeakMap();
const viewShot = (page) => page.screenshot().catch(() => null);

// How many pixels of a region (viewport px) changed across the free looks; null when there are none for this
// place. Identical screenshots are compared as bytes, without decoding.
function changedBetween(page, rect) {
  const run = RUNNING.get(page);
  if (!run || run.shots.some((s) => !s)) return null;
  if (run.same) return 0;
  run.decoded = run.decoded || run.shots.map(decodePng);
  const k = run.decoded[0].w / page.viewportSize().width;
  const cut = (img) => crop(img, rect.x * k, rect.y * k, rect.w * k, rect.h * k);
  const [a, b, c] = run.decoded.map(cut);
  return Math.max(differing(a, b), differing(b, c));
}

// Text read twice, 150 ms apart, then held: what moved between the two looks is moving, requestAnimationFrame
// loops included, which the browser does not list as animations. What is finite is let finish first, so an
// entrance that ends while vproof waits is read where it ends instead of counting as motion. With `running`, the
// screen is photographed at both looks too (see RUNNING).
async function holdAndRead(page, mode, extra = {}, running = false) {
  await page.evaluate(() => window.__vproof.settle(2500)).catch(() => {});
  const first = await measure(page, "text");
  const shots = [];
  if (running) shots.push(await viewShot(page));
  await page.waitForTimeout(150);
  if (running) {
    shots.push(await viewShot(page));
    await page.waitForTimeout(70);
    shots.push(await viewShot(page));
  }
  const held = await freeze(page, 0);
  const m = await measure(page, mode, extra);
  if (running) RUNNING.set(page, { shots, same: shots.every((s) => s && s.equals(shots[0])), at: await scrollPos(page) });
  const moving = new Set();
  const lineKey = (x) => `${x.node}|${x.line}|${x.text}`;
  const firstByLine = new Map(first.inks.map((x) => [lineKey(x), x]));
  for (const x of m.inks) {
    const y = firstByLine.get(lineKey(x));
    if (!y || Math.abs(y.x0 - x.x0) >= 1 || Math.abs(y.y0 - x.y0) >= 1) moving.add(x.node);
  }
  // Kept as the nodes themselves: later readings renumber kit.nodes.
  await page.evaluate((idx) => {
    const k = window.__vproof;
    k.movingRefs = idx.map((i) => k.nodes[i]).filter(Boolean);
  }, [...moving]);
  await page.evaluate(() => window.__vproof.nextFrame()).catch(() => {});
  return { m, moving, held };
}

// Text axe-core could not judge: the pixels behind the visible letters, the letters hidden, against the
// computed text colour at the opacity it is composited with. Before any pixel is read, the text must be there
// to read: drawn on screen and not cut away by its box, not faded out, and still, its pixels the same at two
// free looks. Text that is not drawn is no contrast question; text whose picture changes by itself is looked at,
// not judged.
async function readContrast(page, nodes) {
  const out = [];
  for (const node of nodes.slice(0, CONTRAST_LIMIT)) {
    let info = null;
    // An element off screen is brought there the way a visitor scrolls to it, then read on a held frame.
    for (let attempt = 0; attempt < 2; attempt++) {
      info = await page
      .evaluate((target) => {
        const path = Array.isArray(target) ? target : [target];
        let root = document;
        let el = null;
        for (let i = 0; i < path.length; i++) {
          el = root.querySelector(path[i]);
          if (!el) return { unknown: "the element is gone" };
          if (i < path.length - 1) root = el.shadowRoot || el;
        }
        const k = window.__vproof;
        // Off screen in either direction (below the fold, or past the edge of a row that scrolls sideways): it is
        // brought on screen the way a visitor would, scrolling the page and the row.
        const r0 = el.getBoundingClientRect();
        if (r0.top < 0 || r0.bottom > innerHeight || r0.left < 0 || r0.right > document.documentElement.clientWidth) {
          k.target = el;
          return { away: true };
        }
        // Text that was moving when the frame was held is looked at, not judged: its background changes with it.
        if ((k.movingRefs || []).some((n) => el.contains(n)) || k.inMotion(el)) return { moving: "it was moving when the frame was held" };
        const s = getComputedStyle(el);
        if (s.backgroundClip === "text" || s.webkitBackgroundClip === "text") return { unknown: "the text is painted with a background (background-clip: text)" };
        const sw = document.createElement("i");
        sw.style.cssText = "position:absolute;left:-9999px;width:0;height:0";
        document.body.appendChild(sw);
        const fill = s.webkitTextFillColor && s.webkitTextFillColor !== s.color ? s.webkitTextFillColor : s.color;
        sw.style.color = `color-mix(in srgb, ${fill} 100%, transparent)`;
        const got = getComputedStyle(sw).color;
        sw.remove();
        let m = got.match(/^color\(srgb ([-\d.e]+) ([-\d.e]+) ([-\d.e]+)(?: \/ ([-\d.e]+))?\)$/);
        let colour = null;
        if (m) colour = [+m[1] * 255, +m[2] * 255, +m[3] * 255, m[4] === undefined ? 1 : +m[4]];
        else if ((m = got.match(/^rgba?\(([\d.]+), ([\d.]+), ([\d.]+)(?:, ([\d.]+))?\)$/))) colour = [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : +m[4]];
        if (!colour) return { unknown: "the text colour could not be read" };
        // A wide-gamut colour (oklch, display-p3) comes out of sRGB slightly; the screen clips it, and so does this.
        colour = colour.map((v, i) => (i < 3 ? Math.min(255, Math.max(0, v)) : v));
        const size = parseFloat(s.fontSize);
        const bold = +s.fontWeight >= 700;
        const large = size >= 24 || (size >= 18.66 && bold);
        const range = document.createRange();
        range.selectNodeContents(el);
        const rects = [...range.getClientRects()].filter((r) => r.width >= 1 && r.height >= 1);
        // No box at all: nothing of this text is drawn, so there is no contrast for a visitor to struggle with.
        if (!rects.length) return { covered: "it has no box" };
        // What a visitor can see of it: each line cut by every box that clips it and by the screen. Cut off by a box
        // the visitor can scroll, it is scrolled to; cut off by one that hides what overflows it (a card whose pills
        // slide in on hover), it is not drawn now, and there is nothing to read.
        const cuts = rects.map((r) => k.seenOf(el, r));
        const seen = cuts.map((c) => c.seen).filter(Boolean);
        if (!seen.length) {
          k.target = el;
          return cuts.some((c) => c.scrolls) ? { away: true } : { covered: "the box it sits in hides it" };
        }
        // Opacity on the element or any ancestor fades its letters as drawn (axe-core counts it the same way).
        const opacity = k.opacityOf(el);
        if (opacity < 0.02) return { covered: "it is faded out" };
        colour[3] *= opacity;
        const x0 = Math.min(...seen.map((r) => r.left));
        const y0 = Math.min(...seen.map((r) => r.top));
        const x1 = Math.max(...seen.map((r) => r.right));
        const y1 = Math.max(...seen.map((r) => r.bottom));
        // What lies at the middle of the largest visible piece, asked of the text's own tree: anything that is not the
        // text's element (or inside it, or around it) lies on top of it there.
        const big = seen.reduce((b, r) => ((r.right - r.left) * (r.bottom - r.top) > (b.right - b.left) * (b.bottom - b.top) ? r : b), seen[0]);
        const tree = el.getRootNode();
        const name = (e) => `${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ""}`;
        const hitAt = (fx, fy) => {
          const h = (tree.elementFromPoint ? tree : document).elementFromPoint(big.left + (big.right - big.left) * fx, big.top + (big.bottom - big.top) * fy);
          return h && h !== el && !el.contains(h) && !h.contains(el) ? h : null;
        };
        // The text's own element answers a point at its middle only where it is drawn: clipped by a clip-path or a
        // mask, under something, it does not. Pointer-events off on the text answers no as well, and is not judged.
        const middle = (tree.elementFromPoint ? tree : document).elementFromPoint((big.left + big.right) / 2, (big.top + big.bottom) / 2);
        const self = !!middle && (middle === el || el.contains(middle));
        const over = self ? null : middle ? name(middle) : "nothing";
        // Something that paints, lying on the text: a dialog's backdrop, a frosted header. A visitor sees the text
        // through it, neither the text's colour nor what is behind it, so neither is read; a transparent layer (a
        // link stretched over a card) paints nothing and leaves the text as drawn.
        const alphaOf = (c) => {
          if (!c || c === "transparent") return 0;
          let a = c.match(/\/\s*([\d.]+)(%?)\s*\)$/);
          if (a) return a[2] ? +a[1] / 100 : +a[1];
          a = c.match(/^rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\)$/);
          return a ? +a[1] : 1;
        };
        // A frame, a canvas, a picture or a video paints what its own content draws, which this page cannot read: a
        // cookie dialog in a frame (bbc.com's) dims the page from inside it, with the frame itself transparent.
        const paints = (e) =>
          /^(iframe|frame|embed|object|canvas|video|img|svg)$/i.test(e.tagName) ||
          [null, "::before", "::after"].some((pseudo) => {
            const p = getComputedStyle(e, pseudo);
            if (pseudo && (p.content === "none" || p.content === "normal")) return false;
            return alphaOf(p.backgroundColor) > 0.02 || p.backgroundImage !== "none" || (p.backdropFilter || "none") !== "none";
          });
        let veil = null;
        for (const [fx, fy] of [[0.5, 0.5], [0.2, 0.5], [0.8, 0.5], [0.5, 0.25], [0.5, 0.75]]) {
          for (let e = hitAt(fx, fy); e && !veil && !e.contains(el); e = k.parentOf(e)) if (e instanceof Element && paints(e)) veil = name(e);
          if (veil) break;
        }
        k.target = el;
        const hex = "#" + colour.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
        return { colour, over, veil, source: k.sourceOf ? k.sourceOf(el) : null, textColour: hex + (colour[3] < 1 ? ` at ${Math.round(colour[3] * 100)}%` : ""), needed: large ? 3 : 4.5, rect: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, box: { x: x0 + scrollX, y: y0 + scrollY, w: x1 - x0, h: y1 - y0 } };
      }, node.target)
      .catch((e) => ({ unknown: String(e.message).split("\n")[0] }));
      if (info.away === undefined) break;
      await thaw(page);
      await page.evaluate(() => window.__vproof.target && window.__vproof.target.scrollIntoView({ block: "center", inline: "center" })).catch(() => {});
      await page.waitForTimeout(350);
      await holdAndRead(page, "text", {}, true);
    }
    if (info.away !== undefined) info = { unknown: "the element could not be brought on screen" };
    const target = Array.isArray(node.target) ? node.target.flat(Infinity).join(" ") : String(node.target);
    if (info.moving || info.covered) {
      out.push({ target, ...(info.moving ? { moving: info.moving } : { covered: info.covered }) });
      continue;
    }
    if (info.unknown) {
      out.push({ target, unknown: info.unknown });
      continue;
    }
    if (info.veil) {
      out.push({ target, covered: `${info.veil} paints over it` });
      continue;
    }
    // Still: the text's region the same at the two free looks before the hold. A fade, a colour turning, a layer
    // sliding under still letters all change it, and a number read from one instant of them would be a guess.
    const at = await scrollPos(page);
    const run = RUNNING.get(page);
    const changed = run && run.at[0] === at[0] && run.at[1] === at[1] ? changedBetween(page, info.rect) : null;
    if (changed === null) {
      out.push({ target, unknown: "the place was not looked at twice before it was held" });
      continue;
    }
    if (changed > 2) {
      out.push({ target, moving: `its pixels changed by themselves (${changed} between two free looks)` });
      continue;
    }
    // Every other letter on the page is hidden in both looks, so the background is what the text is drawn on,
    // never another run of text crossing it (that crossing is a defect of its own).
    await page.evaluate(() => (window.__vproof.hideAllBut(window.__vproof.target), window.__vproof.nextFrame()));
    const shown = await shotOf(page, info.rect);
    await page.evaluate(() => (window.__vproof.hideAll(), window.__vproof.nextFrame()));
    const hidden = await shotOf(page, info.rect);
    await showInk(page);
    const c = shown && hidden ? maskedContrast(info.colour, shown, hidden) : null;
    if (c) out.push({ target, source: info.source || null, ratio: c.ratio, worst: c.worst, needed: info.needed, textColour: info.textColour, under: c.under, box: info.box });
    else if (!hidden) out.push({ target, unknown: "its box could not be photographed" });
    else {
      // The letters changed no pixel. Over a colour far from theirs, they would show if they were drawn: something
      // opaque lies on them. Over a colour close to theirs, they may be drawn in it (unreadable) or not drawn at
      // all; the shape of the page decides: only when the text's own element answers at its middle are they read
      // for what they are, the text colour against the pixels behind it.
      const under = dominant(hidden, 0, 1);
      const gap = Math.max(...[0, 1, 2].map((i) => Math.abs(under.rgb[i] - info.colour[i])));
      if (gap > 12) out.push({ target, covered: "something opaque lies on it" });
      else if (info.over) out.push({ target, covered: `the page shows ${info.over} at its middle` });
      else {
        const t = textContrast(info.colour, hidden);
        out.push({ target, source: info.source || null, ratio: t.ratio, worst: t.worst, needed: info.needed, textColour: info.textColour, under: under.colour, box: info.box });
      }
    }
  }
  return out;
}

let AXE_SOURCE = null;
async function runAxe(page, axePath) {
  if (!AXE_SOURCE) AXE_SOURCE = readFileSync(axePath, "utf8");
  // Evaluated, not added as a <script>: the page's Content-Security-Policy stays as the visitor gets it.
  if (!(await page.evaluate(() => !!window.axe))) await page.evaluate(AXE_SOURCE);
  return page.evaluate(async (tags) => {
    // preload off: axe-core would otherwise fetch the page's style sheets itself, and a cross-origin sheet then
    // prints a CORS error into the console that the page never caused.
    const result = await window.axe.run(document, { runOnly: { type: "tag", values: tags }, resultTypes: ["violations", "incomplete"], preload: false });
    const flat = (n) => (Array.isArray(n.target) ? n.target.flat(Infinity).join(" ") : String(n.target));
    const elOf = (n) => {
      try {
        return typeof n.target[0] === "string" && n.target.length === 1 ? document.querySelector(n.target[0]) : null;
      } catch {}
      return null;
    };
    const boxOf = (n) => {
      const el = elOf(n);
      const r = el && el.getBoundingClientRect();
      return r && r.width ? { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height } : null;
    };
    const map = (v, all) => ({
      id: v.id,
      impact: v.impact,
      help: v.help,
      url: v.helpUrl,
      count: v.nodes.length,
      nodes: (all ? v.nodes : v.nodes.slice(0, 6)).map((n) => {
        const el = elOf(n);
        return {
          target: all ? n.target : flat(n).slice(0, 160),
          source: el && window.__vproof && window.__vproof.sourceOf ? window.__vproof.sourceOf(el) : null,
          summary: (n.failureSummary || "").replace(/\s+/g, " ").trim().slice(0, 300),
          reason: (n.any && n.any[0] && n.any[0].data && n.any[0].data.messageKey) || null,
          box: boxOf(n),
        };
      }),
    });
    return { violations: result.violations.map((v) => map(v, false)), incomplete: result.incomplete.map((v) => map(v, v.id === "color-contrast")) };
  }, WCAG);
}

// The largest session window of shifts without recent input (gaps under 1 s, windows under 5 s), as the
// web-vitals definition of cumulative layout shift has it.
function clsOf(shifts) {
  let best = 0, sum = 0, start = -Infinity, last = -Infinity;
  for (const s of shifts.filter((x) => !x.input).sort((a, b) => a.t - b.t)) {
    if (s.t - last > 1000 || s.t - start > 5000) {
      sum = 0;
      start = s.t;
    }
    sum += s.value;
    last = s.t;
    best = Math.max(best, sum);
  }
  return Math.round(best * 1000) / 1000;
}

// One look at a screen as the visitor has it: the page held still, then everything read from that one instant.
async function readScreen(page, opt, axePath, state) {
  const f = state.facts;
  await page.evaluate(() => document.fonts && document.fonts.ready.then(() => true)).catch(() => {});
  await wakeUp(page);
  await settle(page, 300);
  const { m, moving: movingNodes, held } = await holdAndRead(page, "full");
  state.title = m.title;
  state.shadowRoots = m.shadowRoots;
  state.inventory = m.inventory;
  state.theme = m.theme;
  state.held = { moving: held.moving, movingText: movingNodes.size };
  f.overflow = m.overflow;
  f.broken = m.broken;
  f.hidden = m.hidden;
  f.clipped = m.clipped.map((c) => ({ ...c, moving: c.moving || movingNodes.has(c.node) }));

  // The evidence: the whole page as it stood.
  const height = m.height;
  state.page = { width: m.vw, height, scrollWidth: m.scrollWidth, shotHeight: Math.min(height, MAX_SHOT_HEIGHT) };
  await page.screenshot({ path: join(opt.out, state.shot), fullPage: true, clip: { x: 0, y: 0, width: m.vw, height: Math.min(height, MAX_SHOT_HEIGHT) } });

  // The colour under the phone's bar, from the top edge's pixels.
  await scrollTo(page, 0, 0);
  const strip = await shotOf(page, { x: 0, y: 0, w: m.vw, h: 2 });
  if (strip) state.theme.strip = dominant(strip);

  // Crossings of text, screen by screen: the first as held, then down the page in overlapping steps, each place
  // settled before it is read. One more place is computed rather than stepped to: the scroll at which the first
  // line of text slides under a run pinned to the screen (a transparent header writes its words over it there).
  const crossings = new Map();
  const keep = (list) => {
    for (const c of list) {
      const k = `${[...c.texts].sort().join("\u0000")}|${Math.round(c.box.x)}|${Math.round(c.box.y)}`;
      const prev = crossings.get(k);
      if (!prev || (!prev.checked && c.checked)) crossings.set(k, c);
    }
  };
  keep(await readCrossings(page, m, "rest", movingNodes));
  const maxScroll = Math.max(0, height - m.vh);
  const stepBy = Math.max(1, Math.round(m.vh * 0.8));
  const places = [];
  for (let y = stepBy, k = 0; y - stepBy < maxScroll && k < 10; y += stepBy, k++) places.push(Math.min(y, maxScroll));
  let moment = null;
  for (const P of m.inks.filter((x) => x.fixed)) {
    for (const L of m.inks) {
      if (L.fixed || L.y0 <= P.y1 || Math.min(P.x1, L.x1) - Math.max(P.x0, L.x0) <= 1) continue;
      const need = (L.y0 + L.y1) / 2 - (P.y0 + P.y1) / 2;
      if (need > 0 && need <= maxScroll && (moment === null || need < moment)) moment = need;
    }
  }
  if (moment !== null) places.unshift(Math.round(moment));
  for (const y of [...new Set(places)]) {
    await goTo(page, y);
    const { m: t, moving } = await holdAndRead(page, "text");
    keep(await readCrossings(page, t, "rest", moving));
  }
  f.overlaps = [...crossings.values()];
  f.overlapsUnchecked = f.overlaps.filter((c) => !c.checked).length;
  // axe-core and the contrast reading start at the top, held again, with the two free looks contrast needs.
  await goTo(page, 0);
  await holdAndRead(page, "text", {}, true);
  if (axePath) {
    try {
      const axe = await Promise.race([runAxe(page, axePath), new Promise((_, no) => setTimeout(() => no(new Error("axe-core did not finish in 90 s")), 90_000))]);
      const contrastNodes = (axe.incomplete.find((r) => r.id === "color-contrast") || { nodes: [] }).nodes;
      f.axe = { violations: axe.violations, incomplete: axe.incomplete.map((r) => ({ ...r, nodes: r.nodes.slice(0, 6).map((n) => ({ ...n, target: Array.isArray(n.target) ? n.target.flat(Infinity).join(" ") : n.target })) })) };
      f.contrast = await readContrast(page, contrastNodes);
      const left = contrastNodes.length - Math.min(contrastNodes.length, CONTRAST_LIMIT);
      for (let i = 0; i < left; i++) f.contrast.push({ target: "(over the limit)", unknown: `more than ${CONTRAST_LIMIT} elements to read` });
    } catch (e) {
      f.axe = { violations: [], incomplete: [], failed: String(e.message).split("\n")[0] };
    }
  } else if (!state.narrowOnly) f.axe = { violations: [], incomplete: [], failed: `axe-core not found; run npm install --prefix "${HERE}"` };
  const shifts = await page.evaluate(() => window.__vproof.shifts);
  f.cls = { value: clsOf(shifts), shifts: shifts.length };
  await thaw(page);
  return m;
}

// WCAG 1.4.12: the spacing a reader may set must not cut text off or draw it over other text.
async function readTextSpacing(page, base) {
  const before = new Set(base.clipped.map((c) => c.text));
  const pairsBefore = new Set(base.pairs.map((p) => [base.inks[p.a].text, base.inks[p.b].text].sort().join("\u0000")));
  await page.evaluate((css) => {
    window.__vproof.undoSpacing = window.__vproof.adopt(css);
    window.scrollTo(0, 0);
  }, TEXT_SPACING);
  await settle(page, 250);
  await freeze(page, 600);
  const m = await measure(page, "text");
  const fresh = { ...m, pairs: m.pairs.filter((p) => !pairsBefore.has([m.inks[p.a].text, m.inks[p.b].text].sort().join("\u0000"))) };
  const crossings = await readCrossings(page, fresh, "spacing", new Set());
  await thaw(page);
  await page.evaluate(() => window.__vproof.undoSpacing && window.__vproof.undoSpacing()).catch(() => {});
  await settle(page, 150);
  return { clipped: m.clipped.filter((c) => !before.has(c.text) && !c.ellipsis), crossings: crossings.filter((c) => c.checked) };
}

// ---- pressing things -----------------------------------------------------------------------------------

// The controls on the same visual row as `self`: the whole declared group (a tablist is the row you pick in
// even when it wraps), or the plain parent's controls that share a line with it.
const rowOf = (controls, self) =>
  controls.filter((x) => x.group === self.group && (self.declared || (x.y < self.y + self.h && self.y < x.y + x.h)));

const NOT_REACHED = /^the press budget ran out|^the per-row cap/;
function coverageOf(ledger) {
  const all = [...ledger.values()].map((e) => (e.status === "eligible" ? { ...e, status: "skipped", reason: "not reached" } : e));
  const reasons = {};
  for (const e of all) if (e.status !== "tested") reasons[e.reason] = (reasons[e.reason] || 0) + 1;
  const eligible = all.filter((e) => e.kind);
  const tested = all.filter((e) => e.status === "tested");
  return {
    discovered: all.length,
    eligible: eligible.length,
    tested: tested.length,
    skipped: all.length - tested.length,
    blocked: all.filter((e) => e.status === "blocked").length,
    failed: all.filter((e) => e.status === "failed").length,
    notReached: eligible.filter((e) => e.status === "skipped" && NOT_REACHED.test(e.reason)).length,
    shadow: all.filter((e) => e.shadow).length,
    reasons,
    controls: all.map(({ key, name, role, kind, status, reason, shadow }) => ({ key, name, role, kind, status, reason: reason || null, shadow: !!shadow })),
  };
}

// Press every control that can be exercised without leaving a trace and watch the row it sits in. A row that
// moves under the pointer is a defect; anything else that moved is noted, not judged.
//
// A move counts when layout moved the control: its position on screen plus whatever inner scrollers scrolled
// (a carousel that brings the picked item into view has moved nothing), and its offset position, which leaves
// transforms out (a sphere that turns its labels toward you has moved nothing either). Both must agree. One
// more move counts: the page got shorter and the browser pulled the scroll back, so the row left the finger
// without layout moving it. Cumulative Layout Shift never sees any of these: shifts within 500 ms of a click
// carry hadRecentInput and are left out of the score by definition.
//
// A control something else lies on is not pressed at all: the press would land on that something, and the
// report names it. Every row starts from the page as first loaded, so the order rows are tried in cannot hide a
// jump. A toggle, a disclosure or a select is put back after its press; one that will not go back costs a reload.
async function explore(page, url, controls, where, opt, ex) {
  const ledger = new Map(
    controls.map((c) => [c.key, { key: c.key, name: c.name, role: c.role, kind: c.kind, shadow: c.shadow, status: c.kind ? "eligible" : "skipped", reason: c.kind ? null : c.skip }]),
  );
  const skip = (key, reason, status = "skipped") => {
    const e = ledger.get(key);
    if (e && e.status !== "tested") Object.assign(e, { status, reason });
  };
  const groups = new Map();
  for (const c of controls.filter((c) => c.kind)) {
    if (!groups.has(c.group)) groups.set(c.group, []);
    groups.get(c.group).push(c);
  }
  const reload = async () => {
    await load(page, url);
    await settle(page, 300);
    return (await measure(page, "tag")).controls;
  };
  const budgetReason = `the press budget ran out (--max-acts ${opt.maxActs})`;
  let budget = opt.maxActs;
  let first = true;
  for (const members of groups.values()) {
    const label = members.slice(0, 3).map((c) => quote(c.name || c.role)).join(", ") + (members.length > 3 ? ", …" : "");
    if (budget <= 0) {
      for (const m of members) skip(m.key, budgetReason);
      continue;
    }
    const idxOf = new Map(members.map((m) => [m.key, m.idx]));
    const retag = (fresh) => {
      for (const m of members) {
        const f = fresh.find((x) => x.key === m.key);
        idxOf.set(m.key, f ? f.idx : null);
      }
    };
    if (!first) retag(await reload());
    first = false;
    const start = page.url();
    const moves = [];
    let shots = null;
    let elsewhere = 0;
    let stop = null;
    for (const [i, c] of members.entries()) {
      if (stop) {
        skip(c.key, stop);
        continue;
      }
      if (i >= opt.perRow) {
        skip(c.key, `the per-row cap (--per-row ${opt.perRow})`);
        continue;
      }
      if (budget <= 0) {
        skip(c.key, budgetReason);
        continue;
      }
      const idx = idxOf.get(c.key);
      const sel = `[data-vproof="${idx}"]`;
      if (idx === null || idx === undefined || !(await page.$(sel))) {
        skip(c.key, "gone from the page before its turn");
        continue;
      }
      await page.$eval(sel, (el) => el.scrollIntoView({ block: "center", inline: "nearest" })).catch(() => {});
      await settle(page);
      let look = await measure(page, "controls");
      let before = look.controls;
      const self0 = before.find((x) => x.idx === idx);
      if (!self0) {
        skip(c.key, "gone from the page before its turn");
        continue;
      }
      if (self0.reached === false) {
        skip(c.key, `${self0.blockedBy} lies on top of it`, "blocked");
        ex.blocked.push({ key: c.key, name: c.name, role: c.role, by: self0.blockedBy, opacity: self0.opacity });
        continue;
      }
      const rowKeys = new Set(rowOf(before, self0).map((x) => x.key));
      // A row that moves with nobody touching it (an orbit, a marquee, an auto-advancing carousel) cannot be
      // judged by a press: it is looked at twice first, and left alone if it drifts.
      await page.waitForTimeout(300);
      const again = (await measure(page, "controls")).controls;
      const drifts = before
        .filter((x) => rowKeys.has(x.key))
        .some((x) => {
          const y = again.find((z) => z.idx === x.idx);
          return y && (Math.abs(y.ax - x.ax) >= 1 || Math.abs(y.ay - x.ay) >= 1);
        });
      if (drifts) {
        ex.notes.push({ class: "moves-by-itself", what: `the row ${label} moves with nobody touching it; not pressed` });
        stop = "its row moves with nobody touching it";
        skip(c.key, stop);
        continue;
      }
      // One press, or one choice per option of a select.
      let steps;
      let restore = null;
      if (c.kind === "choose") {
        const { values, original } = await page.$eval(sel, (el) => ({ values: [...el.options].filter((o) => !o.disabled).map((o) => o.value), original: el.value }));
        steps = values
          .filter((v) => v !== original)
          .slice(0, opt.perRow)
          .map((v) => ({ name: `${c.name}: ${v}`, run: () => page.selectOption(sel, v, { timeout: 3000 }) }));
        restore = () => page.selectOption(sel, original, { timeout: 3000 });
        if (!steps.length) {
          skip(c.key, "a select with nothing else to choose");
          continue;
        }
      } else {
        steps = [{ name: c.name, run: () => page.click(sel, { timeout: 3000, noWaitAfter: true }) }];
        if (c.kind === "toggle" || c.kind === "disclose") {
          // Put back the way a visitor does. A menu or dialog the press opened is closed with Escape first: a modal
          // one takes the pointer from everything outside it, its own button included, so a second click would
          // wait out its timeout and the page would be reloaded for nothing. A toggle is pressed again.
          const expanded = () => page.$eval(sel, (el) => el.getAttribute("aria-expanded")).catch(() => null);
          restore = async () => {
            if (c.kind === "disclose" && (await expanded()) === "true") {
              await page.keyboard.press("Escape");
              await settleStable(page);
              if ((await expanded()) !== "true") return;
            }
            await page.click(sel, { timeout: 3000, noWaitAfter: true }).catch(() => {});
            if (c.kind === "disclose" && (await expanded()) === "true") await page.keyboard.press("Escape");
          };
        }
      }
      let measured = 0;
      let failure = null;
      for (const step of steps) {
        if (budget <= 0) break;
        budget--;
        const vp = page.viewportSize();
        const row = before.filter((x) => rowKeys.has(x.key));
        const self = before.find((x) => x.key === c.key) || self0;
        const left = Math.max(0, Math.min(...row.map((x) => x.x)) - 24);
        const top = Math.max(0, Math.min(...row.map((x) => x.y)) - 24);
        const clip = {
          x: left,
          y: top,
          width: Math.max(40, Math.min(vp.width, Math.max(...row.map((x) => x.x + x.w)) + 24) - left),
          height: Math.max(40, Math.min(vp.height, Math.max(...row.map((x) => x.y + x.h)) + 24) - top),
        };
        const shotBefore = await page.screenshot({ clip }).catch(() => null);
        await page.evaluate(() => window.__vproof && window.__vproof.snapBoxes && window.__vproof.snapBoxes()).catch(() => {});
        const t0 = await page.evaluate(() => performance.now()).catch(() => 0);
        try {
          await step.run();
        } catch (e) {
          const msg = String(e.message);
          const by = (msg.match(/(<[^\n]{1,200}?>)[^\n]*intercepts pointer events/) || [])[1];
          failure = by ? `${by} lies on top of it` : msg.split("\n")[0];
          if (by) ex.blocked.push({ key: c.key, name: c.name, role: c.role, by, opacity: self.opacity });
          else ex.notes.push({ class: "act-failed", what: `could not press ${quote(step.name)}: ${failure}` });
          break;
        }
        await settleStable(page);
        if (page.url() !== start) {
          ex.notes.push({ class: "act-navigated", what: `pressing ${quote(step.name)} left the page for ${page.url()}` });
          stop = "the page was left on an earlier press in this row";
          failure = "pressing it left the page";
          break;
        }
        const after = await measure(page, "controls");
        const inp = await page.evaluate((t0) => Math.max(0, ...window.__vproof.events.filter((e) => e.t >= t0 - 1).map((e) => e.duration)), t0).catch(() => 0);
        if (inp > 200) ex.slow.push({ name: step.name, inp });
        // The browser pulled the scroll back because the page got shorter: what was under the finger moved.
        const clamp = after.page.scrollY < look.page.scrollY - 1 && after.page.scrollY >= after.page.scrollHeight - after.page.vh - 1;
        const find = (x) => after.controls.find((y) => x.key === y.key);
        const delta = (x) => {
          const y = find(x);
          if (!y) return null;
          const d = { dx: r1(y.ax - x.ax), dy: r1(y.ay - x.ay) };
          const laidOut = x.lx === null || y.lx === null || Math.abs(y.lx - x.lx) >= 1 || Math.abs(y.ly - x.ly) >= 1;
          return laidOut || clamp ? d : { dx: 0, dy: 0 };
        };
        const big = (d) => !!d && (Math.abs(d.dx) >= 1 || Math.abs(d.dy) >= 1);
        const d = delta(self);
        const rowMoves = row.filter((x) => x.key !== self.key).map(delta).filter(big);
        if (big(d) || rowMoves.length) {
          const worst = [d, ...rowMoves].filter(Boolean).reduce((w, m) => Math.max(w, Math.abs(m.dx), Math.abs(m.dy)), 0);
          const cause = clamp ? null : await page.evaluate(() => (window.__vproof && window.__vproof.jumpCause ? window.__vproof.jumpCause() : null)).catch(() => null);
          moves.push({ name: step.name, kind: c.kind, dx: d ? d.dx : null, dy: d ? d.dy : null, worst: r1(worst), self: big(d), clamp, cause: cause ? cause.what : null, source: (cause && cause.source) || self.source || null });
          if (!shots && shotBefore) {
            const shotAfter = await page.screenshot({ clip }).catch(() => null);
            if (shotAfter) {
              const n = ex.rows.length + 1;
              shots = { before: `shots/${where.viewport}-${where.scheme}-row${n}-before.png`, after: `shots/${where.viewport}-${where.scheme}-row${n}-after.png` };
              writeFileSync(join(opt.out, shots.before), shotBefore);
              writeFileSync(join(opt.out, shots.after), shotAfter);
            }
          }
        } else {
          await page.evaluate(() => { if (window.__vproof) window.__vproof.boxSnap = null; }).catch(() => {});
        }
        elsewhere += before.filter((x) => !rowKeys.has(x.key)).map(delta).filter(big).length;
        measured++;
        before = after.controls;
        look = after;
      }
      if (measured) {
        Object.assign(ledger.get(c.key), { status: "tested", reason: null });
      } else if (failure && / lies on top of it$/.test(failure)) {
        skip(c.key, failure, "blocked");
      } else if (failure === "pressing it left the page") {
        skip(c.key, failure);
      } else {
        skip(c.key, failure ? `could not be pressed: ${failure}` : "not reached", failure ? "failed" : "skipped");
      }
      if (stop) continue;
      if (restore) {
        try {
          await restore();
          await settleStable(page);
        } catch {}
        const now = (await measure(page, "controls")).controls.find((x) => x.key === c.key);
        if (!now || now.state !== self0.state) {
          ex.notes.push({ class: "restore-failed", what: `${quote(c.name)} did not return to its first state; the page was reloaded` });
          retag(await reload());
        }
      }
    }
    if (moves.length) ex.rows.push({ label, keys: members.map((m) => m.key), moves, shots });
    if (elsewhere) ex.notes.push({ class: "moved-elsewhere", what: `using the row ${label} moved ${elsewhere} other control position(s)` });
  }
  return coverageOf(ledger);
}

// WCAG 2.4.7 and 2.4.11 by keyboard: each Tab stop is looked at focused, then again after focus left it. A stop
// whose pixels do not change shows no focus at all. A stop that changes by itself while looked at is not judged.
async function readFocus(page) {
  const out = { stops: 0, invisible: [], obscured: [], unknown: 0 };
  const seen = new Set();
  const vp = page.viewportSize();
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press("Tab");
    await page.waitForTimeout(180);
    const info = await page
      .evaluate(() => {
        const k = window.__vproof;
        const el = k.deepActive();
        if (!el || el === document.body || el === document.documentElement) return null;
        k.focused = el;
        const r = el.getBoundingClientRect();
        const name = (el.getAttribute("aria-label") || el.innerText || el.getAttribute("title") || el.getAttribute("value") || "").replace(/\s+/g, " ").trim().slice(0, 60);
        const role = el.getAttribute("role") || el.tagName.toLowerCase();
        const root = el.getRootNode();
        const at = (x, y) => (root.elementFromPoint ? root.elementFromPoint(x, y) : document.elementFromPoint(x, y));
        let covered = 0, tried = 0, by = null;
        for (const [fx, fy] of [[0.5, 0.5], [0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) {
          const x = r.left + r.width * fx, y = r.top + r.height * fy;
          if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue;
          tried++;
          const top = at(x, y);
          if (top && top !== el && !el.contains(top) && !top.contains(el)) {
            covered++;
            by = by || `${top.tagName.toLowerCase()}${top.id ? "#" + top.id : ""}`;
          }
        }
        return { key: `${role}|${name}|${Math.round(r.left + scrollX)},${Math.round(r.top + scrollY)}`, name, role, rect: { x: r.left, y: r.top, w: r.width, h: r.height }, box: { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height }, obscuredBy: tried && covered === tried ? by : null };
      })
      .catch(() => null);
    if (!info || seen.has(info.key)) break;
    seen.add(info.key);
    out.stops++;
    if (info.rect.w < 1 || info.rect.h < 1) continue;
    if (info.obscuredBy) out.obscured.push({ name: info.name, role: info.role, by: info.obscuredBy, box: info.box });
    const pad = 8;
    const x0 = Math.max(0, info.rect.x - pad), y0 = Math.max(0, info.rect.y - pad);
    const rect = { x: x0, y: y0, w: Math.min(vp.width, info.rect.x + info.rect.w + pad) - x0, h: Math.min(vp.height, info.rect.y + info.rect.h + pad) - y0 };
    const f1 = await shotOf(page, rect);
    await page.waitForTimeout(120);
    const f2 = await shotOf(page, rect);
    if (!f1 || !f2) continue;
    if (differing(f1, f2) > 2) {
      out.unknown++;
      continue;
    }
    await page.evaluate(() => window.__vproof.focused && window.__vproof.focused.blur());
    await page.waitForTimeout(180);
    const u = await shotOf(page, rect);
    if (u && differing(f1, u) <= 2) out.invisible.push({ name: info.name, role: info.role, box: info.box });
    await page.evaluate(() => window.__vproof.focused && window.__vproof.focused.focus({ preventScroll: true })).catch(() => {});
  }
  return out;
}

// A jump on hover: the controls of the first screen, each pointed at in turn, layout positions read before and
// while the pointer is over it, minus whatever moves by itself.
async function readHover(page) {
  const vp = page.viewportSize();
  const tagged = (await measure(page, "tag")).controls.filter((c) => c.y >= 0 && c.y + c.h <= vp.height && c.reached !== false).slice(0, 24);
  const pos = async () => new Map((await measure(page, "controls")).controls.map((c) => [c.key, c]));
  await page.mouse.move(1, 1);
  await page.waitForTimeout(120);
  const a = await pos();
  await page.waitForTimeout(200);
  const b = await pos();
  const drifting = new Set([...a.keys()].filter((k) => b.has(k) && (Math.abs(a.get(k).ax - b.get(k).ax) >= 1 || Math.abs(a.get(k).ay - b.get(k).ay) >= 1)));
  const moves = [];
  for (const c of tagged) {
    await page.mouse.move(1, 1);
    await page.waitForTimeout(100);
    const p0 = await pos();
    const ok = await page.hover(`[data-vproof="${c.idx}"]`, { timeout: 1500 }).then(() => true).catch(() => false);
    if (!ok) continue;
    await page.waitForTimeout(160);
    const p1 = await pos();
    const moved = [];
    let worst = 0;
    for (const [k, x] of p0) {
      if (k === c.key || drifting.has(k)) continue;
      const y = p1.get(k);
      if (!y || x.lx === null || y.lx === null) continue;
      const d = Math.max(Math.abs(y.lx - x.lx), Math.abs(y.ly - x.ly));
      if (d >= 1) {
        moved.push(x.name || x.role);
        worst = Math.max(worst, d);
      }
    }
    if (moved.length) moves.push({ hovered: c.name || c.role, moved: moved.slice(0, 6), worst: r1(worst) });
  }
  await page.mouse.move(1, 1);
  return { tried: tagged.length, moves };
}

// ---- one run -------------------------------------------------------------------------------------------

export async function capture(url, opt) {
  const pw = loadPlaywright();
  const engine = pw[opt.browser];
  if (!engine) throw new Error(`unknown browser ${opt.browser}`);
  const args = opt.browser === "chromium" && platform() === "linux" ? ["--font-render-hinting=none"] : [];
  // Scrollbars are drawn, as on Windows and most Linux desktops: a 100vw block is then wider than the window.
  // A phone viewport keeps its overlay scrollbar either way.
  const browser = await launch(engine, opt.browser, { headless: !opt.headed, args, ignoreDefaultArgs: opt.browser === "chromium" ? ["--hide-scrollbars"] : undefined });
  const axePath = resolveAxe();
  const pwPkg = playwrightPackage();
  const narrow = opt.narrow !== false;
  const run = {
    tool: "vproof",
    version: VERSION,
    court: COURT_VERSION,
    url,
    sourceSha: opt.sourceSha || null,
    started: new Date().toISOString(),
    host: `${platform()} ${release()}`,
    node: process.version,
    browser: `${opt.browser} ${browser.version()}`,
    playwright: pwPkg ? JSON.parse(readFileSync(pwPkg, "utf8")).version : null,
    args,
    locale: opt.locale,
    axe: axePath ? JSON.parse(readFileSync(join(dirname(axePath), "package.json"), "utf8")).version : null,
    config: {
      viewports: opt.viewports.map((v) => ({ name: v, ...VIEWPORTS[v] })),
      schemes: opt.schemes,
      act: opt.act,
      maxActs: opt.maxActs,
      perRow: opt.perRow,
      narrow,
      storageState: !!opt.storageState,
      motion: { read: "no-preference", pressed: "reduce" },
      scrollbars: opt.browser === "chromium" ? "drawn" : "engine default",
      csp: "enforced",
    },
    viewports: opt.viewports,
    schemes: opt.schemes,
    states: [],
    defects: [],
    observations: [],
    unknowns: [],
  };
  mkdirSync(join(opt.out, "shots"), { recursive: true });
  const origin = new URL(url).origin;
  const sameOrigin = (u) => u === origin || u.startsWith(origin + "/");
  const contextFor = (vp, scheme, motion) =>
    browser.newContext({
      viewport: { width: vp.width, height: vp.height },
      deviceScaleFactor: vp.dpr,
      isMobile: vp.mobile && opt.browser !== "firefox",
      hasTouch: vp.mobile,
      userAgent: vp.mobile ? PHONE_UA[opt.browser] : undefined,
      colorScheme: scheme,
      reducedMotion: motion,
      locale: opt.locale,
      storageState: opt.storageState || undefined,
    });
  // What a visit asks of the network and prints to the console, any origin.
  const listen = (page, f, live) => {
    page.on("pageerror", (e) => live.on && f.console.add(String(e.message || e).slice(0, 300)));
    page.on("console", (msg) => {
      if (!live.on || msg.type() !== "error") return;
      const text = msg.text();
      // The browser echoes every failed request into the console; the request itself is judged from the network.
      if (/^Failed to load resource: /.test(text)) return;
      f.console.add(text.slice(0, 300));
    });
    page.on("response", (r) => {
      if (!live.on || r.status() < 400) return;
      f.network.push({ url: r.url(), status: r.status(), type: r.request().resourceType(), sameOrigin: sameOrigin(r.url()) });
    });
    page.on("requestfailed", (r) => {
      if (!live.on) return;
      const error = (r.failure() && r.failure().errorText) || "failed";
      // A request the page or the browser cancelled (a media range, a prefetch, a reload) is not a failure.
      if (/ABORTED|cancel/i.test(error)) return;
      f.network.push({ url: r.url(), status: null, error, type: r.resourceType(), sameOrigin: sameOrigin(r.url()) });
    });
  };

  const screens = [];
  for (const v of opt.viewports) {
    if (!VIEWPORTS[v] || v === "narrow") throw new Error(`unknown viewport ${v}: use ${Object.keys(VIEWPORTS).filter((k) => k !== "narrow").join(", ")}`);
    for (const scheme of opt.schemes) screens.push({ vpName: v, scheme, narrowOnly: false });
  }
  if (narrow && opt.viewports.some((v) => VIEWPORTS[v].mobile)) screens.push({ vpName: "narrow", scheme: opt.schemes[0], narrowOnly: true });

  for (const { vpName, scheme, narrowOnly } of screens) {
    const vp = VIEWPORTS[vpName];
    const where = { viewport: vpName, scheme };
    const facts = { console: new Set(), network: [], explore: { rows: [], notes: [], slow: [], blocked: [] } };
    const state = { ...where, size: vp, shot: `shots/${vpName}-${scheme}.png`, facts, narrowOnly };
    run.states.push(state);

    // 1. The visit as most visitors have it: motion on, the page's own security policy, a first visit.
    const live = { on: true };
    const ctx = await contextFor(vp, scheme, "no-preference");
    await ctx.addInitScript(`(${KIT})()`);
    const page = await ctx.newPage();
    if (!narrowOnly) listen(page, facts, live);
    const response = await load(page, url);
    const headers = response ? response.headers() : {};
    state.served = { url: page.url(), status: response ? response.status() : null, etag: headers.etag || null, lastModified: headers["last-modified"] || null };
    const m = await readScreen(page, opt, narrowOnly ? null : axePath, state);
    if (!narrowOnly) {
      const spacing = await readTextSpacing(page, m);
      facts.spacing = { clipped: spacing.clipped };
      facts.overlaps.push(...spacing.crossings);
    }
    live.on = false;
    await ctx.close();

    // 2. Pressing, with motion reduced so a moving row holds still for the press; keyboard and pointer on a desktop.
    if (!narrowOnly) {
      const live2 = { on: true };
      const ctx2 = await contextFor(vp, scheme, "reduce");
      await ctx2.addInitScript(`(${KIT})()`);
      const page2 = await ctx2.newPage();
      listen(page2, facts, live2);
      await load(page2, url);
      await settle(page2, 300);
      if (!vp.mobile) {
        facts.focus = await readFocus(page2);
        await load(page2, url);
        await settle(page2, 300);
        facts.hover = await readHover(page2);
        await load(page2, url);
        await settle(page2, 300);
      }
      const controls = (await measure(page2, "tag")).controls;
      if (opt.act) {
        state.coverage = await explore(page2, url, controls, where, opt, facts.explore);
      } else {
        const ledger = new Map(controls.map((c) => [c.key, { key: c.key, name: c.name, role: c.role, kind: c.kind, shadow: c.shadow, status: "skipped", reason: c.kind ? "--no-act: nothing was pressed" : c.skip }]));
        state.coverage = coverageOf(ledger);
      }
      live2.on = false;
      await ctx2.close();
    }
    facts.console = [...facts.console];
  }
  await browser.close();
  run.finished = new Date().toISOString();
  const j = judge(run);
  run.defects = j.defects;
  run.observations = j.observations;
  run.unknowns = j.unknowns;
  return run;
}

// ---- receipt -------------------------------------------------------------------------------------------

const toolFingerprint = () => ({
  name: "vproof",
  version: VERSION,
  court: COURT_VERSION,
  sha256: Object.fromEntries(TOOL_FILES.map((f) => [f, sha256(join(HERE, f))])),
});

const sigCounts = (defects) => Object.fromEntries(defects.map((d) => [d.sig, d.count || 1]).sort(([a], [b]) => a.localeCompare(b)));

// JSON with every object's keys in one order, so two copies of the same facts compare equal as text.
const canon = (x) => JSON.stringify(x, (k, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : v));
const readJson = (p) => (existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : null);

// The receipt is run.json's summary plus the verdict and the evidence list; `vproof verify` builds it again from
// the sealed run.json and compares every part but the tool's fingerprint, which describes the copy that sealed it.
function receiptOf(run, verdict, evidence) {
  return {
    schema: RECEIPT_SCHEMA,
    tool: toolFingerprint(),
    target: { url: run.url, sourceSha: run.sourceSha, served: run.states.map((s) => ({ viewport: s.viewport, scheme: s.scheme, ...s.served })) },
    environment: { host: run.host, node: run.node, browser: run.browser, playwright: run.playwright, axe: run.axe, args: run.args, locale: run.locale },
    config: run.config,
    time: { started: run.started, finished: run.finished },
    coverage: run.states.map((s) => ({ viewport: s.viewport, scheme: s.scheme, ...(s.coverage || {}), controls: undefined })),
    defects: { total: run.defects.length, byClass: run.defects.reduce((m, d) => ((m[d.class] = (m[d.class] || 0) + 1), m), {}), sigs: sigCounts(run.defects) },
    unknowns: run.unknowns.map((u) => ({ viewport: u.viewport, scheme: u.scheme, kind: u.kind, count: u.count })),
    verdict,
    evidence,
  };
}

function writeReceipt(dir, run, verdict) {
  const evidence = filesUnder(dir)
    .filter((p) => !p.endsWith("receipt.json"))
    .map((p) => ({ path: relative(dir, p).split("\\").join("/"), bytes: statSync(p).size, sha256: sha256(p) }))
    .sort((x, y) => x.path.localeCompare(y.path));
  const receipt = receiptOf(run, verdict, evidence);
  writeFileSync(join(dir, "receipt.json"), JSON.stringify(receipt, null, 2));
  return receipt;
}

// Three things are checked: that every file is the one sealed; that every part of the receipt is what the sealed
// run.json says (the page, the commit, the machine, the coverage: nothing typed in by hand); and that the
// verdict is the one the court gives for run.json's facts, with the flags the run was given and the run and
// ratchet it was held against, all sealed beside it. A court with other bytes than the one that sealed the run
// cannot recompute it, and says so instead of passing.
export function verify(dir) {
  const receipt = JSON.parse(readFileSync(join(dir, "receipt.json"), "utf8"));
  const problems = [];
  for (const e of receipt.evidence) {
    const p = join(dir, e.path);
    if (!existsSync(p)) problems.push(`missing: ${e.path}`);
    else if (sha256(p) !== e.sha256) problems.push(`changed: ${e.path}`);
  }
  const listed = new Set(receipt.evidence.map((e) => e.path));
  for (const p of filesUnder(dir)) {
    const r = relative(dir, p).split("\\").join("/");
    if (r !== "receipt.json" && !listed.has(r)) problems.push(`not in the receipt: ${r}`);
  }
  const now = toolFingerprint();
  const sealed = (receipt.tool && receipt.tool.sha256) || {};
  const sameSchema = receipt.schema === RECEIPT_SCHEMA;
  const sameCourt = sameSchema && ["court.mjs", "pixels.mjs"].every((f) => sealed[f] && sealed[f] === now.sha256[f]);
  const sameTool = JSON.stringify(now.sha256) === JSON.stringify(sealed);
  const run = readJson(join(dir, "run.json"));
  if (run && sameSchema) {
    const again = receiptOf(run, receipt.verdict, receipt.evidence);
    for (const k of Object.keys(again)) {
      if (k !== "tool" && k !== "verdict" && k !== "evidence" && canon(again[k]) !== canon(receipt[k])) problems.push(`the receipt's ${k} is not what run.json says`);
    }
    for (const k of Object.keys(receipt)) if (!(k in again)) problems.push(`the receipt carries ${k}, which no run writes`);
  }
  let recomputed = null;
  if (sameCourt && run) {
    const j = judge(run);
    const want = JSON.stringify(sigCounts(j.defects));
    if (JSON.stringify((receipt.defects && receipt.defects.sigs) || {}) !== want) problems.push("the receipt's defects are not the ones the court finds in run.json");
    if (JSON.stringify(sigCounts(run.defects)) !== want) problems.push("run.json's defects are not the ones the court finds in its facts");
    const cfg = run.config || {};
    const judged = { ...run, ...j };
    const sealedJson = (rel, label) => {
      if (!rel) return null;
      if (typeof rel !== "string" || !listed.has(rel)) {
        problems.push(`the run's ${label} (${rel}) is not among the sealed evidence files`);
        return null;
      }
      return readJson(join(dir, rel));
    };
    const before = sealedJson(cfg.compare, "compare file");
    const ratchetFile = sealedJson(cfg.ratchet, "ratchet file");
    const v = verdictOf(judged, { fail: !!cfg.fail, strict: !!cfg.strict }, before && compareRuns(before, judged), ratchetFile && ratchetCheck([judged], ratchetFile));
    const claimed = receipt.verdict || {};
    for (const k of new Set([...Object.keys(v), ...Object.keys(claimed)])) {
      if (canon(claimed[k]) !== canon(v[k])) problems.push(`the receipt says ${k} ${canon(claimed[k])}, the facts give ${canon(v[k])}`);
    }
    recomputed = v;
  }
  return { receipt, problems, sameTool, sameCourt, sameSchema, recomputed };
}

// ---- telling people ------------------------------------------------------------------------------------

const coverageLine = (c) =>
  c ? `controls ${c.discovered} found, ${c.eligible} exercisable, ${c.tested} exercised${c.blocked ? `, ${c.blocked} blocked` : ""}${c.failed ? `, ${c.failed} failed` : ""}, ${c.skipped} not exercised` : "read only, nothing pressed";
const summarize = (run) =>
  run.states
    .map((s) => {
      const mine = run.defects.filter((d) => d.viewport === s.viewport && d.scheme === s.scheme);
      const by = {};
      for (const d of mine) by[d.class] = (by[d.class] || 0) + 1;
      const found = mine.length ? Object.entries(by).map(([k, v]) => `${k} ${v}`).join(", ") : "no defects";
      const cands = run.observations.filter((o) => o.candidate && o.viewport === s.viewport && o.scheme === s.scheme).length;
      const unk = (run.unknowns || []).filter((u) => u.viewport === s.viewport && u.scheme === s.scheme).reduce((n, u) => n + u.count, 0);
      return `  ${s.viewport}/${s.scheme}: ${found}${cands ? ` · ${cands} candidate(s)` : ""}${unk ? ` · ${unk} unknown` : ""} · ${coverageLine(s.coverage)}`;
    })
    .join("\n");

// In a GitHub Actions job the same result lands in the job's summary page.
function githubSummary(run, verdict, reportPath, ratchet) {
  const file = process.env.GITHUB_STEP_SUMMARY;
  if (!file) return;
  const lines = [
    `### vproof ${VERSION}: ${run.url} (${run.browser}, ${run.locale})`,
    "",
    `**${verdict.defects} defect(s)**${verdict.candidates ? `, ${verdict.candidates} candidate(s)` : ""}${verdict.unknown ? `, ${verdict.unknown} unknown` : ""}${verdict.notReached ? `, ${verdict.notReached} exercisable control(s) not reached` : ""}${verdict.failed ? `, ${verdict.failed} control(s) whose press ended in an error` : ""}`,
    "",
    "| screen | defects | found | exercisable | exercised | blocked | not exercised |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...run.states.map((s) => {
      const n = run.defects.filter((d) => d.viewport === s.viewport && d.scheme === s.scheme).length;
      const c = s.coverage || {};
      return `| ${s.viewport} · ${s.scheme} | ${n} | ${c.discovered ?? ""} | ${c.eligible ?? ""} | ${c.tested ?? ""} | ${c.blocked ?? ""} | ${c.skipped ?? ""} |`;
    }),
    "",
    ...run.defects.slice(0, 20).map((d) => `- \`${d.class}\` ${d.viewport} · ${d.scheme}: ${d.what}`),
    ...(ratchet ? ["", `Ratchet: ${ratchet.pass ? "holds" : "does not hold"}`, ...ratchet.rows.filter((r) => r.state !== "ok").map((r) => `- \`${r.key}\` ${r.found} found, ceiling ${r.allowed ?? "none"} (${r.state})`)] : []),
    "",
    `Report: \`${reportPath}\``,
    "",
  ];
  appendFileSync(file, lines.join("\n"));
}

const usage = () => {
  console.log("usage: vproof <url> [--out DIR] [--viewports phone,desktop] [--schemes light,dark] [--locale en-US] [--browser chromium|webkit|firefox]");
  console.log("                    [--storage-state FILE] [--no-act] [--no-narrow] [--max-acts 40] [--per-row 8] [--compare DIR] [--ratchet FILE]");
  console.log("                    [--source-sha SHA] [--fail] [--strict]");
  console.log("       vproof compare <beforeDir> <afterDir> [--out DIR] [--fail] [--strict]");
  console.log("       vproof verify <runDir>");
  console.log("       vproof ratchet <runDir> [<runDir> ...] (--check FILE | --write FILE)");
};

const printRatchet = (r) => {
  for (const row of r.rows.filter((x) => x.state !== "ok")) {
    const hint = row.state === "SLACK" ? ` (lower it to ${row.found} in the same commit)` : row.state === "UNLISTED" ? " (no ceiling for it)" : "";
    console.log(`  ${row.state.padEnd(8)} ${row.key}: ${row.found} found, ceiling ${row.allowed ?? "none"}${hint}`);
  }
  console.log(`ratchet: ${r.pass ? "holds" : "does not hold"}`);
};

// ---- command line --------------------------------------------------------------------------------------

async function main() {
  const a = parseArgs(process.argv.slice(2));
  if (a.version) return console.log(VERSION);
  if (a.help) return usage();
  if (a._[0] === "verify") {
    const dir = a._[1];
    if (!dir) throw new Error("usage: vproof verify <runDir>");
    const { receipt, problems, sameTool, sameCourt, recomputed } = verify(dir);
    console.log(`receipt: ${receipt.target.url}${receipt.target.sourceSha ? ` @ ${receipt.target.sourceSha}` : ""}, ${receipt.time.finished}, ${receipt.environment.browser}`);
    console.log(`evidence: ${receipt.evidence.length} file(s); ${problems.length ? `${problems.length} problem(s)` : "all hashes match"}`);
    for (const p of problems) console.log(`  ${p}`);
    console.log(`verdict: ${recomputed ? `recomputed from run.json: ${recomputed.defects} defect(s), ${recomputed.unknown} unknown, exit ${recomputed.exit}` : `not recomputed: this copy's ${receipt.schema === RECEIPT_SCHEMA ? "court" : `receipt format (${RECEIPT_SCHEMA}, the receipt's ${receipt.schema})`} is not the one that sealed the run`}`);
    console.log(`tool: vproof ${receipt.tool.version}${sameTool ? " (same bytes as this copy)" : " (different bytes from this copy)"}`);
    process.exitCode = problems.length ? 1 : sameCourt ? 0 : 3;
    return;
  }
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
    if (before.version !== after.version) console.log(`note: vproof ${before.version} against ${after.version}; defect signatures may differ between versions`);
    console.log(`fixed ${diff.fixed.length}, still there ${diff.remaining.length}, new ${diff.introduced.length}, unverified ${diff.unverified.length}, controls lost ${diff.lost.length}`);
    for (const d of diff.introduced.filter((x) => x.grew)) console.log(`  grew: ${d.sig} from ${d.grew.from} to ${d.grew.to}`);
    for (const l of diff.lost) console.log(`  lost: ${l.viewport}/${l.scheme} ${quote(l.name || l.role)} was pressed, now ${l.now}: ${l.reason}`);
    console.log(`report: ${join(outDir, "report.html")}`);
    if (a.fail && (diff.remaining.length || diff.introduced.length || diff.lost.length)) process.exitCode = 1;
    else if (a.strict && diff.unverified.length) process.exitCode = 3;
    return;
  }
  if (a._[0] === "ratchet") {
    const dirs = a._.slice(1);
    if (!dirs.length || (typeof a.check !== "string" && typeof a.write !== "string")) throw new Error("usage: vproof ratchet <runDir> [<runDir> ...] (--check FILE | --write FILE)");
    const runs = dirs.map((d) => JSON.parse(readFileSync(join(d, "run.json"), "utf8")));
    if (typeof a.write === "string") {
      writeFileSync(a.write, JSON.stringify(ratchetFrom(runs), null, 2) + "\n");
      console.log(`ratchet: ceilings written to ${a.write}`);
      return;
    }
    const r = ratchetCheck(runs, JSON.parse(readFileSync(a.check, "utf8")));
    printRatchet(r);
    process.exitCode = r.pass ? 0 : 1;
    return;
  }
  const url = a._[0];
  if (!url) {
    usage();
    process.exitCode = 2;
    return;
  }
  const host = new URL(url).host.replace(/[^\w.-]/g, "_");
  const out = resolve(a.out || join("vproof-runs", `${host}-${stamp()}`));
  // Evidence from an earlier run left in the folder would be sealed as this run's: refuse rather than mix.
  if (existsSync(out) && readdirSync(out).length) throw new Error(`the output folder is not empty: ${out}; give --out a new folder`);
  const opt = {
    out,
    viewports: String(a.viewports || "phone,desktop").split(","),
    schemes: String(a.schemes || "light,dark").split(","),
    locale: a.locale || "en-US",
    act: !a["no-act"],
    narrow: !a["no-narrow"],
    maxActs: Number(a["max-acts"] || 40),
    perRow: Number(a["per-row"] || 8),
    browser: a.browser || "chromium",
    headed: !!a.headed,
    sourceSha: typeof a["source-sha"] === "string" ? a["source-sha"] : null,
    storageState: typeof a["storage-state"] === "string" ? resolve(a["storage-state"]) : null,
  };
  if (opt.storageState && !existsSync(opt.storageState)) throw new Error(`no storage state at ${opt.storageState}`);
  // Read before the run, so a wrong path costs nothing: the run compared against, and the ceilings.
  if (a.compare && !existsSync(join(String(a.compare), "run.json"))) throw new Error(`--compare ${a.compare}: there is no run.json in it`);
  const before = a.compare ? JSON.parse(readFileSync(join(String(a.compare), "run.json"), "utf8")) : null;
  const ceilings = typeof a.ratchet === "string" ? JSON.parse(readFileSync(a.ratchet, "utf8")) : null;
  mkdirSync(opt.out, { recursive: true });
  const run = await capture(url, opt);
  // Everything the verdict depends on is sealed with the run: the flags in run.json, the run it was compared with
  // and the ceilings it was held to as files beside it, so vproof verify gives the same verdict or refuses.
  run.config = { ...run.config, fail: !!a.fail, strict: !!a.strict, compare: before ? "before.json" : null, ratchet: ceilings ? "ratchet.json" : null };
  if (before) writeFileSync(join(opt.out, "before.json"), JSON.stringify(before, null, 2));
  if (ceilings) writeFileSync(join(opt.out, "ratchet.json"), JSON.stringify(ceilings, null, 2) + "\n");
  writeFileSync(join(opt.out, "run.json"), JSON.stringify(run, null, 2));
  const diff = before ? compareRuns(before, run) : null;
  const ratchet = ceilings ? ratchetCheck([run], ceilings) : null;
  const reportPath = join(opt.out, "report.html");
  writeFileSync(reportPath, renderReport(run, { outDir: opt.out, runDir: opt.out, before, beforeDir: a.compare ? resolve(String(a.compare)) : null, diff }));
  const verdict = verdictOf(run, { fail: !!a.fail, strict: !!a.strict }, diff, ratchet);
  writeReceipt(opt.out, run, verdict);
  githubSummary(run, verdict, reportPath, ratchet);
  console.log(`vproof ${VERSION} · ${run.browser} · ${run.host}`);
  console.log(`${url}: ${run.defects.length} defect(s), ${verdict.candidates} candidate(s), ${verdict.unknown} unknown, ${run.observations.length - verdict.candidates} other observation(s)`);
  console.log(summarize(run));
  if (verdict.notReached) console.log(`${verdict.notReached} exercisable control(s) were not reached (budget or per-row cap); raise --max-acts or --per-row`);
  if (verdict.failed) console.log(`${verdict.failed} control(s) could not be pressed: the press ended in an error (the report says which)`);
  if (diff) {
    if (before.version !== run.version) console.log(`note: compared with vproof ${before.version}; defect signatures may differ between versions`);
    console.log(`against ${a.compare}: fixed ${diff.fixed.length}, still there ${diff.remaining.length}, new ${diff.introduced.length}, unverified ${diff.unverified.length}, controls lost ${diff.lost.length}`);
  }
  if (ratchet) printRatchet(ratchet);
  console.log(`report: ${reportPath}`);
  console.log(`receipt: ${join(opt.out, "receipt.json")}`);
  process.exitCode = verdict.exit;
}

export { compareRuns, judge, verdictOf };

const invoked =
  process.argv[1] &&
  existsSync(process.argv[1]) &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
if (invoked) {
  main().catch((e) => {
    console.error(`vproof: ${e.message}`);
    process.exitCode = 2;
  });
}
