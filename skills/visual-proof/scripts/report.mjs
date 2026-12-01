// report.mjs: turns a vproof run (and, when given, the run before it) into one HTML page a person can read.
//
// The page shows defects first, each with the sentence, the number and the oracle that measured it and a
// crop of the screen where it happens; then every screen with the defects marked on it (a curtain between
// before and after when there is a before); then what the interface is made of, counted and labelled as not
// judged; then the observations that are not defects. Screenshots stay files next to the run and are linked
// by relative path, so the page can be opened straight from disk.

import { relative } from "node:path";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const rel = (from, to) => relative(from, to).split("\\").join("/");
const px = (v) => `${Math.round(v * 100) / 100}px`;
const numeric = (v) => parseFloat(v);
const where = (d) => `${d.viewport} · ${d.scheme}`;

const CSS = `
:root{--bg:#fbfbfa;--panel:#fff;--ink:#1d1d1b;--soft:#6b6b66;--line:#e6e5e1;--bad:#c2410c;--bad-bg:#fff1e8;--good:#15803d;--good-bg:#ecfdf3;--note:#475569;--mark:#ea580c}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){--bg:#121211;--panel:#1b1b19;--ink:#ecebe7;--soft:#9b9a94;--line:#2c2c29;--bad:#fb923c;--bad-bg:#2a1a10;--good:#4ade80;--good-bg:#0f2417;--note:#94a3b8;--mark:#fb923c}}
:root[data-theme="dark"]{--bg:#121211;--panel:#1b1b19;--ink:#ecebe7;--soft:#9b9a94;--line:#2c2c29;--bad:#fb923c;--bad-bg:#2a1a10;--good:#4ade80;--good-bg:#0f2417;--note:#94a3b8;--mark:#fb923c}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:1120px;margin:0 auto;padding:32px 16px 64px}
h1{font-size:28px;line-height:1.2;margin:0 0 4px;letter-spacing:-.01em}
h2{font-size:19px;margin:40px 0 12px}
h3{font-size:15px;margin:0 0 6px}
a{color:inherit}
.meta{color:var(--soft);font-size:13px}
.strip{display:flex;flex-wrap:wrap;gap:8px;margin:18px 0 0}
.chip{display:inline-flex;align-items:center;gap:6px;border:1px solid var(--line);background:var(--panel);border-radius:999px;padding:3px 10px;font-size:13px}
.chip b{font-variant-numeric:tabular-nums}
.chip.bad{border-color:transparent;background:var(--bad-bg);color:var(--bad)}
.chip.good{border-color:transparent;background:var(--good-bg);color:var(--good)}
.cards{display:grid;gap:12px}
.card{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:14px 16px;display:grid;gap:10px}
.card .head{display:flex;flex-wrap:wrap;gap:8px;align-items:baseline}
.card .what{font-size:15px}
.card .how{font-size:12.5px;color:var(--soft)}
.tag{font:600 12px/1.6 ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--bad)}
.tag.fixed{color:var(--good)}
.evidence{display:flex;flex-wrap:wrap;gap:12px;align-items:flex-start}
.evidence figure{margin:0;display:grid;gap:4px}
.evidence figcaption{font-size:12px;color:var(--soft)}
.evidence img{max-width:100%;border:1px solid var(--line);border-radius:6px;display:block}
.crop{position:relative;border:1px solid var(--line);border-radius:6px;background-repeat:no-repeat;max-width:100%}
.crop i{position:absolute;outline:2px solid var(--mark);outline-offset:1px;border-radius:2px}
ul.nodes{margin:0;padding-left:18px;font-size:12.5px;color:var(--soft)}
ul.nodes code{color:var(--ink)}
.screens{display:flex;flex-wrap:wrap;gap:20px;align-items:flex-start}
.screen{display:grid;gap:6px}
.frame{position:relative;border:1px solid var(--line);border-radius:8px;overflow:hidden;background:var(--panel)}
.frame img{display:block;width:100%}
.frame svg{position:absolute;inset:0;width:100%;height:100%}
.frame svg rect{fill:none;stroke:var(--mark);stroke-width:3;vector-effect:non-scaling-stroke}
.curtain .top{position:absolute;inset:0;clip-path:inset(0 calc(100% - var(--x,50%)) 0 0)}
.curtain .top img{width:100%}
.curtain input{width:100%}
.legend{font-size:12px;color:var(--soft)}
table{border-collapse:collapse;font-size:13px}
td,th{padding:3px 10px 3px 0;text-align:left;vertical-align:top}
th{color:var(--soft);font-weight:500}
.inv{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:12px}
.inv section{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:12px 14px}
.sw{display:inline-block;width:12px;height:12px;border-radius:3px;border:1px solid var(--line);vertical-align:-2px;margin-right:6px}
.num{font-variant-numeric:tabular-nums;color:var(--soft)}
.obs{font-size:13px;color:var(--note)}
.empty{color:var(--good);font-weight:600}
`;

