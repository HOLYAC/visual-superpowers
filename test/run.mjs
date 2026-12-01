// The falsifier for vproof: pages with one planted defect each, and a clean twin for each of them.
//
// A planted defect must be found exactly where it lives (class, viewport, scheme) and nothing else may be
// reported; a clean twin must come back with no defects at all. That second half is the point: a checker
// that fires on everything finds every planted defect too. One page is uneven by taste only (gaps of 97, 94
// and 103 px, a one-off 13.5 px size) and must also come back clean, because taste is not a defect.
//
// The 0.3.0 pages are the holes 0.2.0 was caught in (v7m Decision 535), each with the twin that must stay
// quiet: what only shows with motion on, under a Content-Security-Policy, with a scrollbar drawn, in a shadow
// root, behind a translucent header, at 320 px, with a reader's text spacing, by keyboard and by pointer. Then
// the parts that are not a page: compare must call a defect that grew new and a row that became unpressable
// lost, verify must refuse a verdict typed into a receipt, a used --out must be refused, a flag may come before
// the URL, and the ratchet must hold per screen and refuse slack.
//
// Coverage is checked to the control: a page with eleven different controls must report exactly which five
// can be exercised, that all five were, and why each of the other six was left alone; the same page with a
// press budget of two, or a per-row cap of one, must say what the limit left unpressed.
//
//   node test/run.mjs            all pages and checks, four at a time (VPROOF_JOBS to change)
//   node test/run.mjs jump       only those whose name contains "jump"
//   VPROOF_BROWSER=webkit node test/run.mjs

import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { compareRuns, ratchetCheck, ratchetFrom } from "../skills/visual-proof/scripts/court.mjs";
import { capture } from "../skills/visual-proof/scripts/vproof.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, "out");
const VPROOF = join(HERE, "..", "skills", "visual-proof", "scripts", "vproof.mjs");
const BROWSER = process.env.VPROOF_BROWSER || "chromium";

