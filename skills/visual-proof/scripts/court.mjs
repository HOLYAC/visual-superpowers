// court.mjs: what counts as a defect, decided from the facts a run measured and nothing else.
//
// The court is a pure function of run.json. The browser is gone by the time it sits: every number it judges is
// already in the facts, so `vproof verify` runs the same court again and a verdict typed into a receipt by hand
// cannot survive it. It also compares two runs (what was fixed, what is new, what grew, what can no longer be
// checked) and holds a run against a ratchet file of per-screen ceilings.
//
// A class is a defect only when it is PROMOTED: its oracle has been shown to fire on planted defects and to stay
// silent on clean twins and on a corpus of real reference sites. Until then the same finding is reported as a
// candidate, with the same number and oracle, and does not fail a build. Unknowns are their own list: what the
// run could not settle is never folded into "clean".

export const COURT_VERSION = 1;

// contrast (pixels behind text axe-core left undecided) was promoted in 0.4.0. In 0.3 the corpus caught it twice
// reading text that was not there to read: pills under a layer of the page's own colour (vercel.com) and every
// line under a cookie dialog's dimming (bbc.com). Both kinds, and faded, moving and cut-off text, are now set
// aside before any pixel is read; on fourteen reference sites every faint reading left was true.
export const PROMOTED = new Set(["overlap", "theme-bar", "overflow", "broken-image", "console", "http", "network", "jump", "contrast"]);
const promoted = (cls) => PROMOTED.has(cls) || cls.startsWith("axe:");

// Resource types whose failure a visitor sees whatever origin served them: the page, its styles, scripts,
// pictures, fonts and media. A failed analytics beacon or prefetch on another origin is noted, not judged.
const RENDERED = new Set(["document", "stylesheet", "script", "image", "font", "media"]);
// Unknowns that leave a question about what a visitor sees open: --strict fails on them.
export const STRICT_UNKNOWNS = new Set(["contrast", "overlap"]);