function crop(state, box, shotUrl, maxWidth = 520) {
  const pad = 16;
  const x = Math.max(0, box.x - pad);
  const y = Math.max(0, box.y - pad);
  const w = Math.min(state.page.width - x, box.w + pad * 2);
  const h = Math.min(state.page.shotHeight - y, box.h + pad * 2);
  if (w <= 0 || h <= 0) return "";
  const k = Math.min(2, maxWidth / w);
  return `<div class="crop" style="width:${px(w * k)};height:${px(h * k)};background-image:url('${esc(shotUrl)}');background-size:${px(state.page.width * k)} ${px(state.page.shotHeight * k)};background-position:${px(-x * k)} ${px(-y * k)}"><i style="left:${px((box.x - x) * k)};top:${px((box.y - y) * k)};width:${px(box.w * k)};height:${px(box.h * k)}"></i></div>`;
}

function card(d, run, dir, outDir, status) {
  const state = run.states.find((s) => s.viewport === d.viewport && s.scheme === d.scheme);
  let evidence = "";
  if (d.shots && d.shots.before) {
    evidence = `<div class="evidence"><figure><img src="${esc(rel(outDir, `${dir}/${d.shots.before}`))}" alt=""><figcaption>before the click</figcaption></figure><figure><img src="${esc(rel(outDir, `${dir}/${d.shots.after}`))}" alt=""><figcaption>after the click</figcaption></figure></div>`;
  } else if (d.box && state) {
    evidence = `<div class="evidence">${crop(state, d.box, rel(outDir, `${dir}/${state.shot}`))}</div>`;
  }
  const nodes = d.nodes && d.nodes.length ? `<ul class="nodes">${d.nodes.slice(0, 3).map((n) => `<li><code>${esc(n.target)}</code>${n.source ? ` <span class="meta">(${esc(n.source)})</span>` : ""} ${esc(n.summary)}</li>`).join("")}</ul>` : "";
  const sources = d.sources && d.sources.length ? `source ${d.sources.slice(0, 3).map((s) => `<code>${esc(s)}</code>`).join(", ")} · ` : "";
  const numbers = Object.entries(d.numbers || {}).map(([k, v]) => `${esc(k)} ${esc(v)}`).join(" · ");
  return `<article class="card"><div class="head"><span class="tag ${status === "fixed" ? "fixed" : ""}">${esc(d.class)}</span><span class="meta">${esc(where(d))}${status ? ` · ${esc(status)}` : ""}</span></div><div class="what">${esc(d.what)}</div>${evidence}${nodes}<div class="how">${sources}${numbers ? `${numbers} · ` : ""}measured by ${esc(d.oracle)}${d.help ? ` · <a href="${esc(d.help)}">rule</a>` : ""}</div></article>`;
}

function frame(state, run, dir, outDir) {
  const boxes = run.defects.filter((d) => d.viewport === state.viewport && d.scheme === state.scheme && d.box);
  const vb = `0 0 ${state.page.width} ${state.page.shotHeight}`;
  return `<div class="frame"><img src="${esc(rel(outDir, `${dir}/${state.shot}`))}" alt="${esc(`${state.viewport} ${state.scheme}`)}"><svg viewBox="${vb}" preserveAspectRatio="none">${boxes.map((d) => `<rect x="${d.box.x}" y="${d.box.y}" width="${Math.max(2, d.box.w)}" height="${Math.max(2, d.box.h)}"><title>${esc(d.what)}</title></rect>`).join("")}</svg></div>`;
}

function screens(run, opts) {
  const width = (s) => (s.size.width <= 500 ? 300 : 520);
  return `<div class="screens">${run.states
    .map((s) => {
      const b = opts.before && opts.before.states.find((x) => x.viewport === s.viewport && x.scheme === s.scheme);
      if (!b) return `<div class="screen" style="width:${width(s)}px"><div class="legend">${esc(`${s.viewport} · ${s.scheme}`)}</div>${frame(s, run, opts.runDir, opts.outDir)}</div>`;
      return `<div class="screen curtain" style="width:${width(s)}px"><div class="legend">${esc(`${s.viewport} · ${s.scheme}`)}: before on the left of the line, after on the right</div><div class="frame-pair" style="position:relative">${frame(s, run, opts.runDir, opts.outDir)}<div class="top">${frame(b, opts.before, opts.beforeDir, opts.outDir)}</div></div><input type="range" min="0" max="100" value="50" aria-label="Move the curtain between before and after" oninput="this.previousElementSibling.style.setProperty('--x', this.value + '%')"></div>`;
    })
    .join("")}</div>`;
}

