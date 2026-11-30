// The falsifier for vproof: pages with one planted defect each, and a clean twin for each of them.
//
// A planted defect must be found exactly where it lives (class, viewport, scheme) and nothing else may be
// reported; a clean twin must come back with no defects at all. That second half is the point: a checker
// that fires on everything finds every planted defect too. One page is uneven by taste only (gaps of 97, 94
// and 103 px, a one-off 13.5 px size) and must also come back clean, because taste is not a defect.
//
// Coverage is checked to the control: a page with eleven different controls must report exactly which five
// can be exercised, that all five were, and why each of the other six was left alone; the same page with a
// press budget of two, or a per-row cap of one, must say what the limit left unpressed.
//
//   node test/run.mjs            all pages
//   node test/run.mjs jump       only pages whose name contains "jump"
//   VPROOF_BROWSER=webkit node test/run.mjs

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { capture } from "../skills/visual-proof/scripts/vproof.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, "out");

const page = (title, body, { head = "", css = "" } = {}) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>${head}
<style>body{margin:0;font:16px/1.4 Arial,"Liberation Sans",sans-serif;color:#222;background:#fff}main{padding:24px}${css}</style>
</head><body>${body}</body></html>`;

const PNG_1PX = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
const ALL = ["phone/light", "phone/dark", "desktop/light", "desktop/dark"];
const DARK = ["phone/dark", "desktop/dark"];
const at = (cls, states) => states.map((s) => `${cls}@${s}`);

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

const CASES = [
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
    expect: at("theme-bar", ["phone/dark"]),
    observe: { "theme-meta": ["desktop/dark"] },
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
];

function serve() {
  const pages = new Map(CASES.map((c) => [`/${c.name}.html`, c.html]));
  const server = createServer((req, res) => {
    const path = req.url.split("?")[0];
    if (pages.has(path)) {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(pages.get(path));
    } else {
      res.writeHead(404, { "content-type": "text/plain" });
      res.end("not found");
    }
  });
  return new Promise((done) => server.listen(0, "127.0.0.1", () => done(server)));
}

const sameSet = (want, got) => ({ missing: want.filter((x) => !got.includes(x)), extra: got.filter((x) => !want.includes(x)) });

async function main() {
  const only = process.argv[2] || "";
  const server = await serve();
  const origin = `http://127.0.0.1:${server.address().port}`;
  rmSync(OUT, { recursive: true, force: true });
  let failures = 0;
  for (const c of CASES.filter((c) => c.name.includes(only))) {
    const out = join(OUT, c.name);
    mkdirSync(out, { recursive: true });
    const run = await capture(`${origin}/${c.name}.html`, {
      out,
      viewports: ["phone", "desktop"],
      schemes: ["light", "dark"],
      locale: "en-US",
      act: true,
      maxActs: 40,
      perRow: 8,
      browser: process.env.VPROOF_BROWSER || "chromium",
      headed: false,
      ...(c.opts || {}),
    });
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
      for (const s of run.states) {
        const cov = s.coverage;
        for (const k of ["discovered", "eligible", "tested", "skipped", "notReached"]) {
          if (cov[k] !== c.coverage[k]) problems.push(`${s.viewport}/${s.scheme} ${k} ${cov[k]}, expected ${c.coverage[k]}`);
        }
        const wantReasons = c.coverage.reasons;
        for (const [r, n] of Object.entries(wantReasons)) if ((cov.reasons[r] || 0) !== n) problems.push(`${s.viewport}/${s.scheme} “${r}” ${cov.reasons[r] || 0}, expected ${n}`);
        for (const r of Object.keys(cov.reasons)) if (!(r in wantReasons)) problems.push(`${s.viewport}/${s.scheme} unexpected reason “${r}” ×${cov.reasons[r]}`);
      }
    }
    const ok = !problems.length;
    if (!ok) failures++;
    console.log(`${ok ? "PASS" : "FAIL"}  ${c.name.padEnd(20)} ${c.expect.length ? `expects ${c.expect.length}` : "expects none"}${c.coverage ? " + coverage" : ""}`);
    for (const p of problems.slice(0, 8)) console.log(`        ${p}`);
    if (defects.extra.length) for (const d of run.defects.filter((d) => defects.extra.includes(`${d.class}@${d.viewport}/${d.scheme}`)).slice(0, 4)) console.log(`        ${d.class} ${d.viewport}/${d.scheme}: ${d.what}`);
  }
  server.close();
  console.log(failures ? `\n${failures} page(s) failed` : "\nall pages behave");
  process.exitCode = failures ? 1 : 0;
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 2;
});
