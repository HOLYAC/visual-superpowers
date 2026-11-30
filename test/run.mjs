// The falsifier for vproof: pages with one planted defect each, and a clean twin for each of them.
//
// A planted defect must be found exactly where it lives (class, viewport, scheme) and nothing else may be
// reported; a clean twin must come back with no defects at all. That second half is the point: a checker
// that fires on everything finds every planted defect too. The last page is uneven by taste only (gaps of
// 97, 94 and 103 px, a one-off 13.5 px size) and must also come back clean, because taste is not a defect.
//
//   node test/run.mjs            all pages
//   node test/run.mjs jump       only pages whose name contains "jump"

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
  { name: "jump", html: TABS(""), expect: at("jump", ["phone/light", "desktop/light"]) },
  // The same column with room reserved for the longest phrase: picking a voice changes the words only.
  { name: "jump-clean", html: TABS("#phrase{min-height:calc(3 * 1.4em);margin:0}"), expect: [] },
  {
    name: "theme-bar",
    html: page("theme-bar", `<main><h1>Light page</h1></main>`, {
      head: '<meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)"><meta name="theme-color" content="#0a0a0a" media="(prefers-color-scheme: dark)">',
    }),
    expect: at("theme-bar", ["phone/dark", "desktop/dark"]),
  },
  { name: "theme-bar-clean", html: page("theme-bar-clean", `<main><h1>Light page</h1></main>`, { head: '<meta name="theme-color" content="#ffffff">' }), expect: [] },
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
      maxActs: 24,
      browser: process.env.VPROOF_BROWSER || "chromium",
      headed: false,
    });
    writeFileSync(join(out, "run.json"), JSON.stringify(run, null, 2));
    const got = [...new Set(run.defects.map((d) => `${d.class}@${d.viewport}/${d.scheme}`))].sort();
    const want = [...new Set(c.expect)].sort();
    const missing = want.filter((x) => !got.includes(x));
    const extra = got.filter((x) => !want.includes(x));
    const ok = !missing.length && !extra.length;
    if (!ok) failures++;
    console.log(`${ok ? "PASS" : "FAIL"}  ${c.name.padEnd(20)} ${want.length ? `expects ${want.length}` : "expects none"}${missing.length ? `  missing: ${missing.join(", ")}` : ""}${extra.length ? `  extra: ${extra.join(", ")}` : ""}`);
    if (extra.length) for (const d of run.defects.filter((d) => extra.includes(`${d.class}@${d.viewport}/${d.scheme}`))) console.log(`        ${d.class} ${d.viewport}/${d.scheme}: ${d.what}`);
  }
  server.close();
  console.log(failures ? `\n${failures} page(s) failed` : "\nall pages behave");
  process.exitCode = failures ? 1 : 0;
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 2;
});