const page = (title, body, { head = "", css = "" } = {}) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>${head}
<style>body{margin:0;font:16px/1.4 Arial,"Liberation Sans",sans-serif;color:#222;background:#fff}main{padding:24px}${css}</style>
</head><body>${body}</body></html>`;

const PNG_1PX = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
const PNG_BYTES = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const SVG_LOGO = `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="40"><rect width="120" height="40" fill="#123"/></svg>`;
const ALL = ["phone/light", "phone/dark", "desktop/light", "desktop/dark"];
const DARK = ["phone/dark", "desktop/dark"];
const at = (cls, states) => states.map((s) => `${cls}@${s}`);
const DESKTOP = { viewports: ["desktop"], schemes: ["light"] };
const PHONE = { viewports: ["phone"], schemes: ["light"] };
const LOREM = "Voices for every story: clone, dub and narrate in thirty languages, with the timing of every word kept. ".repeat(6);

const TABS = (css) =>
  page(
    "tabs",
    `<main class="col"><div role="tablist" aria-label="Voices" class="tabs">
<button role="tab" aria-selected="true">Anna</button><button role="tab" aria-selected="false">Boris</button>
<button role="tab" aria-selected="false">Clara</button><button role="tab" aria-selected="false">Dmitri</button></div>
<p id="phrase">One short line.</p></main>
<script>
const said = { Anna: "One short line.", Boris: "First line<br>second line<br>third line.", Clara: "One short line again.", Dmitri: "Two lines<br>this time." };
for (const tab of document.querySelectorAll('[role="tab"]')) tab.addEventListener("click", () => {
  for (const t of document.querySelectorAll('[role="tab"]')) t.setAttribute("aria-selected", String(t === tab));
  document.getElementById("phrase").innerHTML = said[tab.textContent];
});
</script>`,
    { css: `.col{height:420px;display:flex;flex-direction:column;justify-content:center;gap:12px}.tabs{display:flex;gap:8px}.tabs button{min-height:36px;padding:0 12px;font:inherit}${css}` },
  );

// A disclosure in a column centred in a fixed height: opening it adds four lines under the button, and the
// centring lifts the button by half of them.
const DISCLOSURE = (css) =>
  page(
    "disclosure",
    `<main class="col"><h1>Voice</h1><p><button type="button" aria-expanded="false" id="d">Details</button></p>
<div id="panel" hidden>First line<br>second line<br>third line<br>fourth line</div></main>
<script>
const d = document.getElementById("d");
d.addEventListener("click", () => { const open = d.getAttribute("aria-expanded") !== "true"; d.setAttribute("aria-expanded", String(open)); document.getElementById("panel").hidden = !open; });
</script>`,
    { css: `.col{height:420px;display:flex;flex-direction:column;justify-content:center;gap:12px}.col button{min-height:32px;padding:0 12px;font:inherit}${css}` },
  );

// Eleven controls: five vproof can exercise without leaving a trace, six it must leave alone, each for its
// own reason.
const CONTROLS = page(
  "coverage",
  `<main><h1>Settings</h1>
<div role="tablist" aria-label="Views"><button role="tab" aria-selected="true">Day</button><button role="tab" aria-selected="false">Week</button><button role="tab" aria-selected="false" disabled>Year</button></div>
<p><label><input type="checkbox"> Subtitles</label></p>
<p><button type="button" aria-expanded="false" id="more-button">More options</button></p>
<div id="more" hidden>Extra settings appear here.</div>
<p><label for="speed">Speed</label> <select id="speed"><option>Slow</option><option selected>Normal</option><option>Fast</option></select></p>
<p><a href="/elsewhere">Pricing</a></p>
<form onsubmit="return false"><input type="text" aria-label="Phrase"> <button type="submit">Send</button></form>
<p><button type="button">Copy link</button> <button type="button" aria-pressed="false">Delete draft</button></p>
</main>
<script>
for (const tab of document.querySelectorAll('[role="tab"]')) tab.addEventListener("click", () => {
  for (const t of document.querySelectorAll('[role="tab"]')) t.setAttribute("aria-selected", String(t === tab));
});
const more = document.getElementById("more-button");
more.addEventListener("click", () => { const open = more.getAttribute("aria-expanded") !== "true"; more.setAttribute("aria-expanded", String(open)); document.getElementById("more").hidden = !open; });
</script>`,
  { css: "main button,main select,main input[type=text]{min-height:28px;min-width:28px;font:inherit}main input[type=checkbox]{width:24px;height:24px;margin:0 6px 0 0;vertical-align:middle}main a{display:inline-block;min-height:24px;line-height:24px}" },
);
const LEFT_ALONE = {
  disabled: 1,
  "its name suggests a lasting effect (buy, delete, sign out…)": 1,
  "a link to another page": 1,
  "text entry needs data": 1,
  "submits a form": 1,
  "a plain control: no selected, pressed or expanded state to read": 1,
};

// Tabs whose selected one grows: picking another changes every neighbour's place.
const GROWING_TABS = `<style>[role=tablist]{display:flex;gap:8px;padding:24px}[role=tab]{font:16px Arial;padding:8px 12px;border:1px solid #888;background:#fff}
[role=tab][aria-selected=true]{font-weight:700;padding:8px 22px}</style>
<div role="tablist" aria-label="Plans"><button role="tab" aria-selected="true">Monthly</button><button role="tab" aria-selected="false">Yearly</button><button role="tab" aria-selected="false">Lifetime</button></div>
<script>for (const t of document.querySelectorAll('[role=tab]')) t.addEventListener('click', () => { for (const u of document.querySelectorAll('[role=tab]')) u.setAttribute('aria-selected', String(u === t)); });</script>`;
const bare = (body, head = "") =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${head}<title>t</title>` +
  `<style>body{margin:0;font:16px/1.45 Arial,Helvetica,sans-serif;color:#111;background:#fff}</style></head><body>${body}</body></html>`;

const SHADOW_TABS = (grow) =>
  bare(`<x-tabs></x-tabs><script>
customElements.define('x-tabs', class extends HTMLElement { connectedCallback() { const r = this.attachShadow({ mode: 'open' });
 r.innerHTML = '<style>div{display:flex;gap:8px;padding:24px}button{font:16px Arial;padding:8px 12px;border:1px solid #888;background:#fff}button[aria-selected=true]{${grow ? "font-weight:700;padding:8px 22px" : "background:#eef"}}</style>' +
  '<div role="tablist" aria-label="Plans"><button role="tab" aria-selected="true">Monthly</button><button role="tab" aria-selected="false">Yearly</button><button role="tab" aria-selected="false">Lifetime</button></div>';
 for (const t of r.querySelectorAll('[role=tab]')) t.addEventListener('click', () => { for (const u of r.querySelectorAll('[role=tab]')) u.setAttribute('aria-selected', String(u === t)); }); } });</script>`);

const CASES = [
  // ---- 0.2.0's own pages, unchanged ----
  {
    name: "overlap",
    // The links are pinned to the footer's right edge and the copyright sits at its left: on a wide screen
    // there is room between them, on a phone the links run over the copyright.
    html: page("overlap", `<main><h1>Voices</h1></main><footer><span>© 2026 Example</span><nav aria-label="Footer"><a href="#v">Voices</a><a href="#p">Pricing</a><a href="#b">@examplebot</a><a href="#t">Terms of service</a></nav></footer>`, {
      css: "footer{position:relative;padding:16px;min-height:24px}nav{position:absolute;right:16px;top:16px;display:flex;gap:16px}",
    }),
    expect: at("overlap", ["phone/light", "phone/dark"]),
  },
  {
    name: "overlap-positioned",
    // A positioned label with no background sits on a paragraph: positioned boxes paint after in-flow text,
    // but a transparent one hides nothing, so both runs stay visible.
    html: page("overlap-positioned", `<main style="position:relative"><p>The quick brown fox jumps over the lazy dog.</p><span class="badge">NEW RELEASE</span></main>`, {
      css: ".badge{position:absolute;left:40px;top:42px;font-weight:700}",
    }),
    expect: at("overlap", ALL),
  },
  {
    name: "overlap-clean",
    html: page("overlap-clean", `<main><h1>Voices</h1></main><footer><span>© 2026 Example</span><nav aria-label="Footer"><a href="#v">Voices</a><a href="#p">Pricing</a><a href="#b">@examplebot</a></nav></footer>`, {
      css: "footer{display:flex;flex-wrap:wrap;gap:8px 16px;align-items:center;justify-content:space-between;padding:16px}nav{display:flex;gap:16px}",
    }),
    expect: [],
  },
  {
    name: "overlay-clean",
    // A menu with an opaque background lies over text on purpose: what is under it is hidden, not garbled.
    html: page("overlay-clean", `<main style="position:relative"><p>Paragraph text that sits under the open menu and stays hidden by its background.</p><div class="menu" role="menu" aria-label="Menu"><div role="menuitem" tabindex="0">First item</div><div role="menuitem" tabindex="0">Second item</div></div></main>`, {
      css: ".menu{position:absolute;left:32px;top:20px;background:#fff;border:1px solid #888;padding:8px 12px;display:grid;gap:4px}.menu div{min-height:24px}",
    }),
    expect: [],
  },
  { name: "jump", html: TABS(""), expect: at("jump", ALL) },
  // The same column with room reserved for the longest phrase: picking a voice changes the words only.
  { name: "jump-clean", html: TABS("#phrase{min-height:calc(3 * 1.4em);margin:0}"), expect: [] },
  // Centred only in the dark theme: a run that presses things in the first scheme alone never sees it.
  { name: "jump-dark", html: TABS(".col{justify-content:flex-start}@media (prefers-color-scheme: dark){.col{justify-content:center}}"), expect: at("jump", DARK) },
  { name: "disclosure-jump", html: DISCLOSURE(""), expect: at("jump", ALL) },
  { name: "disclosure-clean", html: DISCLOSURE(".col{justify-content:flex-start}"), expect: [] },
  {
    name: "theme-bar",
    html: page("theme-bar", `<main><h1>Light page</h1></main>`, {
      head: '<meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)"><meta name="theme-color" content="#0a0a0a" media="(prefers-color-scheme: dark)">',
    }),
    // A phone paints its bar with it: a defect. A desktop mostly does not: the same disagreement is metadata.
    expect: BROWSER === "webkit" ? [] : at("theme-bar", ["phone/dark"]),
    observe: { "theme-meta": BROWSER === "webkit" ? ["desktop/dark", "phone/dark"] : ["desktop/dark"] },
  },
  { name: "theme-bar-clean", html: page("theme-bar-clean", `<main><h1>Light page</h1></main>`, { head: '<meta name="theme-color" content="#ffffff">' }), expect: [], observe: { "theme-meta": [] } },
  {
    name: "target",
    html: page("target", `<main><h1>Player</h1><div class="row"><button aria-label="Play"></button><button aria-label="Stop"></button></div></main>`, {
      css: ".row{display:flex;gap:2px}.row button{width:16px;height:16px;padding:0;border:1px solid #555;background:#eee}",
    }),
    expect: at("axe:target-size", ALL),
  },
  {
    name: "target-clean",
    html: page("target-clean", `<main><h1>Player</h1><div class="row"><button aria-label="Play"></button><button aria-label="Stop"></button></div></main>`, {
      css: ".row{display:flex;gap:8px}.row button{width:24px;height:24px;padding:0;border:1px solid #555;background:#eee}",
    }),
    expect: [],
  },
  { name: "overflow", html: page("overflow", `<main><h1>Wide</h1><div style="width:600px;height:40px;background:#ddd">a fixed 600 px banner</div></main>`), expect: at("overflow", ["phone/light", "phone/dark"]) },
  { name: "overflow-clean", html: page("overflow-clean", `<main><h1>Wide</h1><div style="width:600px;max-width:100%;height:40px;background:#ddd">a 600 px banner that fits</div></main>`), expect: [] },
  { name: "error", html: page("error", `<main><h1>Script</h1></main><script>window.notDefinedAnywhere();</script>`), expect: at("console", ALL) },
  { name: "error-clean", html: page("error-clean", `<main><h1>Script</h1></main><script>window.fine = true;</script>`), expect: [] },
  { name: "broken-img", html: page("broken-img", `<main><h1>Picture</h1><img src="missing.png" alt="A picture" width="120" height="80"></main>`), expect: [...at("broken-image", ALL), ...at("http", ALL)] },
  { name: "broken-img-clean", html: page("broken-img-clean", `<main><h1>Picture</h1><img src="${PNG_1PX}" alt="A picture" width="120" height="80"></main>`), expect: [] },
  {
    name: "taste-only",
    // Uneven gaps and a one-off size: a design decision to make, not a defect to report.
    html: page("taste-only", `<main><h1>Uneven</h1><section class="a">First block</section><section class="b">Second block</section><section class="c">Third block</section><p class="odd">A one-off 13.5 px size.</p></main>`, {
      css: ".a{margin-top:97px}.b{margin-top:94px}.c{margin-top:103px;padding:7px 9px 6px 11px}.odd{font-size:13.5px;line-height:17px}",
    }),
    expect: [],
  },
  { name: "coverage", html: CONTROLS, expect: [], coverage: { discovered: 11, eligible: 5, tested: 5, skipped: 6, notReached: 0, reasons: LEFT_ALONE } },
  {
    name: "coverage-budget",
    html: CONTROLS,
    opts: { maxActs: 2 },
    expect: [],
    coverage: { discovered: 11, eligible: 5, tested: 2, skipped: 9, notReached: 3, reasons: { ...LEFT_ALONE, "the press budget ran out (--max-acts 2)": 3 } },
  },
  {
    name: "coverage-cap",
    html: CONTROLS,
    opts: { perRow: 1 },
    expect: [],
    coverage: { discovered: 11, eligible: 5, tested: 4, skipped: 7, notReached: 1, reasons: { ...LEFT_ALONE, "the per-row cap (--per-row 1)": 1 } },
  },

  // ---- the holes 0.2.0 was caught in, each with its twin ----
  {
    name: "a1-same-texts-twice",
    // Two cards with the same two texts: in the first a white label hides the price under it, in the second a
    // transparent one does not. Deduplicating by text before judging hid the second.
    html: bare(`<style>.card{position:relative;width:240px;height:80px;border:1px solid #ccc;margin:24px;padding:10px}
.price{font:700 28px Arial}.tag{position:absolute;left:14px;top:16px;font:700 22px Arial;color:#c00}.c1 .tag{background:#fff;padding:0 4px}</style>
<div class="card c1"><div class="price">$19 / mo</div><div class="tag">Buy now</div></div>
<div class="card c2"><div class="price">$19 / mo</div><div class="tag">Buy now</div></div>`),
    opts: DESKTOP,
    expect: at("overlap", ["desktop/light"]),
  },
  {
    name: "a1-same-texts-twice-clean",
    html: bare(`<style>.card{position:relative;width:240px;height:80px;border:1px solid #ccc;margin:24px;padding:10px}
.price{font:700 28px Arial}.tag{position:absolute;left:14px;top:16px;font:700 22px Arial;color:#c00;background:#fff;padding:0 4px}</style>
<div class="card c1"><div class="price">$19 / mo</div><div class="tag">Buy now</div></div>
<div class="card c2"><div class="price">$19 / mo</div><div class="tag">Buy now</div></div>`),
    opts: DESKTOP,
    expect: [],
  },
  {
    name: "a2-scroll-clamp-jump",
    // A short tab at the bottom of a long page: the page gets shorter, the browser pulls the scroll back, and
    // the row leaves the finger with nothing in the layout above it moving.
    html: bare(`<style>.filler{height:1600px;background:#eee}[role=tablist]{display:flex;gap:8px;padding:12px}[role=tab]{font:16px Arial;padding:10px 16px}
#pa{height:1200px;background:#f6f6f6}#pb{height:80px;background:#f6f6f6}</style><div class="filler"></div>
<div role="tablist" aria-label="Panels"><button role="tab" aria-selected="true" aria-controls="pa">Long</button><button role="tab" aria-selected="false" aria-controls="pb">Short</button></div>
<div id="pa" role="tabpanel">long</div><div id="pb" role="tabpanel" hidden>short</div>
<script>for (const t of document.querySelectorAll('[role=tab]')) t.addEventListener('click', () => {
 for (const u of document.querySelectorAll('[role=tab]')) u.setAttribute('aria-selected', String(u === t));
 for (const q of document.querySelectorAll('[role=tabpanel]')) q.hidden = q.id !== t.getAttribute('aria-controls'); });</script>`),
    opts: PHONE,
    expect: at("jump", ["phone/light"]),
  },
  {
    name: "a2-scroll-clamp-jump-clean",
    html: bare(`<style>.filler{height:1600px;background:#eee}[role=tablist]{display:flex;gap:8px;padding:12px}[role=tab]{font:16px Arial;padding:10px 16px}
#pa,#pb{height:1200px;background:#f6f6f6}</style><div class="filler"></div>
<div role="tablist" aria-label="Panels"><button role="tab" aria-selected="true" aria-controls="pa">Long</button><button role="tab" aria-selected="false" aria-controls="pb">Short</button></div>
<div id="pa" role="tabpanel">long</div><div id="pb" role="tabpanel" hidden>short</div>
<script>for (const t of document.querySelectorAll('[role=tab]')) t.addEventListener('click', () => {
 for (const u of document.querySelectorAll('[role=tab]')) u.setAttribute('aria-selected', String(u === t));
 for (const q of document.querySelectorAll('[role=tabpanel]')) q.hidden = q.id !== t.getAttribute('aria-controls'); });</script>`),
    opts: PHONE,
    expect: [],
  },
  {
    name: "a3-csp",
    // The page's own policy refuses its inline script: the visitor gets an empty block and an error.
    html: bare(`<main style="padding:24px"><h1>Pricing</h1><div id="plans"></div></main><script>document.getElementById('plans').innerHTML = '<p>Pro: $19/mo</p>';</script>`),
    headers: { "content-security-policy": "script-src 'self'" },
    opts: DESKTOP,
    expect: at("console", ["desktop/light"]),
  },
  {
    name: "a3-csp-clean",
    html: bare(`<main style="padding:24px"><h1>Pricing</h1><div id="plans"></div></main><script src="/plans.js"></script>`),
    headers: { "content-security-policy": "script-src 'self'" },
    files: { "/plans.js": { type: "text/javascript", body: "document.getElementById('plans').innerHTML = '<p>Pro: $19/mo</p>';" } },
    opts: DESKTOP,
    expect: [],
  },
  {
    name: "a7-fixed-wrapper-clean",
    // Radix and shadcn: a transparent fixed wrapper holds a white card that is not itself positioned. The card
    // paints over the paragraph; 0.2.0 called the crossing a defect because the card was static.
    html: bare(`<p style="padding:40px 24px;font-size:18px;margin:0">${LOREM}</p>
<div style="position:fixed;left:40px;top:60px;z-index:50"><div class="menu" style="background:#fff;border:1px solid #ccc;padding:12px 16px;width:220px;font-size:16px">Profile<br>Settings<br>Billing</div></div>`),
    opts: DESKTOP,
    expect: [],
  },
  {
    name: "a7-fixed-wrapper",
    html: bare(`<p style="padding:40px 24px;font-size:18px;margin:0">${LOREM}</p>
<div style="position:fixed;left:40px;top:60px;z-index:50"><div class="menu" style="border:1px solid #ccc;padding:12px 16px;width:220px;font-size:16px">Profile<br>Settings<br>Billing</div></div>`),
    opts: DESKTOP,
    expect: at("overlap", ["desktop/light"]),
  },
  {
    name: "a8-transform-card-clean",
    // A white card lifted by a transform: a transform makes a stacking context, which paints over in-flow text.
    html: bare(`<p style="padding:24px;font-size:18px;margin:0">${LOREM}</p>
<div style="transform:translateY(-120px);background:#fff;border:1px solid #ccc;margin:0 24px;padding:16px;width:260px;font-size:16px">Card title<br>Card body text</div>`),
    opts: DESKTOP,
    expect: [],
  },
  {
    name: "a8-transform-card",
    html: bare(`<p style="padding:24px;font-size:18px;margin:0">${LOREM}</p>
<div style="transform:translateY(-120px);border:1px solid #ccc;margin:0 24px;padding:16px;width:260px;font-size:16px">Card title<br>Card body text</div>`),
    opts: DESKTOP,
    expect: at("overlap", ["desktop/light"]),
  },
  {
    name: "a9-translucent-header-clean",
    // rgba(0,0,0,.85) over white is #262626 on screen, which is exactly the theme-color.
    html: bare(`<header style="position:sticky;top:0;background:rgba(0,0,0,.85);color:#fff;padding:18px">Acme</header><p style="padding:24px">${LOREM}</p>`, `<meta name="theme-color" content="#262626">`),
    opts: PHONE,
    expect: [],
  },
  {
    name: "a9-translucent-header",
    html: bare(`<header style="position:sticky;top:0;background:rgba(0,0,0,.85);color:#fff;padding:18px">Acme</header><p style="padding:24px">${LOREM}</p>`, `<meta name="theme-color" content="#ffffff">`),
    opts: PHONE,
    expect: BROWSER === "webkit" ? [] : at("theme-bar", ["phone/light"]),
  },
  {
    name: "a10-transparent-header",
    // Clean at the top; scrolled by a screen, the transparent header writes over the text under it.
    html: bare(`<header style="position:fixed;top:0;left:0;right:0;padding:16px 24px;font:700 18px Arial">Acme&nbsp;&nbsp; Pricing&nbsp;&nbsp; Docs</header>
<main style="padding:90px 24px 0;font-size:18px">${`<p>${LOREM}</p>`.repeat(12)}</main>`),
    opts: DESKTOP,
    expect: at("overlap", ["desktop/light"]),
  },
  {
    name: "a10-transparent-header-clean",
    html: bare(`<header style="position:fixed;top:0;left:0;right:0;padding:16px 24px;font:700 18px Arial;background:#fff">Acme&nbsp;&nbsp; Pricing&nbsp;&nbsp; Docs</header>
<main style="padding:90px 24px 0;font-size:18px">${`<p>${LOREM}</p>`.repeat(12)}</main>`),
    opts: DESKTOP,
    expect: [],
  },
  {
    name: "a11-other-origin-logo",
    // The logo is an SVG on another origin and that origin answers 404.
    html: (o) => bare(`<header style="padding:24px"><img src="${o.other}/missing-logo.svg" alt="Acme" width="120" height="40"> <b>Acme</b></header><p style="padding:24px">${LOREM}</p>`),
    opts: DESKTOP,
    expect: at("http", ["desktop/light"]),
  },
  {
    name: "a11-other-origin-logo-clean",
    html: (o) => bare(`<header style="padding:24px"><img src="${o.other}/logo.svg" alt="Acme" width="120" height="40"> <b>Acme</b></header><p style="padding:24px">${LOREM}</p>`),
    opts: DESKTOP,
    expect: [],
  },
  {
    name: "b1-motion-only-overlap",
    // The entrance animation ends with the lead over the heading; with reduced motion it never runs. Most
    // visitors have motion on.
    html: bare(`<style>h1{font:700 40px/1.1 Arial;margin:40px 20px 0}p.lead{font:20px/1.4 Arial;margin:12px 20px}
@media (prefers-reduced-motion: no-preference){p.lead{animation:rise .3s ease-out forwards}@keyframes rise{from{transform:translateY(20px)}to{transform:translateY(-44px)}}}</style>
<h1>Voices for every story</h1><p class="lead">Clone, dub and narrate in thirty languages.</p><p style="padding:20px">${LOREM}</p>`),
    opts: DESKTOP,
    expect: at("overlap", ["desktop/light"]),
  },
  {
    name: "b1-motion-only-overlap-clean",
    html: bare(`<style>h1{font:700 40px/1.1 Arial;margin:40px 20px 0}p.lead{font:20px/1.4 Arial;margin:12px 20px}
@media (prefers-reduced-motion: no-preference){p.lead{animation:rise .3s ease-out forwards}@keyframes rise{from{transform:translateY(20px)}to{transform:translateY(0)}}}</style>
<h1>Voices for every story</h1><p class="lead">Clone, dub and narrate in thirty languages.</p><p style="padding:20px">${LOREM}</p>`),
    opts: DESKTOP,
    expect: [],
  },
  {
    name: "b2-other-origin-failures",
    // A booking widget's script answers 404 on another origin; a font stylesheet's origin refuses the connection.
    html: (o) => bare(`<main style="padding:24px"><h1>Book a call</h1><div id="widget">Loading the booking widget…</div></main><script src="${o.other}/missing-widget.js"></script><link rel="stylesheet" href="${o.closed}/fonts.css">`),
    opts: DESKTOP,
    expect: at("http", ["desktop/light"]).concat(at("network", ["desktop/light"])),
  },
  {
    name: "b2-other-origin-failures-clean",
    html: (o) => bare(`<main style="padding:24px"><h1>Book a call</h1><div id="widget">Loading the booking widget…</div></main><script src="${o.other}/widget.js?ok"></script><link rel="stylesheet" href="${o.other}/fonts.css">`),
    opts: DESKTOP,
    expect: [],
  },
  {
    name: "b4-100vw",
    // 100vw is the window including its scrollbar: with a scrollbar drawn the block is wider than the page.
    html: bare(`<div style="width:100vw;background:#123;color:#fff;padding:40px 0;text-align:center">Hero</div><div style="height:2400px"></div>`),
    opts: DESKTOP,
    expect: BROWSER === "chromium" ? at("overflow", ["desktop/light"]) : [],
  },
  { name: "b4-100vw-clean", html: bare(`<div style="width:100%;background:#123;color:#fff;padding:40px 0;text-align:center">Hero</div><div style="height:2400px"></div>`), opts: DESKTOP, expect: [] },
  {
    name: "b5-hover-jump",
    html: bare(`<style>nav{padding:24px}nav a{font:400 17px Arial;margin-right:28px;color:#111;text-decoration:none}nav a:hover{font-weight:700}</style>
<nav><a href="#product">Product</a><a href="#pricing">Pricing</a><a href="#docs">Docs</a><a href="#blog">Blog</a></nav>`),
    opts: DESKTOP,
    expect: [],
    observe: { "hover-jump": ["desktop/light"] },
  },
  {
    name: "b5-hover-jump-clean",
    html: bare(`<style>nav{padding:24px}nav a{font:400 17px Arial;margin-right:28px;color:#111;text-decoration:none}nav a:hover{color:#06c;text-decoration:underline}</style>
<nav><a href="#product">Product</a><a href="#pricing">Pricing</a><a href="#docs">Docs</a><a href="#blog">Blog</a></nav>`),
    opts: DESKTOP,
    expect: [],
    observe: { "hover-jump": [] },
  },
  {
    name: "b6-focus-invisible",
    html: bare(`<style>.x:focus{outline:none}button{font:16px Arial;padding:10px 16px;margin:24px 8px;border:1px solid #888;background:#fff}</style><button class="x">Start free</button><button class="x">See plans</button>`),
    opts: DESKTOP,
    expect: [],
    observe: { "focus-invisible": ["desktop/light"] },
  },
  {
    name: "b6-focus-invisible-clean",
    html: bare(`<style>.x:focus{outline:none}.x:focus-visible{outline:2px solid #06c;outline-offset:2px}button{font:16px Arial;padding:10px 16px;margin:24px 8px;border:1px solid #888;background:#fff}</style><button class="x">Start free</button><button class="x">See plans</button>`),
    opts: DESKTOP,
    expect: [],
    observe: { "focus-invisible": [] },
  },
  {
    name: "b7-text-spacing",
    // Three lines fit a box of fixed height; with the spacing WCAG 1.4.12 lets a reader set, the last is cut.
    html: bare(`<style>.chip{height:60px;width:170px;overflow:hidden;font:15px/20px Arial;border:1px solid #999;padding:0 8px;margin:24px}</style><div class="chip">Save 20% on yearly plans when you pay today</div>`),
    opts: DESKTOP,
    expect: [],
    observe: { "text-spacing": ["desktop/light"], "clipped-text": [] },
  },
  {
    name: "b7-text-spacing-clean",
    html: bare(`<style>.chip{min-height:60px;width:170px;overflow:hidden;font:15px/20px Arial;border:1px solid #999;padding:0 8px;margin:24px}</style><div class="chip">Save 20% on yearly plans when you pay today</div>`),
    opts: DESKTOP,
    expect: [],
    observe: { "text-spacing": [], "clipped-text": [] },
  },
  {
    name: "b8-reflow-320",
    html: bare(`<div style="min-width:360px;padding:0 12px"><h1>Plans</h1><p>${LOREM}</p></div>`),
    opts: PHONE,
    expect: [],
    observe: { reflow: ["narrow/light"] },
  },
  {
    name: "b8-reflow-320-clean",
    html: bare(`<div style="max-width:100%;padding:0 12px"><h1>Plans</h1><p>${LOREM}</p></div>`),
    opts: PHONE,
    expect: [],
    observe: { reflow: [] },
  },
  {
    name: "b9-clipped-label",
    html: bare(`<button style="width:130px;white-space:nowrap;overflow:hidden;font:600 16px Arial;padding:10px 12px;margin:24px">Subscribe to the newsletter</button>`),
    opts: DESKTOP,
    expect: [],
    observe: { "clipped-text": ["desktop/light"] },
  },
  {
    name: "b9-clipped-label-clean",
    html: bare(`<button style="white-space:nowrap;overflow:hidden;font:600 16px Arial;padding:10px 12px;margin:24px">Subscribe to the newsletter</button>`),
    opts: DESKTOP,
    expect: [],
    observe: { "clipped-text": [] },
  },
  {
    name: "b10-stuck-reveal",
    // Reveal-on-scroll with threshold 1 on a block taller than the screen: it never becomes fully visible, so
    // it never appears.
    html: bare(`<style>.reveal{opacity:0;transition:opacity .3s}.reveal.in{opacity:1}.big{min-height:1300px;background:#fafafa;padding:24px}</style>
<h1 style="padding:24px">Features</h1><section class="reveal big"><h2>Clone any voice</h2><p>${LOREM}</p></section>
<script>const io = new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && e.target.classList.add('in')), { threshold: 1 });
document.querySelectorAll('.reveal').forEach((el) => io.observe(el));</script>`),
    opts: DESKTOP,
    expect: [],
    observe: { "hidden-at-rest": ["desktop/light"] },
  },
  {
    name: "b10-stuck-reveal-clean",
    html: bare(`<style>.reveal{opacity:0;transition:opacity .3s}.reveal.in{opacity:1}.big{min-height:1300px;background:#fafafa;padding:24px}</style>
<h1 style="padding:24px">Features</h1><section class="reveal big"><h2>Clone any voice</h2><p>${LOREM}</p></section>
<script>const io = new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && e.target.classList.add('in')), { threshold: 0.1 });
document.querySelectorAll('.reveal').forEach((el) => io.observe(el));</script>`),
    opts: DESKTOP,
    expect: [],
    observe: { "hidden-at-rest": [] },
  },
  {
    name: "b11-text-on-gradient",
    // White on a light gradient: axe-core marks it "needs review" and 0.2.0 counted that as clean.
    html: bare(`<div style="background:linear-gradient(90deg,#f4f4f4,#e6e6e6);padding:40px"><p style="color:#fff;font:600 18px Arial;margin:0">Start your free trial</p></div>`),
    opts: DESKTOP,
    expect: [],
    observe: { contrast: ["desktop/light"] },
  },
  {
    name: "b11-text-on-gradient-clean",
    html: bare(`<div style="background:linear-gradient(90deg,#f4f4f4,#e6e6e6);padding:40px"><p style="color:#111;font:600 18px Arial;margin:0">Start your free trial</p></div>`),
    opts: DESKTOP,
    expect: [],
    observe: { contrast: [] },
  },
  {
    name: "b12-row-past-the-edge",
    // Chips over a gradient in a row that scrolls sideways on a phone: the last ones start past the right edge.
    // Their contrast must be read after the row is scrolled to them, as a visitor swipes, not left unknown.
    html: bare(`<style>.row{display:flex;gap:12px;overflow-x:auto;white-space:nowrap;padding:24px}.chip{flex:none;padding:10px 16px;border-radius:999px;background:linear-gradient(90deg,#f4f4f4,#e6e6e6);color:#fff;font:600 16px Arial}</style>
<h1 style="padding:0 24px">Voices</h1><div class="row" role="region" aria-label="Voices" tabindex="0">${["Anna", "Boris", "Clara", "Dmitri", "Elena", "Fyodor", "Galina", "Igor"].map((n) => `<span class="chip">${n} reads the news</span>`).join("")}</div>`),
    opts: PHONE,
    expect: [],
    observe: { contrast: ["phone/light"] },
    strictUnknowns: 0,
  },
  {
    name: "b12-row-past-the-edge-clean",
    html: bare(`<style>.row{display:flex;gap:12px;overflow-x:auto;white-space:nowrap;padding:24px}.chip{flex:none;padding:10px 16px;border-radius:999px;background:linear-gradient(90deg,#f4f4f4,#e6e6e6);color:#111;font:600 16px Arial}</style>
<h1 style="padding:0 24px">Voices</h1><div class="row" role="region" aria-label="Voices" tabindex="0">${["Anna", "Boris", "Clara", "Dmitri", "Elena", "Fyodor", "Galina", "Igor"].map((n) => `<span class="chip">${n} reads the news</span>`).join("")}</div>`),
    opts: PHONE,
    expect: [],
    observe: { contrast: [] },
    strictUnknowns: 0,
  },
  { name: "b13-shadow-root-jump", html: SHADOW_TABS(true), opts: DESKTOP, expect: at("jump", ["desktop/light"]), shadowControls: 3 },
  { name: "b13-shadow-root-jump-clean", html: SHADOW_TABS(false), opts: DESKTOP, expect: [], shadowControls: 3 },
  {
    name: "b14-load-shift",
    // A picture with no size arrives after 1.5 s and pushes everything under it down.
    html: bare(`<main style="padding:24px"><h1>Studio</h1><img src="/slow.png" alt="demo" style="display:block;width:600px"><a href="#go" style="display:inline-block;margin-top:12px;padding:12px 20px;background:#111;color:#fff">Try it free</a>${`<p>${LOREM}</p>`.repeat(8)}</main>`),
    opts: DESKTOP,
    expect: [],
    observe: { "load-shift": ["desktop/light"] },
  },
  {
    name: "b14-load-shift-clean",
    html: bare(`<main style="padding:24px"><h1>Studio</h1><img src="/slow.png" alt="demo" width="600" height="600" style="display:block;width:600px;height:auto"><a href="#go" style="display:inline-block;margin-top:12px;padding:12px 20px;background:#111;color:#fff">Try it free</a>${`<p>${LOREM}</p>`.repeat(8)}</main>`),
    opts: DESKTOP,
    expect: [],
    observe: { "load-shift": [] },
  },
];

// ---- serving the pages ---------------------------------------------------------------------------------

function serve(table) {
  const server = createServer((req, res) => {
    const path = req.url.split("?")[0];
    if (path === "/slow.png") {
      return setTimeout(() => {
        res.writeHead(200, { "content-type": "image/png", "cache-control": "no-store" });
        res.end(PNG_BYTES);
      }, 1500);
    }
    const hit = table.get(path);
    if (hit) {
      res.writeHead(200, { "content-type": hit.type || "text/html; charset=utf-8", ...(hit.headers || {}) });
      return res.end(hit.body);
    }
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("not found");
  });
  return new Promise((done) => server.listen(0, "127.0.0.1", () => done(server)));
}

const sameSet = (want, got) => ({ missing: want.filter((x) => !got.includes(x)), extra: got.filter((x) => !want.includes(x)) });
const options = (out, extra = {}) => ({
  out,
  viewports: ["phone", "desktop"],
  schemes: ["light", "dark"],
  locale: "en-US",
  act: true,
  maxActs: 40,
  perRow: 8,
  browser: BROWSER,
  headed: false,
  ...extra,
});

async function runCase(c, origins) {
  const out = join(OUT, c.name);
  mkdirSync(out, { recursive: true });
  const run = await capture(`${origins.self}/${c.name}.html`, options(out, c.opts));
  writeFileSync(join(out, "run.json"), JSON.stringify(run, null, 2));
  const problems = [];
  const got = [...new Set(run.defects.map((d) => `${d.class}@${d.viewport}/${d.scheme}`))].sort();
  const defects = sameSet([...new Set(c.expect)].sort(), got);
  if (defects.missing.length) problems.push(`missing: ${defects.missing.join(", ")}`);
  if (defects.extra.length) problems.push(`extra: ${defects.extra.join(", ")}`);
  for (const [cls, states] of Object.entries(c.observe || {})) {
    const seen = [...new Set(run.observations.filter((o) => o.class === cls).map((o) => `${o.viewport}/${o.scheme}`))].sort();
    const o = sameSet([...states].sort(), seen);
    if (o.missing.length || o.extra.length) problems.push(`${cls} observed at [${seen.join(", ")}], expected [${states.join(", ")}]`);
  }
  if (c.coverage) {
    for (const s of run.states.filter((x) => x.coverage)) {
      const cov = s.coverage;
      for (const k of ["discovered", "eligible", "tested", "skipped", "notReached"]) {
        if (cov[k] !== c.coverage[k]) problems.push(`${s.viewport}/${s.scheme} ${k} ${cov[k]}, expected ${c.coverage[k]}`);
      }
      const wantReasons = c.coverage.reasons;
      for (const [r, n] of Object.entries(wantReasons)) if ((cov.reasons[r] || 0) !== n) problems.push(`${s.viewport}/${s.scheme} “${r}” ${cov.reasons[r] || 0}, expected ${n}`);
      for (const r of Object.keys(cov.reasons)) if (!(r in wantReasons)) problems.push(`${s.viewport}/${s.scheme} unexpected reason “${r}” ×${cov.reasons[r]}`);
    }
  }
  if (c.strictUnknowns !== undefined) {
    const n = run.unknowns.filter((u) => u.kind === "contrast" || u.kind === "overlap").reduce((s, u) => s + u.count, 0);
    if (n !== c.strictUnknowns) problems.push(`${n} unknown that --strict fails on (${run.unknowns.map((u) => `${u.kind}: ${u.what}`).join("; ").slice(0, 200)}), expected ${c.strictUnknowns}`);
  }
  if (c.shadowControls !== undefined) {
    for (const s of run.states.filter((x) => x.coverage)) if (s.coverage.shadow !== c.shadowControls) problems.push(`${s.viewport}/${s.scheme}: ${s.coverage.shadow} control(s) found in shadow roots, expected ${c.shadowControls}`);
  }
  const extraLines = defects.extra.length ? run.defects.filter((d) => defects.extra.includes(`${d.class}@${d.viewport}/${d.scheme}`)).slice(0, 4).map((d) => `${d.class} ${d.viewport}/${d.scheme}: ${d.what}`) : [];
  return { name: c.name, ok: !problems.length, head: c.expect.length ? `expects ${c.expect.length}` : "expects none", problems, extraLines };
}

// ---- what is not a page --------------------------------------------------------------------------------

const cli = (args) =>
  new Promise((done) => execFile(process.execPath, [VPROOF, ...args], { encoding: "utf8", timeout: 600_000 }, (e, stdout, stderr) => done({ status: e ? (typeof e.code === "number" ? e.code : null) : 0, stdout, stderr })));

const CHECKS = [
  {
    name: "compare-growth",
    // One faint line before, four after: the same signature with more elements is not "still there", it grew.
    async run(o) {
      const lines = (n) => bare(Array.from({ length: n }, (_, i) => `<p style="color:#bbb;padding:4px 24px">Low contrast line ${i + 1}</p>`).join(""));
      o.table.set("/grow-before.html", { body: lines(1) });
      o.table.set("/grow-after.html", { body: lines(4) });
      const b = await capture(`${o.self}/grow-before.html`, options(join(OUT, "grow-before"), { ...DESKTOP, act: false }));
      const a = await capture(`${o.self}/grow-after.html`, options(join(OUT, "grow-after"), { ...DESKTOP, act: false }));
      const d = compareRuns(b, a);
      const grew = d.introduced.find((x) => x.class === "axe:color-contrast" && x.grew);
      return grew && grew.grew.from === 1 && grew.grew.to === 4 ? [] : [`expected axe:color-contrast to grow 1 → 4, got introduced ${JSON.stringify(d.introduced.map((x) => [x.sig, x.grew]))}`];
    },
  },
  {
    name: "compare-lost-row",
    // The change covers the jumping row with a transparent layer: nothing can be pressed any more. The jump is
    // gone but cannot be called fixed, and the row is lost.
    async run(o) {
      o.table.set("/lost-before.html", { body: bare(GROWING_TABS) });
      o.table.set("/lost-after.html", { body: bare(GROWING_TABS + `<div style="position:absolute;left:0;top:0;width:100%;height:120px;z-index:10"></div>`) });
      const b = await capture(`${o.self}/lost-before.html`, options(join(OUT, "lost-before"), DESKTOP));
      const a = await capture(`${o.self}/lost-after.html`, options(join(OUT, "lost-after"), DESKTOP));
      const d = compareRuns(b, a);
      const problems = [];
      if (!b.defects.some((x) => x.class === "jump")) problems.push("the row should jump before the change");
      if (d.fixed.some((x) => x.class === "jump")) problems.push("the jump was called fixed although its row could not be pressed after");
      if (!d.unverified.some((x) => x.class === "jump")) problems.push("the jump should be unverified");
      if (d.lost.length < 1) problems.push("the blocked controls should be listed as lost");
      if (!a.observations.some((x) => x.class === "hit-blocked")) problems.push("the after run should name what lies on the controls (hit-blocked)");
      return problems;
    },
  },
  {
    name: "receipt-forged-verdict",
    // A run with a defect, sealed; then the receipt is edited to say there was none, and separately run.json.
    async run(o) {
      o.table.set("/sealed.html", { body: bare(`<div style="position:relative;padding:24px"><p style="font:700 28px Arial;margin:0">Overlapping title</p><p style="position:absolute;top:30px;left:30px;font:20px Arial;margin:0;color:#c00">Second line on top</p></div>`) });
      const dir = join(OUT, "sealed");
      const r = await cli([`${o.self}/sealed.html`, "--out", dir, "--viewports", "desktop", "--schemes", "light", "--no-act", "--fail"]);
      const problems = [];
      if (r.status !== 1) problems.push(`the sealed run should exit 1 with --fail, got ${r.status}: ${(r.stderr || r.stdout).slice(0, 300)}`);
      const clean = await cli(["verify", dir]);
      if (clean.status !== 0) problems.push(`an untouched run should verify, got ${clean.status}: ${clean.stdout.slice(0, 400)}`);
      const receiptPath = join(dir, "receipt.json");
      const original = readFileSync(receiptPath, "utf8");
      const forged = JSON.parse(original);
      forged.verdict = { ...forged.verdict, defects: 0, exit: 0 };
      forged.defects = { total: 0, byClass: {}, sigs: {} };
      writeFileSync(receiptPath, JSON.stringify(forged, null, 2));
      const v1 = await cli(["verify", dir]);
      if (v1.status !== 1) problems.push(`a receipt claiming 0 defects should be refused, got ${v1.status}`);
      writeFileSync(receiptPath, original);
      const runPath = join(dir, "run.json");
      const run = JSON.parse(readFileSync(runPath, "utf8"));
      run.defects = [];
      writeFileSync(runPath, JSON.stringify(run, null, 2));
      const v2 = await cli(["verify", dir]);
      if (v2.status !== 1) problems.push(`a run.json with its defects removed should be refused, got ${v2.status}`);
      return problems;
    },
  },
  {
    name: "used-out-refused",
    async run(o) {
      const dir = join(OUT, "used-out");
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "left-over.png"), "not from this run");
      const r = await cli([`${o.self}/overlap-clean.html`, "--out", dir, "--viewports", "desktop", "--schemes", "light", "--no-act"]);
      return r.status === 2 && /not empty/.test(r.stderr) ? [] : [`a used --out should be refused with exit 2, got ${r.status}: ${(r.stderr || r.stdout).slice(0, 200)}`];
    },
  },
  {
    name: "flag-before-url",
    async run(o) {
      const r = await cli(["--no-act", `${o.self}/overlap-clean.html`, "--out", join(OUT, "flag-first"), "--viewports", "desktop", "--schemes", "light"]);
      return r.status === 0 ? [] : [`--no-act before the URL should run, got ${r.status}: ${(r.stderr || r.stdout).slice(0, 200)}`];
    },
  },
  {
    name: "ratchet",
    // Pure court: ceilings per page, class and screen. A defect that moves to another screen fails; a ceiling
    // above what was found fails and names the number; an untested control counts like a defect.
    async run() {
      const mk = (defects, untested = 0) => ({
        url: "http://x/",
        defects,
        unknowns: [],
        states: ["phone", "desktop"].map((v) => ({ viewport: v, scheme: "light", coverage: { controls: Array.from({ length: v === "desktop" ? untested : 0 }, (_, i) => ({ key: `k${i}`, kind: "pick", status: "skipped" })) } })),
      });
      const d = (viewport, cls = "overlap") => ({ class: cls, viewport, scheme: "light", count: 1, sig: `${cls}|${viewport}|light|x` });
      const base = mk([d("phone")]);
      const file = ratchetFrom([base]);
      const problems = [];
      if (!ratchetCheck([base], file).pass) problems.push("a run should hold against its own ceilings");
      const swap = ratchetCheck([mk([d("desktop")])], file);
      if (swap.pass || !swap.rows.some((r) => r.state === "UNLISTED" || r.state === "OVER")) problems.push("a defect moved to another screen should fail");
      const slack = ratchetCheck([mk([])], file);
      if (slack.pass || !slack.rows.some((r) => r.state === "SLACK" && r.found === 0)) problems.push("a fix without lowering the ceiling should fail as slack");
      const lostCoverage = ratchetCheck([mk([d("phone")], 2)], file);
      if (lostCoverage.pass) problems.push("controls that are no longer tested should fail the ratchet");
      return problems;
    },
  },
];