// What was actually exercised on each screen, and why the rest was not: a clean screen with half its
// controls skipped must read as exactly that.
function coverage(run) {
  const states = run.states.filter((s) => s.coverage);
  if (!states.length) return "";
  const rows = states
    .map((s) => {
      const c = s.coverage;
      return `<tr><td>${esc(`${s.viewport} · ${s.scheme}`)}</td><td class="num">${c.discovered}</td><td class="num">${c.eligible}</td><td class="num">${c.tested}</td><td class="num">${c.blocked || 0}</td><td class="num">${c.skipped}</td></tr>`;
    })
    .join("");
  const reasons = {};
  for (const s of states) for (const [k, v] of Object.entries(s.coverage.reasons)) reasons[k] = (reasons[k] || 0) + v;
  const reasonRows = Object.entries(reasons)
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `<tr><td>${esc(k)}</td><td class="num">${v}</td></tr>`)
    .join("");
  const list = (s) =>
    s.coverage.controls
      .map((c) => `<tr><td>${esc(c.name || "(no name)")}</td><td>${esc(c.role)}</td><td>${esc(c.kind || "")}</td><td>${esc(c.status)}</td><td>${esc(c.reason || "")}</td></tr>`)
      .join("");
  return `<p class="meta">Found: every visible control, inside open shadow roots too. Exercisable: one vproof can use without leaving a trace (pick one of several, flip a toggle and back, open a disclosure and close it, choose each option of a select). Blocked: something else lies on top of it, so a press would land there. A control that was not exercised has not been checked for jumps; it is not reported as fine.</p>
<table><tr><th>screen</th><th>found</th><th>exercisable</th><th>exercised</th><th>blocked</th><th>not exercised</th></tr>${rows}</table>
${reasonRows ? `<h3 style="margin-top:14px">Why controls were skipped (all screens)</h3><table>${reasonRows}</table>` : ""}
${states.map((s) => `<details><summary class="meta">${esc(`${s.viewport} · ${s.scheme}`)}: every control</summary><table><tr><th>name</th><th>role</th><th>kind</th><th>status</th><th>reason</th></tr>${list(s)}</table></details>`).join("")}`;
}

function inventory(run) {
  const state = run.states.find((s) => s.viewport === "desktop" && s.scheme === "light") || run.states[0];
  if (!state) return "";
  const inv = state.inventory;
  const list = (rows, opts = {}) =>
    `<table>${(opts.sort ? [...rows].sort((a, b) => numeric(a.value) - numeric(b.value)) : rows)
      .slice(0, opts.limit || 16)
      .map((r) => `<tr><td>${opts.swatch ? `<span class="sw" style="background:${esc(r.value.split(" ")[0])}"></span>` : ""}${esc(r.value)}</td><td class="num">${r.count}</td></tr>`)
      .join("")}</table>`;
  return `<p class="meta">Read from ${esc(`${state.viewport} · ${state.scheme}`)}, ${inv.elements} visible elements. Counted, not judged: a one-off size or colour may be a slip or a decision, and only a person can tell which.</p>
<div class="inv">
<section><h3>Typefaces</h3>${list(inv.font)}</section>
<section><h3>Text sizes</h3>${list(inv.size, { sort: true, limit: 20 })}</section>
<section><h3>Weights</h3>${list(inv.weight, { sort: true })}</section>
<section><h3>Line heights</h3>${list(inv.leading, { sort: true, limit: 20 })}</section>
<section><h3>Text colours</h3>${list(inv.ink, { swatch: true })}</section>
<section><h3>Fills</h3>${list(inv.fill, { swatch: true })}</section>
<section><h3>Radii</h3>${list(inv.radius, { sort: true })}</section>
<section><h3>Spacing</h3>${list(inv.space, { sort: true, limit: 24 })}</section>
</div>`;
}

