// measure.js: evaluated inside the page by vproof.mjs as `(source)(options)`.
//
// It reads the rendered page and returns what a defect claim rests on, in CSS pixels: where each run of text
// puts its ink, which runs are drawn over each other with nothing opaque between them, where every control
// sits, what colour the browser paints its own bar with and what it sits on, whether the page is wider than
// the screen, which images failed, and what the interface is made of (fonts, sizes, colours, radii,
// spacing), counted.
//
// It writes three things into the page and takes two of them back: a zero-size colour swatch and a style
// that makes every element answer hit-testing are removed before it returns; a data-vproof index stays on
// each control, because vproof.mjs clicks by it.
async (options) => {
  const mode = (options && options.mode) || "full";
  const doc = document.documentElement;
  // The layout viewport, in the coordinates boxes and hit-testing use. innerWidth is the visual viewport: an
  // emulated phone zooms out to show a page wider than itself, and innerWidth grows with it.
  const vw = doc.clientWidth;
  const vh = doc.clientHeight;
  const r1 = (n) => Math.round(n * 10) / 10;

  // ---- colour ------------------------------------------------------------------------------------------
  // Colours come from the CSS engine, converted by color-mix() into sRGB floats, so lab(), oklch() and
  // var()-built colours read the same as #hex. A canvas readback would be 8-bit and premultiplied.
  const swatch = document.createElement("i");
  swatch.style.cssText = "position:absolute;left:-9999px;top:0;width:0;height:0";
  document.body.appendChild(swatch);
  const colours = new Map();
  const srgb = (css) => {
    if (!css || !CSS.supports("color", css)) return null;
    if (colours.has(css)) return colours.get(css);
    swatch.style.color = "";
    swatch.style.color = `color-mix(in srgb, ${css} 100%, transparent)`;
    const got = getComputedStyle(swatch).color;
    let m = got.match(/^color\(srgb ([-\d.e]+) ([-\d.e]+) ([-\d.e]+)(?: \/ ([-\d.e]+))?\)$/);
    let out = null;
    if (m) out = [+m[1] * 255, +m[2] * 255, +m[3] * 255, m[4] === undefined ? 1 : +m[4]];
    else if ((m = got.match(/^rgba?\(([\d.]+), ([\d.]+), ([\d.]+)(?:, ([\d.]+))?\)$/))) {
      out = [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : +m[4]];
    }
    colours.set(css, out);
    return out;
  };
  const hex = (c) =>
    c ? "#" + c.slice(0, 3).map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("") : null;
  const clear = (c) => !c || c[3] < 0.02;
  const solid = (c) => !!c && c[3] > 0.9;
  const apart = (a, b) => Math.max(...[0, 1, 2].map((i) => Math.abs(a[i] - b[i])));

  // ---- style, visibility, clipping -------------------------------------------------------------------
  const styles = new Map();
  const style = (el) => {
    let s = styles.get(el);
    if (!s) styles.set(el, (s = getComputedStyle(el)));
    return s;
  };
  const faded = new Map();
  // Opacity multiplies down the tree, so an ancestor at zero hides everything under it.
  const fadedOut = (el) => {
    if (!el || el === doc) return false;
    if (faded.has(el)) return faded.get(el);
    const out = +style(el).opacity < 0.02 || fadedOut(el.parentElement);
    faded.set(el, out);
    return out;
  };
  const shown = (el) => {
    const s = style(el);
    return s.display !== "none" && s.visibility === "visible" && !fadedOut(el);
  };
  // The part of a rectangle (viewport px) that survives every clipping ancestor, or null. The usual
  // visually-hidden patterns (a 1 px box with overflow hidden, clip: rect(0 0 0 0), clip-path: inset(50%))
  // come out empty here, which is what a visitor sees of them.
  const unclipped = (el, r) => {
    let x0 = r.left, y0 = r.top, x1 = r.right, y1 = r.bottom;
    for (let e = el; e && e !== doc; e = e.parentElement) {
      const s = style(e);
      const cx = s.overflowX !== "visible", cy = s.overflowY !== "visible";
      if (cx || cy) {
        const b = e.getBoundingClientRect();
        if (cx) { x0 = Math.max(x0, b.left); x1 = Math.min(x1, b.right); }
        if (cy) { y0 = Math.max(y0, b.top); y1 = Math.min(y1, b.bottom); }
      }
      if (/^inset\(\s*(50%|100%)|^circle\(\s*0/.test(s.clipPath)) return null;
      if (/^rect\(0px,? 0px,? 0px,? 0px\)$/.test(s.clip) && s.position !== "static") return null;
      if (s.position === "fixed") break;
    }
    return x1 - x0 >= 2 && y1 - y0 >= 2 ? { left: x0, top: y0, right: x1, bottom: y1 } : null;
  };
  const describe = (el) => {
    const id = el.id ? `#${el.id}` : "";
    const cls = typeof el.className === "string" && el.className.trim() ? `.${el.className.trim().split(/\s+/)[0]}` : "";
    const text = (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 40);
    return `${el.tagName.toLowerCase()}${id}${cls}${text ? ` “${text}”` : ""}`;
  };

  // ---- controls ----------------------------------------------------------------------------------------
  const CONTROL =
    'a[href],button,input:not([type="hidden"]),select,textarea,summary,[role="button"],[role="tab"],[role="link"],' +
    '[role="checkbox"],[role="radio"],[role="switch"],[role="option"],[role="menuitem"],[role="slider"],' +
    '[tabindex]:not([tabindex="-1"])';
  // What can be exercised on a live site without leaving a trace: pick one of several, flip a toggle and
  // flip it back, open a disclosure and close it, choose each option of a select and restore it. Every
  // other control gets the reason it is left alone, so a clean report never claims more than was pressed.
  const PICK = '[role="tab"],[role="radio"],input[type="radio"],[role="option"],[aria-pressed]';
  const TOGGLE = 'input[type="checkbox"],[role="checkbox"],[role="switch"]';
  const DISCLOSE = "[aria-expanded],summary";
  const RISKY = /(delete|remove|buy|pay|checkout|order|subscribe|sign ?out|log ?out|удал|куп|оплат|заказ|подпис|выйти|выход)/i;
  const kindOf = (el, name, disabled) => {
    const href = el.tagName === "A" ? el.getAttribute("href") || "" : "";
    if (disabled) return [null, "disabled"];
    if (RISKY.test(name)) return [null, "its name suggests a lasting effect (buy, delete, sign out…)"];
    if (href && !href.startsWith("#")) return [null, "a link to another page"];
    const submits = el.matches('[type="submit"],[type="image"]') || (el.tagName === "BUTTON" && !el.getAttribute("type") && !!el.closest("form"));
    if (submits) return [null, "submits a form"];
    if (el.matches(PICK)) return ["pick", null];
    if (el.matches(TOGGLE)) return ["toggle", null];
    if (el.matches(DISCLOSE)) return ["disclose", null];
    if (el.tagName === "SELECT") return ["choose", null];
    if (el.matches('input[type="range"],[role="slider"]')) return [null, "a continuous value, nothing to pick"];
    if (el.matches('input,textarea,[contenteditable="true"],[role="textbox"],[role="combobox"],[role="searchbox"]')) return [null, "text entry needs data"];
    if (el.matches('[role="menuitem"]')) return [null, "a menu command"];
    if (href.startsWith("#")) return [null, "an in-page link"];
    return [null, "a plain control: no selected, pressed or expanded state to read"];
  };
  const stateOf = (el) =>
    el.getAttribute("aria-expanded") ?? el.getAttribute("aria-checked") ?? el.getAttribute("aria-pressed") ??
    (el.tagName === "INPUT" && (el.type === "checkbox" || el.type === "radio") ? String(el.checked) : el.tagName === "SELECT" ? el.value : null);
  const GROUP = '[role="tablist"],[role="radiogroup"],[role="group"],[role="toolbar"],[role="listbox"],[role="menubar"],[role="menu"]';
  const nameOf = (el) =>
    (
      el.getAttribute("aria-label") ||
      (el.getAttribute("aria-labelledby") || "").split(/\s+/).map((id) => document.getElementById(id)?.textContent || "").join(" ") ||
      el.innerText ||
      el.getAttribute("title") ||
      el.getAttribute("value") ||
      el.querySelector("img[alt]")?.getAttribute("alt") ||
      ""
    ).replace(/\s+/g, " ").trim().slice(0, 60);
  const TAG_ROLE = { A: "link", BUTTON: "button", SELECT: "select", TEXTAREA: "textbox", SUMMARY: "summary" };
  const roleOf = (el) => el.getAttribute("role") || TAG_ROLE[el.tagName] || (el.tagName === "INPUT" ? `input:${el.type}` : el.tagName.toLowerCase());
  const readControls = (tag) => {
    const groups = new Map();
    const seen = new Map();
    const out = [];
    for (const el of document.querySelectorAll(CONTROL)) {
      if (!shown(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;
      const role = roleOf(el);
      const name = nameOf(el);
      const base = `${role}|${name}`;
      const nth = (seen.get(base) || 0) + 1;
      seen.set(base, nth);
      const declared = el.closest(GROUP);
      const box = declared || el.parentElement;
      if (!groups.has(box)) groups.set(box, groups.size + 1);
      if (tag) el.setAttribute("data-vproof", String(out.length));
      const idx = el.getAttribute("data-vproof");
      const disabled = el.matches(":disabled") || el.getAttribute("aria-disabled") === "true";
      const [kind, skip] = kindOf(el, name, disabled);
      // Where the control sits in its scrollers' content: a carousel that scrolls to the picked item moves
      // the item on screen without moving anything in the layout, and that is not a jump.
      let ax = r.left, ay = r.top;
      for (let e = el.parentElement; e && e !== document.body && e !== doc; e = e.parentElement) {
        ax += e.scrollLeft;
        ay += e.scrollTop;
      }
      // Where layout put it, transforms left out (offsetLeft/Top ignore them, as layout-shift scoring does):
      // a sphere that turns its labels toward you has moved nothing in the layout either. Whole pixels only.
      let lx = null, ly = null;
      if (el instanceof HTMLElement) {
        lx = 0; ly = 0;
        for (let e = el; e; e = e.offsetParent) { lx += e.offsetLeft; ly += e.offsetTop; }
      }
      out.push({
        idx: idx === null ? null : +idx,
        key: `${base}|${nth}`,
        role,
        name,
        group: groups.get(box),
        // A declared group (tablist, radiogroup, toolbar…) is the row you pick in even when it wraps; a plain
        // parent only counts the controls on the same line as this one.
        declared: !!declared,
        kind,
        skip,
        state: stateOf(el),
        x: r1(r.left), y: r1(r.top), w: r1(r.width), h: r1(r.height),
        ax: r1(ax), ay: r1(ay), lx, ly,
      });
    }
    return out;
  };

  if (mode === "controls" || mode === "tag") {
    swatch.remove();
    return { controls: readControls(mode === "tag") };
  }

  const sx = scrollX, sy = scrollY;

  // ---- text ink ------------------------------------------------------------------------------------------
  // A run of text is read from the top of its capitals to its baseline, one box per line. Range boxes are the
  // font's whole ascent and descent, so two lines of a tight heading overlap as boxes while their letters
  // never touch; read by ink they do not.
  const pen = document.createElement("canvas").getContext("2d");
  const fonts = new Map();
  const fontOf = (s) => {
    const font = `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
    let f = fonts.get(font);
    if (!f) {
      pen.font = font;
      const m = pen.measureText("H");
      f = { asc: m.fontBoundingBoxAscent, desc: m.fontBoundingBoxDescent, cap: m.actualBoundingBoxAscent };
      fonts.set(font, f);
    }
    return f;
  };
  const inks = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let nodeNo = 0;
  for (let t = walker.nextNode(); t; t = walker.nextNode()) {
    const text = t.textContent.replace(/\s+/g, " ").trim();
    if (!text) continue;
    const el = t.parentElement;
    if (!el || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|TITLE)$/.test(el.tagName) || !shown(el)) continue;
    const s = style(el);
    const fill = srgb(s.webkitTextFillColor) || srgb(s.color);
    if (clear(fill) && s.backgroundClip !== "text" && s.webkitBackgroundClip !== "text") continue;
    const f = fontOf(s);
    const range = document.createRange();
    range.selectNodeContents(t);
    nodeNo++;
    for (const r of range.getClientRects()) {
      if (r.width < 1 || r.height < 1) continue;
      const base = r.top + r.height * (f.asc / (f.asc + f.desc || 1));
      const seen = unclipped(el, { left: r.left, right: r.right, top: base - f.cap, bottom: base });
      if (!seen) continue;
      inks.push({ node: nodeNo, el, text: text.slice(0, 48), x0: seen.left + sx, y0: seen.top + sy, x1: seen.right + sx, y1: seen.bottom + sy });
    }
  }

  // ---- text over text ----------------------------------------------------------------------------------
  // Two runs whose ink crosses are a defect when both stay visible. They do not when something positioned
  // with an opaque background lies between them (a dropdown, a sticky header, a dialog): by the CSS painting
  // order, positioned boxes paint after all in-flow text, so their background hides what is under it. An
  // in-flow block's background paints before every run of text and hides nothing.
  const pairs = [];
  inks.sort((a, b) => a.y0 - b.y0);
  for (let i = 0; i < inks.length; i++) {
    const a = inks[i];
    for (let j = i + 1; j < inks.length && inks[j].y0 < a.y1; j++) {
      const b = inks[j];
      if (a.node === b.node) continue;
      const ix = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
      const iy = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
      if (ix > 1 && iy > 1) pairs.push({ a, b, ix, iy });
      if (pairs.length >= 400) break;
    }
  }
  const hits = document.createElement("style");
  hits.textContent = "*{pointer-events:auto!important}";
  document.head.appendChild(hits);
  const overlaps = [];
  const seenPair = new Set();
  for (const { a, b, ix, iy } of pairs) {
    const k = [a.text, b.text].sort().join("\u0000");
    if (seenPair.has(k)) continue;
    seenPair.add(k);
    const cx = (Math.max(a.x0, b.x0) + Math.min(a.x1, b.x1)) / 2;
    const cy = (Math.max(a.y0, b.y0) + Math.min(a.y1, b.y1)) / 2;
    if (cx - scrollX < 0 || cx - scrollX > vw - 1 || cy - scrollY < 0 || cy - scrollY > vh - 1) {
      window.scrollTo(Math.max(0, cx - vw / 2), Math.max(0, cy - vh / 2));
    }
    const stack = document.elementsFromPoint(cx - scrollX, cy - scrollY);
    const ia = stack.indexOf(a.el), ib = stack.indexOf(b.el);
    let verdict = "unconfirmed";
    let cover = null;
    if (ia >= 0 && ib >= 0) {
      const [lower, iLower] = ia < ib ? [b, ib] : [a, ia];
      cover = stack.slice(0, iLower).find((e) => !e.contains(lower.el) && style(e).position !== "static" && solid(srgb(style(e).backgroundColor))) || null;
      verdict = cover ? "covered" : "both-visible";
    }
    overlaps.push({
      texts: [a.text, b.text],
      verdict,
      cover: cover ? describe(cover) : null,
      ix: r1(ix), iy: r1(iy),
      box: { x: r1(Math.min(a.x0, b.x0)), y: r1(Math.min(a.y0, b.y0)), w: r1(Math.max(a.x1, b.x1) - Math.min(a.x0, b.x0)), h: r1(Math.max(a.y1, b.y1) - Math.min(a.y0, b.y0)) },
    });
  }
  window.scrollTo(sx, sy);

  // ---- the browser's own bar -----------------------------------------------------------------------------
  // A phone paints its status and address bar with the active theme-color. What it sits on is the first
  // opaque background under the top edge of the screen; a picture there is a colour nobody can name, so no
  // claim is made about it.
  const metas = [...document.querySelectorAll('meta[name="theme-color"]')].map((m) => ({
    content: m.getAttribute("content") || "",
    media: m.getAttribute("media") || "",
    active: !m.getAttribute("media") || matchMedia(m.getAttribute("media")).matches,
  }));
  const active = metas.find((m) => m.active && srgb(m.content));
  let under = null;
  let picture = false;
  for (const e of document.elementsFromPoint(vw / 2, 1)) {
    const s = style(e);
    if (s.backgroundImage !== "none" || /^(IMG|VIDEO|CANVAS|PICTURE)$/.test(e.tagName)) { picture = true; break; }
    const c = srgb(s.backgroundColor);
    if (solid(c)) { under = c; break; }
  }
  if (!under && !picture) under = [doc, document.body].map((e) => srgb(style(e).backgroundColor)).find(solid) || [255, 255, 255, 1];
  hits.remove();
  const bar = active ? srgb(active.content) : null;
  const theme = {
    metas,
    bar: hex(bar),
    under: hex(under),
    picture,
    mismatch: !!bar && !!under && !picture && apart(bar, under) > 12,
    gap: bar && under ? Math.round(apart(bar, under)) : null,
    prefersDark: matchMedia("(prefers-color-scheme: dark)").matches,
  };

  // ---- wider than the screen ---------------------------------------------------------------------------
  const scrollWidth = Math.max(doc.scrollWidth, document.body.scrollWidth);
  let overflow = null;
  if (scrollWidth > vw + 1) {
    const wide = [];
    for (const el of document.body.querySelectorAll("*")) {
      const r = el.getBoundingClientRect();
      if (r.right + sx <= vw + 1 || r.width < 1 || !shown(el)) continue;
      let inner = false;
      for (let e = el.parentElement; e && e !== document.body && e !== doc; e = e.parentElement) {
        if (style(e).overflowX !== "visible") { inner = true; break; }
      }
      if (!inner) wide.push({ el, r });
    }
    const deepest = wide.filter(({ el }) => !wide.some((o) => o.el !== el && el.contains(o.el)));
    const content = deepest.filter(({ el }) => (el.innerText || "").trim() || el.matches(CONTROL) || /^(IMG|VIDEO|CANVAS|SVG|PICTURE)$/i.test(el.tagName));
    const clipped = style(doc).overflowX !== "visible" || style(document.body).overflowX !== "visible";
    overflow = {
      scrollWidth: r1(scrollWidth),
      viewport: vw,
      clipped,
      // With overflow-x hidden on the page nothing scrolls sideways; only cut-off content is a defect then,
      // not a decorative shape parked off-screen.
      culprits: (clipped ? content : deepest).slice(0, 5).map(({ el, r }) => ({ what: describe(el), right: r1(r.right + sx), width: r1(r.width), box: { x: r1(r.left + sx), y: r1(r.top + sy), w: r1(r.width), h: r1(r.height) } })),
    };
  }

  // ---- broken pictures ---------------------------------------------------------------------------------
  const broken = [...document.images]
    .filter((img) => img.complete && img.naturalWidth === 0 && img.naturalHeight === 0 && (img.currentSrc || img.src) && !/\.svg(\?|$)/i.test(img.currentSrc || img.src) && shown(img))
    .map((img) => {
      const r = img.getBoundingClientRect();
      return { src: (img.currentSrc || img.src).slice(0, 200), alt: img.getAttribute("alt") || "", box: { x: r1(r.left + sx), y: r1(r.top + sy), w: r1(r.width), h: r1(r.height) } };
    })
    .filter((b) => b.box.w >= 1 && b.box.h >= 1);

  // ---- what the interface is made of -------------------------------------------------------------------
  // Counted, not judged: whether a one-off 13.5 px should become 14 px is a design decision.
  const tallies = { font: new Map(), size: new Map(), weight: new Map(), leading: new Map(), ink: new Map(), fill: new Map(), radius: new Map(), space: new Map() };
  const add = (m, k) => { if (k) m.set(k, (m.get(k) || 0) + 1); };
  let counted = 0;
  for (const el of document.body.querySelectorAll("*")) {
    if (counted >= 8000) break;
    if (!shown(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    counted++;
    const s = style(el);
    if ([...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) {
      add(tallies.font, s.fontFamily.split(",")[0].replace(/["']/g, "").trim());
      add(tallies.size, s.fontSize);
      add(tallies.weight, s.fontWeight);
      add(tallies.leading, s.lineHeight);
      add(tallies.ink, hex(srgb(s.color)));
    }
    const bg = srgb(s.backgroundColor);
    if (!clear(bg)) add(tallies.fill, hex(bg) + (bg[3] < 0.99 ? ` ${Math.round(bg[3] * 100)}%` : ""));
    if (s.borderTopLeftRadius !== "0px") add(tallies.radius, s.borderTopLeftRadius);
    for (const v of [s.paddingTop, s.paddingRight, s.paddingBottom, s.paddingLeft, s.marginTop, s.marginBottom, s.rowGap, s.columnGap]) {
      if (v && v !== "0px" && v !== "normal" && v !== "auto") add(tallies.space, v);
    }
  }
  const ranked = (m, n = 32) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([value, count]) => ({ value, count }));
  const inventory = Object.fromEntries(Object.entries(tallies).map(([k, m]) => [k, ranked(m)]));
  inventory.elements = counted;

  const controls = readControls(true);
  swatch.remove();
  return {
    url: location.href,
    title: document.title,
    vw,
    vh,
    height: Math.max(doc.scrollHeight, document.body.scrollHeight),
    scrollWidth: r1(scrollWidth),
    runs: inks.length,
    overlaps,
    theme,
    overflow,
    broken,
    controls,
    inventory,
  };
}