// ---- run them, a few at a time --------------------------------------------------------------------------

async function pool(items, jobs, fn) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(jobs, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        results[i] = await fn(items[i]).catch((e) => ({ name: items[i].name, ok: false, head: "", problems: [`crashed: ${String(e.stack || e).split("\n").slice(0, 3).join(" | ")}`], extraLines: [] }));
        const r = results[i];
        console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name.padEnd(32)} ${r.head}`);
        for (const p of r.problems.slice(0, 8)) console.log(`        ${p}`);
        for (const l of r.extraLines || []) console.log(`        ${l}`);
      }
    }),
  );
  return results;
}

async function main() {
  const only = process.argv[2] || "";
  const jobs = Number(process.env.VPROOF_JOBS || 4);
  const table = new Map();
  const otherTable = new Map([
    ["/logo.svg", { type: "image/svg+xml", body: SVG_LOGO }],
    ["/widget.js", { type: "text/javascript", body: "window.widgetLoaded = true;" }],
    ["/fonts.css", { type: "text/css", body: "body{}" }],
  ]);
  const main = await serve(table);
  const other = await serve(otherTable);
  const closedServer = await serve(new Map());
  const closed = `http://127.0.0.1:${closedServer.address().port}`;
  await new Promise((d) => closedServer.close(d));
  const origins = { self: `http://127.0.0.1:${main.address().port}`, other: `http://127.0.0.1:${other.address().port}`, closed, table };
  // The clean twin of the widget asks for widget.js?ok; the same file answers.
  for (const c of CASES) {
    table.set(`/${c.name}.html`, { body: typeof c.html === "function" ? c.html(origins) : c.html, headers: c.headers });
    for (const [p, f] of Object.entries(c.files || {})) table.set(p, f);
  }
  if (!only) rmSync(OUT, { recursive: true, force: true });
  const cases = CASES.filter((c) => c.name.includes(only));
  const checks = CHECKS.filter((c) => c.name.includes(only));
  let results = [];
  try {
    results = await pool(
      [...cases.map((c) => ({ name: c.name, fn: () => runCase(c, origins) })), ...checks.map((c) => ({ name: c.name, fn: async () => ({ name: c.name, head: "check", problems: await c.run(origins) }) }))],
      jobs,
      async (item) => {
        const r = await item.fn();
        return { ...r, ok: !r.problems.length };
      },
    );
  } finally {
    main.close();
    other.close();
  }
  const failed = results.filter((r) => !r.ok).length;
  console.log(failed ? `\n${failed} of ${results.length} failed` : `\nall ${results.length} pages and checks behave`);
  process.exitCode = failed ? 1 : 0;
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 2;
});