const quote = (s) => `“${s}”`;
const rgbOf = (hex) => (hex && /^#[0-9a-f]{6}$/i.test(hex) ? [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) : null);
const apart = (a, b) => Math.max(...[0, 1, 2].map((i) => Math.abs(a[i] - b[i])));
const pathOf = (url) => {
  try {
    const u = new URL(url);
    return u.pathname + u.search;
  } catch {
    return url;
  }
};

function judgeState(s, run) {
  const where = { viewport: s.viewport, scheme: s.scheme };
  const f = s.facts || {};
  const found = [];
  const notes = [];
  const unknowns = [];
  const add = (item) => found.push({ ...where, ...item });
  const note = (item) => notes.push({ ...where, ...item });
  const narrow = s.viewport === "narrow";

  // Text over text: a crossing counts when the pixels show both runs there. Text that was moving when the frame
  // was held (an orbit, a marquee, an entrance still under way) is looked at, not judged.
  const bySig = new Map();
  for (const o of f.overlaps || []) {
    if (!o.checked) continue;
    if (!(o.visible && o.visible.a && o.visible.b)) continue;
    const cls = narrow ? "reflow-overlap" : o.moving ? "overlap-moving" : o.frame === "spacing" ? "text-spacing" : "overlap";
    const sig = `${cls}|${s.viewport}|${s.scheme}|${[...o.texts].sort().join(" + ")}`;
    const prev = bySig.get(sig);
    if (prev) {
      prev.count++;
      prev.boxes.push(o.box);
      prev.numbers.places = prev.count;
      for (const src of o.sources || []) if (!prev.sources.includes(src)) prev.sources.push(src);
      continue;
    }
    const item = {
      class: cls,
      what:
        cls === "text-spacing"
          ? `with the text spacing a reader may set (WCAG 1.4.12), ${quote(o.texts[0])} and ${quote(o.texts[1])} are drawn over each other`
          : `${quote(o.texts[0])} and ${quote(o.texts[1])} are drawn over each other${o.frame === "scrolled" ? " once the page is scrolled" : ""}${o.moving ? " while they move" : ""}`,
      numbers: { width: o.ix, height: o.iy, places: 1 },
      sources: [...(o.sources || [])],
      box: o.box,
      boxes: [o.box],
      count: 1,
      oracle: "ink boxes of the two runs (capitals to baseline), then the crossing's pixels on a held frame with each run's ink hidden in turn",
      sig,
    };
    bySig.set(sig, item);
    add(item);
  }
  if (f.overlapsUnchecked) unknowns.push({ ...where, kind: narrow ? "reflow-overlap" : "overlap", count: f.overlapsUnchecked, what: `${f.overlapsUnchecked} crossing(s) of text were not read from pixels (over the limit, or not on screen)` });

  // The phone's own bar. What the page shows under the top edge is read from pixels; a picture there has no one
  // colour to compare with. Safari 26 on iPhone is reported to ignore theme-color, so on WebKit it is noted.
  // At 320 px only reflow is asked about: sideways scrolling and text run into text.
  if (narrow) {
    const o = f.overflow;
    if (o && (!o.clipped || o.culprits.length)) {
      const c = o.culprits[0];
      add({
        class: "reflow",
        what: `at 320 px ${o.clipped ? `content is cut off at the right edge${c ? `: ${c.what} reaches ${c.right} px` : ""}` : `the page is ${o.scrollWidth} px wide and scrolls sideways${c ? `: ${c.what} reaches ${c.right} px` : ""}`} (WCAG 1.4.10)`,
        numbers: { scrollWidth: o.scrollWidth, viewport: o.viewport },
        box: c ? c.box : null,
        oracle: "document scroll width against a 320 px viewport, culprits read from element boxes",
        sig: `reflow|${s.viewport}|${s.scheme}`,
      });
    }
    const defects = [];
    for (const d of found) (promoted(d.class) ? defects : notes).push(promoted(d.class) ? d : { ...d, candidate: true });
    return { defects, observations: notes, unknowns };
  }

  const t = s.theme || {};
  const bar = rgbOf(t.bar);
  if (bar && t.strip) {
    if (t.strip.share < 0.6) note({ class: "theme-picture", what: `the top edge shows no single colour (${Math.round(t.strip.share * 100)}% is ${t.strip.colour}); the bar colour ${t.bar} is not judged against it` });
    else if (apart(bar, t.strip.rgb) > 12) {
      const rule = (t.metas || []).find((x) => x.active);
      const oracle = `active <meta name="theme-color"${rule && rule.media ? ` media="${rule.media}"` : ""}> against the pixels of the page's top edge`;
      const gap = Math.round(apart(bar, t.strip.rgb));
      if (s.size && s.size.mobile && !/^webkit/i.test(run.browser || "")) {
        add({ class: "theme-bar", what: `the phone paints its bar ${t.bar} over a ${t.strip.colour} page`, numbers: { channelGap: gap }, box: { x: 0, y: 0, w: s.page.width, h: 24 }, oracle, sig: `theme-bar|${s.viewport}|${s.scheme}` });
      } else if (s.size && s.size.mobile) {
        note({ class: "theme-meta", what: `theme-color says ${t.bar} while the page's top edge is ${t.strip.colour}; Safari 26 on iPhone is reported to ignore theme-color, so this is not judged on WebKit`, oracle });
      } else {
        note({ class: "theme-meta", what: `theme-color says ${t.bar} while the page's top edge is ${t.strip.colour}: phones paint their bar with it, Safari on a Mac its tab bar`, oracle });
      }
    }
  }

  const o = f.overflow;
  if (o && (!o.clipped || o.culprits.length)) {
    const c = o.culprits[0];
    add({
      class: "overflow",
      what: o.clipped
        ? `content is cut off at the right edge${c ? `: ${c.what} reaches ${c.right} px on a ${o.viewport} px screen` : ""}`
        : `the page is ${o.scrollWidth} px wide on a ${o.viewport} px screen and scrolls sideways${c ? `: ${c.what} reaches ${c.right} px` : ""}`,
      numbers: { scrollWidth: o.scrollWidth, viewport: o.viewport },
      sources: [...new Set((o.culprits || []).map((x) => x.source).filter(Boolean))],
      box: c ? c.box : null,
      oracle: "document scroll width against the viewport (scrollbars drawn on a desktop), culprits read from element boxes",
      sig: `overflow|${s.viewport}|${s.scheme}`,
    });
  }

  for (const b of f.broken || []) {
    add({ class: "broken-image", what: `an image did not load: ${pathOf(b.src)}`, numbers: {}, box: b.box, oracle: "img.complete with no natural size", sig: `broken-image|${s.viewport}|${s.scheme}|${pathOf(b.src)}` });
  }

  for (const text of f.console || []) {
    add({ class: "console", what: `console error: ${text}`, numbers: {}, box: null, oracle: "page errors and console.error during the visit", sig: `console|${s.viewport}|${s.scheme}|${text.replace(/\d+/g, "#").slice(0, 80)}` });
  }

  const seenNet = new Set();
  for (const n of f.network || []) {
    const k = `${n.status || n.error}|${n.url}`;
    if (seenNet.has(k)) continue;
    seenNet.add(k);
    // What the page is drawn with counts from any origin; the page's own API counts when its server fails (5xx).
    // A 4xx on a guest's auth probe or an analytics ping is the expected answer, not something seen.
    const visible = RENDERED.has(n.type) || (n.sameOrigin && (n.status ? n.status >= 500 : !["ping", "beacon", "other"].includes(n.type)));
    const label = n.status ? `HTTP ${n.status}` : n.error;
    const subject = n.sameOrigin ? pathOf(n.url) : n.url.slice(0, 160);
    if (visible) {
      add({
        class: n.status ? "http" : "network",
        what: `${label} for ${n.type} ${subject}`,
        numbers: n.status ? { status: n.status } : {},
        box: null,
        oracle: "requests of the visit, any origin, by what the visitor would lose: the page, styles, scripts, pictures, fonts, media",
        sig: `${n.status ? "http" : "network"}|${s.viewport}|${s.scheme}|${n.status || n.error}|${subject}`,
      });
    } else note({ class: "request-failed", what: `${label} for ${n.type} ${subject} (another origin, nothing a visitor sees)` });
  }

  const axe = f.axe || {};
  for (const v of axe.violations || []) {
    add({
      class: `axe:${v.id}`,
      what: `${v.help} (${v.count} element${v.count === 1 ? "" : "s"})`,
      numbers: { elements: v.count },
      count: v.count,
      nodes: v.nodes,
      sources: [...new Set((v.nodes || []).map((n) => n.source).filter(Boolean))],
      box: (v.nodes || []).find((n) => n.box)?.box || null,
      impact: v.impact,
      help: v.url,
      oracle: `axe-core ${run.axe}, WCAG 2.2 A/AA rules`,
      sig: `axe:${v.id}|${s.viewport}|${s.scheme}`,
    });
  }
  if (axe.failed) note({ class: "axe-failed", what: axe.failed });
  for (const r of axe.incomplete || []) {
    if (r.id === "color-contrast") continue;
    unknowns.push({ ...where, kind: `axe:${r.id}`, count: r.count, what: `axe-core could not decide ${r.id} for ${r.count} element(s): ${r.help}` });
  }

  // Contrast axe-core left undecided (text over a gradient, a picture, something partly in front), read from the
  // pixels behind the letters with the letters hidden.
  const low = (f.contrast || []).filter((c) => c.ratio !== undefined && c.ratio < c.needed);
  if (low.length) {
    const worst = low.reduce((w, c) => (c.ratio < w.ratio ? c : w), low[0]);
    add({
      class: "contrast",
      what: `text axe-core could not judge is too faint over what is behind it: ${low.length} element(s), the worst ${worst.ratio}:1 where ${worst.needed}:1 is needed (${worst.textColour} over ${worst.under})`,
      numbers: { elements: low.length, worst: worst.ratio, needed: worst.needed },
      count: low.length,
      nodes: low.slice(0, 6).map((c) => ({ target: c.target, source: c.source || null, summary: `${c.ratio}:1 (needs ${c.needed}:1), text ${c.textColour}`, box: c.box })),
      sources: [...new Set(low.map((c) => c.source).filter(Boolean))],
      box: worst.box,
      oracle: "pixels behind the letters on a held frame, the letters hidden, against the text colour at the opacity it is drawn with; only text drawn, uncovered and still (WCAG 1.4.3)",
      sig: `contrast|${s.viewport}|${s.scheme}`,
    });
  }
  const undecided = (f.contrast || []).filter((c) => c.ratio === undefined && !c.moving && !c.covered);
  if (undecided.length) unknowns.push({ ...where, kind: "contrast", count: undecided.length, what: `contrast of ${undecided.length} element(s) could be read neither by axe-core nor from pixels: ${[...new Set(undecided.map((c) => c.unknown))].join("; ")}` });
  const aside = (f.contrast || []).filter((c) => c.moving || c.covered);
  if (aside.length) {
    const why = {};
    for (const c of aside) {
      const k = typeof (c.moving || c.covered) === "string" ? c.moving || c.covered : c.moving ? "moving when the frame was held" : "under something opaque at that moment";
      why[k] = (why[k] || 0) + 1;
    }
    note({ class: "contrast-not-judged", what: `contrast of ${aside.length} element(s) not judged, as not drawn or not still: ${Object.entries(why).map(([k, n]) => `${n} ${k}`).join("; ")}` });
  }

  // Pressing.
  const ex = f.explore || {};
  for (const r of ex.rows || []) {
    if (!r.moves || !r.moves.length) continue;
    const worst = Math.max(...r.moves.map((m) => m.worst));
    const causes = [...new Set(r.moves.map((m) => m.cause).filter(Boolean))];
    const sources = [...new Set(r.moves.map((m) => m.source).filter(Boolean))];
    add({
      class: "jump",
      what: `the row ${r.label} moves when you use it: ${r.moves.map((m) => `${quote(m.name)} ${m.clamp ? `${m.worst} px (the page got shorter and the browser scrolled it)` : m.self ? `${m.dy !== null && Math.abs(m.dy) >= Math.abs(m.dx) ? m.dy : m.dx} px` : `row ${m.worst} px`}`).join(", ")}${causes.length ? ` — caused by ${causes[0]}` : ""}`,
      numbers: { worst, presses: r.moves.length },
      moves: r.moves,
      causes,
      sources,
      keys: r.keys,
      shots: r.shots || null,
      box: null,
      oracle: "positions of the row's controls on screen before and after each press: layout position (transforms and inner scrolling left out), and the scroll the browser forced when the page got shorter",
      sig: `jump|${s.viewport}|${s.scheme}|${r.label}`,
    });
  }
  for (const n of ex.notes || []) note(n);

  // Candidates and other looks.
  for (const c of f.clipped || []) {
    if (c.ellipsis || c.moving) continue;
    add({ class: "clipped-text", what: `${quote(c.text)} is cut off by ${c.by}: ${c.cut} px of its letters are hidden, with no ellipsis and nothing to scroll`, numbers: { cut: c.cut }, sources: c.source ? [c.source] : [], box: null, oracle: "glyph extent of each line against its clipping ancestors (overflow hidden or clip)", sig: `clipped-text|${s.viewport}|${s.scheme}|${c.text.slice(0, 40)}` });
  }
  for (const c of (f.spacing && f.spacing.clipped) || []) {
    add({ class: "text-spacing", what: `with the text spacing a reader may set (WCAG 1.4.12), ${quote(c.text)} is cut off by ${c.by} (${c.cut} px)`, numbers: { cut: c.cut }, box: null, oracle: "line height 1.5, letter spacing 0.12em, word spacing 0.16em, paragraph spacing 2em, then the glyph extent of each line against its clipping ancestors", sig: `text-spacing|${s.viewport}|${s.scheme}|${c.text.slice(0, 40)}` });
  }
  for (const h of f.hidden || []) {
    add({ class: "hidden-at-rest", what: `${h.what} stays invisible (opacity 0) after the page was scrolled through: ${h.chars} characters nobody can read`, numbers: { chars: h.chars }, box: h.box, oracle: "computed opacity of in-flow blocks after a full scroll and the entrance animations' time", sig: `hidden-at-rest|${s.viewport}|${s.scheme}|${h.what.slice(0, 60)}` });
  }
  if (f.cls && f.cls.value >= 0.1) {
    add({ class: "load-shift", what: `the page moves while it loads: cumulative layout shift ${f.cls.value} (good is 0.1 or less, poor above 0.25)`, numbers: { cls: f.cls.value }, box: null, oracle: "the browser's layout-shift entries without recent input, largest session window", sig: `load-shift|${s.viewport}|${s.scheme}` });
  }
  const focus = f.focus;
  if (focus) {
    for (const x of focus.invisible || []) add({ class: "focus-invisible", what: `${quote(x.name || x.role)} shows no sign of keyboard focus: the pixels around it are the same focused and not (WCAG 2.4.7)`, numbers: {}, box: x.box, oracle: "pixels around the control with keyboard focus and after it left, on a still page", sig: `focus-invisible|${s.viewport}|${s.scheme}|${x.role}|${x.name}` });
    for (const x of focus.obscured || []) add({ class: "focus-obscured", what: `${quote(x.name || x.role)} gets keyboard focus under ${x.by}, which hides it entirely (WCAG 2.4.11)`, numbers: {}, box: x.box, oracle: "hit-testing five points of the focused control", sig: `focus-obscured|${s.viewport}|${s.scheme}|${x.role}|${x.name}` });
    if (focus.unknown) unknowns.push({ ...where, kind: "focus", count: focus.unknown, what: `${focus.unknown} focus stop(s) changed by themselves while looked at; their focus indicator was not judged` });
  }
  for (const h of (f.hover && f.hover.moves) || []) {
    add({ class: "hover-jump", what: `pointing at ${quote(h.hovered)} moves ${h.moved.map(quote).join(", ")} by up to ${h.worst} px`, numbers: { worst: h.worst }, box: null, oracle: "layout positions of the controls before and while the pointer is over one, net of what moves by itself", sig: `hover-jump|${s.viewport}|${s.scheme}|${h.hovered}` });
  }
  for (const p of ex.slow || []) {
    add({ class: "slow-response", what: `pressing ${quote(p.name)} takes ${p.inp} ms to show anything (input to next paint; good is 200 ms or less)`, numbers: { inp: p.inp }, box: null, oracle: "the browser's event timing for the press (interaction to next paint)", sig: `slow-response|${s.viewport}|${s.scheme}|${p.name}` });
  }
  for (const b of ex.blocked || []) {
    add({ class: "hit-blocked", what: `${quote(b.name || b.role)} cannot be pressed: ${b.by} lies on top of it${b.opacity < 1 ? ` (the control is drawn at ${Math.round(b.opacity * 100)}% opacity)` : ""}`, numbers: {}, box: b.box || null, oracle: "the element on top at the middle of the control, asked of the control's own tree", sig: `hit-blocked|${s.viewport}|${s.scheme}|${b.key}` });
  }

  const defects = [];
  for (const d of found) {
    if (promoted(d.class)) defects.push(d);
    else notes.push({ ...d, candidate: true });
  }
  return { defects, observations: notes, unknowns };
}

export function judge(run) {
  const out = { defects: [], observations: [], unknowns: [] };
  for (const s of run.states) {
    const j = judgeState(s, run);
    out.defects.push(...j.defects);
    out.observations.push(...j.observations);
    out.unknowns.push(...j.unknowns);
  }
  out.defects.forEach((d, i) => (d.id = `D${i + 1}`));
  return out;
}

const NOT_REACHED = /^the press budget ran out|^the per-row cap/;
export const notReachedOf = (run) => run.states.reduce((n, s) => n + (s.coverage ? s.coverage.notReached : 0), 0);
// Presses that ended in an error (not something lying on the control, which is a finding of its own, hit-blocked):
// whether that control moves its row is as open as if it had never been reached.
export const failedOf = (run) => run.states.reduce((n, s) => n + (s.coverage ? s.coverage.failed || 0 : 0), 0);
export const strictUnknownsOf = (run) => (run.unknowns || []).filter((u) => STRICT_UNKNOWNS.has(u.kind)).reduce((n, u) => n + u.count, 0);

// The exit code from everything a run was asked to hold. --fail: a defect, or a control that could be pressed
// before a change and cannot after, fails it (1); so does a ratchet that does not hold. --strict: what the run
// could not settle fails it (3): controls left unpressed by its limits or by an error, contrast or a crossing it
// could not read, and a defect from before the change that could not be checked after it.
export function exitOf(v, opt, diff = null, ratchet = null) {
  if (opt.fail && (v.defects || (diff && diff.lost.length))) return 1;
  if (ratchet && !ratchet.pass) return 1;
  if (opt.strict && (v.notReached || v.failed || v.unknown || (diff && diff.unverified.length))) return 3;
  return 0;
}

export function verdictOf(run, opt, diff = null, ratchet = null) {
  const v = {
    defects: run.defects.length,
    candidates: run.observations.filter((o) => o.candidate).length,
    notReached: notReachedOf(run),
    failed: failedOf(run),
    unknown: strictUnknownsOf(run),
  };
  if (diff) v.compare = { fixed: diff.fixed.length, remaining: diff.remaining.length, introduced: diff.introduced.length, unverified: diff.unverified.length, lost: diff.lost.length };
  if (ratchet) v.ratchet = ratchet.pass ? "holds" : "does not hold";
  return { ...v, exit: exitOf(v, opt, diff, ratchet) };
}

// ---- before and after ----------------------------------------------------------------------------------

const coverageMap = (run) => {
  const m = new Map();
  for (const s of run.states) for (const c of (s.coverage && s.coverage.controls) || []) m.set(`${s.viewport}|${s.scheme}|${c.key}`, c);
  return m;
};

// Fixed means gone while still looked at. A defect whose subject could not be checked afterwards (its row no
// longer pressed, its screen not taken) is unverified, not fixed; a control that was pressed before and cannot
// be pressed now is lost, and counts against the change like a new defect. A defect that grew (more elements,
// more places) is new as far as the change is concerned.
export function compareRuns(before, after) {
  const b = new Map(before.defects.map((d) => [d.sig, d]));
  const a = new Map(after.defects.map((d) => [d.sig, d]));
  const covB = coverageMap(before);
  const covA = coverageMap(after);
  const statesA = new Set(after.states.map((s) => `${s.viewport}|${s.scheme}`));
  const introduced = [];
  const remaining = [];
  for (const [k, d] of a) {
    const was = b.get(k);
    if (!was) introduced.push(d);
    else if ((d.count || 1) > (was.count || 1)) introduced.push({ ...d, grew: { from: was.count || 1, to: d.count || 1 } });
    else remaining.push(d);
  }
  const fixed = [];
  const unverified = [];
  for (const [k, d] of b) {
    if (a.has(k)) continue;
    const screen = `${d.viewport}|${d.scheme}`;
    let checked = statesA.has(screen);
    if (checked && d.class === "jump") checked = (d.keys || []).every((key) => (covA.get(`${screen}|${key}`) || {}).status === "tested");
    (checked ? fixed : unverified).push(d);
  }
  const lost = [];
  for (const [k, c] of covB) {
    if (c.status !== "tested") continue;
    const now = covA.get(k);
    if (now && (now.status === "blocked" || now.status === "failed")) {
      const [viewport, scheme] = k.split("|");
      lost.push({ viewport, scheme, key: c.key, name: c.name, role: c.role, was: "pressed", now: now.status, reason: now.reason });
    }
  }
  return { versions: { before: before.version, after: after.version }, fixed, remaining, introduced, unverified, lost };
}

// ---- the ratchet -------------------------------------------------------------------------------------

// Ceilings per page, class and screen. Over a ceiling fails; a class or screen with no ceiling fails; and a
// ceiling higher than what was found fails too, naming the number to lower it to, so an improvement is locked in
// by the same commit instead of leaving room for the next regression. Untested controls and strict unknowns
// have ceilings like defects do, so losing the ability to check something cannot pass as getting better.
export function ratchetCounts(runs) {
  const counts = new Map();
  const bump = (k, n) => counts.set(k, (counts.get(k) || 0) + n);
  for (const run of runs) {
    const page = pathOf(run.url);
    for (const s of run.states) {
      const scr = `${s.viewport}|${s.scheme}`;
      for (const d of run.defects.filter((x) => x.viewport === s.viewport && x.scheme === s.scheme)) bump(`${page}|${d.class}|${scr}`, d.count || 1);
      for (const u of (run.unknowns || []).filter((x) => x.viewport === s.viewport && x.scheme === s.scheme && STRICT_UNKNOWNS.has(x.kind))) bump(`${page}|unknown:${u.kind}|${scr}`, u.count);
      const untested = ((s.coverage && s.coverage.controls) || []).filter((c) => c.kind && c.status !== "tested").length;
      bump(`${page}|untested|${scr}`, untested);
    }
  }
  return counts;
}

export function ratchetCheck(runs, file) {
  const ceilings = (file && file.ceilings) || {};
  const counts = ratchetCounts(runs);
  const rows = [];
  const keys = new Set([...counts.keys(), ...Object.keys(ceilings).filter((k) => runs.some((r) => k.startsWith(`${pathOf(r.url)}|`)))]);
  for (const k of [...keys].sort()) {
    const found = counts.get(k) || 0;
    const allowed = Object.prototype.hasOwnProperty.call(ceilings, k) ? ceilings[k] : null;
    const state = allowed === null ? (found ? "UNLISTED" : "ok") : found > allowed ? "OVER" : found < allowed ? "SLACK" : "ok";
    rows.push({ key: k, found, allowed, state });
  }
  return { rows, pass: rows.every((r) => r.state === "ok") };
}

export const ratchetFrom = (runs) => ({ version: 1, ceilings: Object.fromEntries([...ratchetCounts(runs).entries()].filter(([, n]) => n > 0).sort()) });