export function renderReport(run, opts) {
  const { outDir, runDir, before, beforeDir, diff } = opts;
  const counts = {};
  for (const d of run.defects) counts[d.class] = (counts[d.class] || 0) + 1;
  const covered = run.states.filter((s) => s.coverage);
  const exercised = covered.reduce((n, s) => n + s.coverage.tested, 0);
  const exercisable = covered.reduce((n, s) => n + s.coverage.eligible, 0);
  const found = covered.reduce((n, s) => n + s.coverage.discovered, 0);
  const strip =
    (Object.keys(counts).length
      ? Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<span class="chip bad">${esc(k)} <b>${v}</b></span>`).join("")
      : `<span class="chip good">no defects found</span>`) +
    (covered.length ? `<span class="chip">exercised <b>${exercised}</b> of ${exercisable} exercisable (${found} controls found, all screens)</span>` : "");
  const unverified = (diff && diff.unverified) || [];
  const lost = (diff && diff.lost) || [];
  const compareStrip = diff
    ? `<div class="strip"><span class="chip good">fixed <b>${diff.fixed.length}</b></span><span class="chip ${diff.remaining.length ? "bad" : ""}">still there <b>${diff.remaining.length}</b></span><span class="chip ${diff.introduced.length ? "bad" : ""}">new or grown <b>${diff.introduced.length}</b></span><span class="chip ${unverified.length ? "bad" : ""}">gone but not checked <b>${unverified.length}</b></span><span class="chip ${lost.length ? "bad" : ""}">controls lost <b>${lost.length}</b></span></div>`
    : "";
  const defects = diff
    ? [
        ...diff.introduced.map((d) => card(d, run, runDir, outDir, d.grew ? `grew from ${d.grew.from} to ${d.grew.to}` : "new")),
        ...diff.remaining.map((d) => card(d, run, runDir, outDir, "still there")),
        ...unverified.map((d) => card(d, before, beforeDir, outDir, "gone, but what it was about could not be checked after")),
        ...diff.fixed.map((d) => card(d, before, beforeDir, outDir, "fixed")),
      ]
    : run.defects.map((d) => card(d, run, runDir, outDir));
  const lostList = lost.length
    ? `<h2>Controls lost</h2><p class="meta">Pressed before the change, no longer pressable after it.</p><ul class="obs">${lost.map((l) => `<li>${esc(`${l.viewport} · ${l.scheme}`)}: ${esc(l.name || l.role)} (${esc(l.now)}: ${esc(l.reason || "")})</li>`).join("")}</ul>`
    : "";
  const unknowns = (run.unknowns || []).length
    ? `<h2>Unknown</h2><p class="meta">What this run could not settle. None of it is counted as fine.</p><ul class="obs">${run.unknowns.map((u) => `<li>${esc(`${u.viewport} · ${u.scheme}`)}: ${esc(u.what)}</li>`).join("")}</ul>`
    : "";
  const candidates = run.observations.filter((o) => o.candidate);
  const others = run.observations.filter((o) => !o.candidate);
  const observations =
    (candidates.length
      ? `<h2>Candidates</h2><p class="meta">Measured the same way as defects, by checks that have not yet been shown to stay silent on clean pages and reference sites. They do not fail a build.</p><div class="cards">${candidates.map((d) => card(d, run, runDir, outDir, "candidate")).join("")}</div>`
      : "") +
    (others.length
      ? `<h2>Observations, not defects</h2><ul class="obs">${others.map((o) => `<li>${esc(`${o.viewport || ""} ${o.scheme || ""}`.trim())}: ${esc(o.what)}${o.note ? ` (${esc(o.note)})` : ""}</li>`).join("")}</ul>`
      : "");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Visual proof</title><style>${CSS}</style></head>
<body><main>
<h1>Visual proof</h1>
<div class="meta">${esc(run.url)} · ${esc(run.started.replace("T", " ").replace(/\.\d+Z$/, " UTC"))} · ${esc(run.browser)} on ${esc(run.host)}${run.args.length ? ` (${esc(run.args.join(" "))})` : ""} · locale ${esc(run.locale)}${run.axe ? ` · axe-core ${esc(run.axe)}` : ""}</div>
${before ? `<div class="meta">compared with ${esc(before.url)} · ${esc(before.started.replace("T", " ").replace(/\.\d+Z$/, " UTC"))}</div>` : ""}
<div class="strip">${strip}</div>${compareStrip}
<h2>Defects</h2>
<p class="meta">Each one is something a visitor runs into, with the number that shows it and what measured it. Nothing here is a style preference.</p>
<div class="cards">${defects.length ? defects.join("") : `<p class="empty">None of the measured defect classes occurs on these screens.</p>`}</div>
${lostList}
${unknowns}
<h2>Coverage</h2>
${coverage(run)}
<h2>Screens</h2>
${screens(run, opts)}
<h2>What the interface is made of</h2>
${inventory(run)}
${observations}
</main></body></html>`;
}
