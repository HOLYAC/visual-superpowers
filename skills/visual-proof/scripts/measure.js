// measure.js: evaluated inside the page by vproof.mjs as `(source)(options)`.
//
// It reads the rendered page and returns facts, in CSS pixels, never verdicts: where each run of text puts its
// ink and which runs cross, where every control sits and what it is, what the theme-color says, how wide the
// page is and what makes it so, which images failed, which text a clipping box cuts, which text sits invisible
// at rest, and what the interface is made of (fonts, sizes, colours, radii, spacing), counted. Whether a crossing
// is visible is then decided by pixels and whether anything is a defect by court.mjs, both outside the page.
//
// Open shadow roots are read like the rest of the page: controls and text inside web components count, and the
// flat tree (slots included) decides what clips what. Closed shadow roots cannot be seen from the page.
//
// It writes into the page only a data-vproof index on each control (vproof.mjs clicks by it) and the list of
// text nodes it read (window.__vproof.nodes), so ink can be hidden by index afterwards.
async (options) => {
  const mode = (options && options.mode) || "full";
  const doc = document.documentElement;
  const kit = window.__vproof || { nodes: [], inMotion: () => false, sourceOf: () => null };
  const sourceOf = (el) => (kit.sourceOf ? kit.sourceOf(el) : null);
  // The layout viewport, in the coordinates boxes and hit-testing use. innerWidth is the visual viewport: an
  // emulated phone zooms out to show a page wider than itself, and innerWidth grows with it.
  const vw = doc.clientWidth;
  const vh = doc.clientHeight;
  const sx = scrollX, sy = scrollY;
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

  // ---- the flat tree -----------------------------------------------------------------------------------
  // A slotted node is drawn inside its slot, so that is its parent for clipping, opacity and grouping; the top
  // of a shadow tree hangs from its host.
  const parentOf = (n) => n.assignedSlot || n.parentElement || (n.parentNode && n.parentNode.host) || null;
  const roots = [document];
  const findRoots = (root) => {
    for (const el of root.querySelectorAll("*")) {
      if (el.shadowRoot) {
        roots.push(el.shadowRoot);
        findRoots(el.shadowRoot);
      }
    }
  };
  findRoots(document);
  const deepAll = (selector) => roots.flatMap((r) => [...r.querySelectorAll(selector)]);
  const closestDeep = (el, selector) => {
    for (let e = el; e; e = parentOf(e)) if (e.matches && e.matches(selector)) return e;
    return null;
  };

  // ---- style, visibility, clipping -------------------------------------------------------------------
  const styles = new Map();
  const style = (el) => {
    let s = styles.get(el);
    if (!s) styles.set(el, (s = getComputedStyle(el)));
    return s;
  };
  // Opacity multiplies down the flat tree, so an ancestor at zero hides everything under it.
  const opacities = new Map();
  const opacityOf = (el) => {
    if (!el || el === doc) return 1;
    if (opacities.has(el)) return opacities.get(el);
    const out = +style(el).opacity * opacityOf(parentOf(el));
    opacities.set(el, out);
    return out;
  };
  const fadedOut = (el) => opacityOf(el) < 0.02;
  const shown = (el) => {
    const s = style(el);
    return s.display !== "none" && s.visibility === "visible" && !fadedOut(el);
  };
  // The part of a rectangle (viewport px) that survives every clipping ancestor, and the first ancestor that cut
  // something off. The usual visually-hidden patterns (a 1 px box with overflow hidden, clip: rect(0 0 0 0),
  // clip-path: inset(50%)) come out empty, which is what a visitor sees of them.
  const clipOf = (el, r) => {
    let x0 = r.left, y0 = r.top, x1 = r.right, y1 = r.bottom;
    let by = null;
    for (let e = el; e && e !== doc; e = parentOf(e)) {
      if (!(e instanceof Element)) continue;
      const s = style(e);
      const cx = s.overflowX !== "visible", cy = s.overflowY !== "visible";
      if (cx || cy) {
        const b = e.getBoundingClientRect();
        const was = x0 + y0 * 7 + x1 * 13 + y1 * 17;
        if (cx) { x0 = Math.max(x0, b.left); x1 = Math.min(x1, b.right); }
        if (cy) { y0 = Math.max(y0, b.top); y1 = Math.min(y1, b.bottom); }
        if (!by && was !== x0 + y0 * 7 + x1 * 13 + y1 * 17) by = e;
      }
      if (/^inset\(\s*(50%|100%)|^circle\(\s*0/.test(s.clipPath)) return { seen: null, by: null, hidden: true };
      if (/^rect\(0px,? 0px,? 0px,? 0px\)$/.test(s.clip) && s.position !== "static") return { seen: null, by: null, hidden: true };
      if (s.position === "fixed") break;
    }
    const seen = x1 - x0 >= 2 && y1 - y0 >= 2 ? { left: x0, top: y0, right: x1, bottom: y1 } : null;
    return { seen, by, hidden: false };
  };
  const describe = (el) => {
    if (!el || !el.tagName) return "";
    const id = el.id ? `#${el.id}` : "";
    const cls = typeof el.className === "string" && el.className.trim() ? `.${el.className.trim().split(/\s+/)[0]}` : "";
    const text = (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 40);
    return `${el.tagName.toLowerCase()}${id}${cls}${text ? ` “${text}”` : ""}`;
  };
  const pinned = (el) => {
    for (let e = el; e && e !== doc; e = parentOf(e)) {
      if (!(e instanceof Element)) continue;
      const p = style(e).position;
      if (p === "fixed" || p === "sticky") return p;
    }
    return null;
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
  const nameOf = (el) => {
    const root = el.getRootNode();
    const byId = (id) => (root.getElementById ? root.getElementById(id) : document.getElementById(id));
    return (
      el.getAttribute("aria-label") ||
      (el.getAttribute("aria-labelledby") || "").split(/\s+/).map((id) => (id && byId(id)?.textContent) || "").join(" ") ||
      el.innerText ||
      el.getAttribute("title") ||
      el.getAttribute("value") ||
      el.querySelector("img[alt]")?.getAttribute("alt") ||
      ""
    ).replace(/\s+/g, " ").trim().slice(0, 60);
  };
  const TAG_ROLE = { A: "link", BUTTON: "button", SELECT: "select", TEXTAREA: "textbox", SUMMARY: "summary" };
  const roleOf = (el) => el.getAttribute("role") || TAG_ROLE[el.tagName] || (el.tagName === "INPUT" ? `input:${el.type}` : el.tagName.toLowerCase());
  // Does a press at the middle of the control reach it? The element on top there is asked of the control's own
  // tree (a shadow root answers for what is inside it); when something else is on top, it is named.
  const reachOf = (el, r) => {
    const root = el.getRootNode();
    const at = (x, y) => (root.elementFromPoint ? root.elementFromPoint(x, y) : document.elementFromPoint(x, y));
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    if (cx < 0 || cy < 0 || cx > vw - 1 || cy > vh - 1) return { reached: null, by: null };
    const top = at(cx, cy);
    if (!top || top === el || el.contains(top)) return { reached: true, by: null };
    // A label that wraps a checkbox, or a control drawn inside its own label, passes the press on.
    if (top.tagName === "LABEL" && (top.control === el || top.contains(el))) return { reached: true, by: null };
    return { reached: false, by: describe(top) };
  };
  const readControls = (tag) => {
    const groups = new Map();
    const seen = new Map();
    const out = [];
    for (const el of deepAll(CONTROL)) {
      if (!shown(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;
      const role = roleOf(el);
      const name = nameOf(el);
      const base = `${role}|${name}`;
      const nth = (seen.get(base) || 0) + 1;
      seen.set(base, nth);
      const declared = closestDeep(el, GROUP);
      const box = declared || parentOf(el);
      if (!groups.has(box)) groups.set(box, groups.size + 1);
      if (tag) el.setAttribute("data-vproof", String(out.length));
      const idx = el.getAttribute("data-vproof");
      const disabled = el.matches(":disabled") || el.getAttribute("aria-disabled") === "true";
      const [kind, skip] = kindOf(el, name, disabled);
      // Where the control sits in its scrollers' content: a carousel that scrolls to the picked item moves
      // the item on screen without moving anything in the layout, and that is not a jump.
      let ax = r.left, ay = r.top;
      for (let e = parentOf(el); e && e !== document.body && e !== doc; e = parentOf(e)) {
        if (!(e instanceof Element)) continue;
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
      const reach = reachOf(el, r);
      out.push({
        idx: idx === null ? null : +idx,
        key: `${base}|${nth}`,
        role,
        name,
        source: sourceOf(el),
        group: groups.get(box),
        // A declared group (tablist, radiogroup, toolbar…) is the row you pick in even when it wraps; a plain
        // parent only counts the controls on the same line as this one.
        declared: !!declared,
        shadow: el.getRootNode() !== document,
        kind,
        skip,
        state: stateOf(el),
        opacity: r1(opacityOf(el) * 100) / 100,
        x: r1(r.left), y: r1(r.top), w: r1(r.width), h: r1(r.height),
        ax: r1(ax), ay: r1(ay), lx, ly,
        reached: reach.reached,
        blockedBy: reach.by,
      });
    }
    return out;
  };
  const page = () => ({
    scrollY: r1(scrollY),
    scrollHeight: Math.max(doc.scrollHeight, document.body.scrollHeight),
    vh,
    vw,
  });

  if (mode === "controls" || mode === "tag") {
    swatch.remove();
    return { controls: readControls(mode === "tag"), page: page() };
  }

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
      // Cap height for crossings (as 0.2 did); the real reach of ascenders and descenders for clipping, since a
      // box that cuts the tails of g and y has cut letters even when the capitals are whole.
      f = { asc: m.fontBoundingBoxAscent, desc: m.fontBoundingBoxDescent, cap: m.actualBoundingBoxAscent, up: pen.measureText("bdfhkl").actualBoundingBoxAscent, down: pen.measureText("gjpqy").actualBoundingBoxDescent };
      fonts.set(font, f);
    }
    return f;
  };
  const inks = [];
  const clipped = [];
  const nodes = [];
  kit.nodes = nodes;
  for (const root of roots) {
    const start = root === document ? document.body : root;
    const walker = document.createTreeWalker(start, NodeFilter.SHOW_TEXT);
    for (let t = walker.nextNode(); t; t = walker.nextNode()) {
      const text = t.textContent.replace(/\s+/g, " ").trim();
      if (!text) continue;
      const el = t.assignedSlot || t.parentElement || (t.parentNode && t.parentNode.host);
      if (!el || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|TITLE)$/.test(el.tagName) || el.closest("svg") || !shown(el)) continue;
      const s = style(el);
      const fill = srgb(s.webkitTextFillColor) || srgb(s.color);
      if (clear(fill) && s.backgroundClip !== "text" && s.webkitBackgroundClip !== "text") continue;
      const f = fontOf(s);
      const range = document.createRange();
      range.selectNodeContents(t);
      const node = nodes.length;
      nodes.push(t);
      const fixed = pinned(el);
      const moving = kit.inMotion(el);
      const source = sourceOf(el);
      let lines = 0, visible = 0, cutPx = 0, cutBy = null;
      for (const r of range.getClientRects()) {
        if (r.width < 1 || r.height < 1) continue;
        lines++;
        const base = r.top + r.height * (f.asc / (f.asc + f.desc || 1));
        const ink = { left: r.left, right: r.right, top: base - f.cap, bottom: base };
        const { seen, hidden } = clipOf(el, ink);
        if (hidden) continue;
        const glyphs = { left: r.left, right: r.right, top: base - f.up, bottom: base + f.down };
        const g = clipOf(el, glyphs);
        if (g.by && g.by !== document.body && g.by !== doc) {
          const bs = style(g.by);
          const bb = g.by.getBoundingClientRect();
          const scrolls = /auto|scroll/.test(bs.overflowX + bs.overflowY);
          const tiny = bb.width <= 2 || bb.height <= 2;
          const cut = g.seen
            ? Math.max(glyphs.right - glyphs.left - (g.seen.right - g.seen.left), glyphs.bottom - glyphs.top - (g.seen.bottom - g.seen.top))
            : Math.max(glyphs.right - glyphs.left, glyphs.bottom - glyphs.top);
          if (!scrolls && !tiny && cut >= 2 && !el.closest('[aria-hidden="true"]')) {
            cutPx = Math.max(cutPx, cut);
            cutBy = cutBy || { by: describe(g.by), ellipsis: bs.textOverflow === "ellipsis" || s.textOverflow === "ellipsis" || bs.webkitLineClamp !== "none" };
          }
        }
        if (!seen) continue;
        visible++;
        inks.push({ node, line: visible, text: text.slice(0, 48), source, fixed, moving, x0: seen.left + sx, y0: seen.top + sy, x1: seen.right + sx, y1: seen.bottom + sy });
      }
      // Text a box cuts off where the visitor can neither scroll to it nor see an ellipsis that says so. A run
      // that is cut away whole is folded away (a collapsed panel), not cut: only a partly visible one counts.
      if (cutBy && visible > 0) clipped.push({ node, text: text.slice(0, 60), source, lines, visible, cut: r1(cutPx), by: cutBy.by, ellipsis: cutBy.ellipsis, fixed, moving });
    }
  }

  // ---- text over text: candidates ------------------------------------------------------------------
  // Two runs whose ink crosses. Whether both stay visible is not decided here: stacking contexts, transforms,
  // opacity and blend modes decide it, and only the composited frame knows the answer, so vproof.mjs reads the
  // crossing's pixels with each run's ink hidden in turn.
  const pairs = [];
  const sorted = inks.map((x, i) => [x, i]).sort((p, q) => p[0].y0 - q[0].y0);
  for (let i = 0; i < sorted.length && pairs.length < 400; i++) {
    const [a, ia] = sorted[i];
    for (let j = i + 1; j < sorted.length && sorted[j][0].y0 < a.y1; j++) {
      const [b, ib] = sorted[j];
      if (a.node === b.node) continue;
      if (options && options.pinnedOnly && !a.fixed && !b.fixed) continue;
      // The same words drawn twice in the same place (a shadow layer, a gradient copy) read as one.
      if (a.text === b.text && Math.abs(a.x0 - b.x0) <= 2 && Math.abs(a.y0 - b.y0) <= 2) continue;
      const ix = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
      const iy = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
      if (ix > 1 && iy > 1) {
        const x0 = Math.max(a.x0, b.x0), y0 = Math.max(a.y0, b.y0);
        pairs.push({
          a: ia, b: ib, ix: r1(ix), iy: r1(iy),
          region: { x: r1(x0), y: r1(y0), w: r1(ix), h: r1(iy) },
          box: { x: r1(Math.min(a.x0, b.x0)), y: r1(Math.min(a.y0, b.y0)), w: r1(Math.max(a.x1, b.x1) - Math.min(a.x0, b.x0)), h: r1(Math.max(a.y1, b.y1) - Math.min(a.y0, b.y0)) },
        });
      }
      if (pairs.length >= 400) break;
    }
  }

  if (mode === "text") {
    swatch.remove();
    return { inks, pairs, clipped, page: page() };
  }

  // ---- the browser's own bar -----------------------------------------------------------------------------
  // A phone paints its status and address bar with the active theme-color. What the page shows under the top
  // edge is read from pixels by vproof.mjs; here only what the page declares.
  const metas = [...document.querySelectorAll('meta[name="theme-color"]')].map((m) => ({
    content: m.getAttribute("content") || "",
    media: m.getAttribute("media") || "",
    active: !m.getAttribute("media") || matchMedia(m.getAttribute("media")).matches,
  }));
  const active = metas.find((m) => m.active && srgb(m.content));
  const theme = { metas, bar: active ? hex(srgb(active.content)) : null, prefersDark: matchMedia("(prefers-color-scheme: dark)").matches };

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
    const cut = style(doc).overflowX !== "visible" || style(document.body).overflowX !== "visible";
    overflow = {
      scrollWidth: r1(scrollWidth),
      viewport: vw,
      clipped: cut,
      // With overflow-x hidden on the page nothing scrolls sideways; only cut-off content is a defect then,
      // not a decorative shape parked off-screen.
      culprits: (cut ? content : deepest).slice(0, 5).map(({ el, r }) => ({ what: describe(el), source: sourceOf(el), right: r1(r.right + sx), width: r1(r.width), box: { x: r1(r.left + sx), y: r1(r.top + sy), w: r1(r.width), h: r1(r.height) } })),
    };
  }
  if (mode === "overflow") {
    swatch.remove();
    return { overflow, vw, scrollWidth: r1(scrollWidth) };
  }

  // ---- broken pictures ---------------------------------------------------------------------------------
  // An SVG may have no natural size and still be fine; whether its request failed is read from the network.
  const broken = [...document.images]
    .filter((img) => img.complete && img.naturalWidth === 0 && img.naturalHeight === 0 && (img.currentSrc || img.src) && !/\.svg(\?|$)/i.test(img.currentSrc || img.src) && shown(img))
    .map((img) => {
      const r = img.getBoundingClientRect();
      return { src: (img.currentSrc || img.src).slice(0, 200), alt: img.getAttribute("alt") || "", box: { x: r1(r.left + sx), y: r1(r.top + sy), w: r1(r.width), h: r1(r.height) } };
    })
    .filter((b) => b.box.w >= 1 && b.box.h >= 1);

  // ---- text left invisible at rest ---------------------------------------------------------------------
  // After the page was scrolled through and its entrance animations had their time: a section of the normal
  // flow whose text is still at opacity zero is a reveal that never happened. Overlays (menus, dialogs, slides
  // laid over each other) are positioned out of the flow and are not looked at here.
  const hidden = [];
  for (const el of document.body.querySelectorAll("section,article,div,p,h1,h2,h3,h4,h5,h6,li,ul,ol,main,header,footer,aside,figure")) {
    if (hidden.length >= 12) break;
    const s = style(el);
    if (+s.opacity >= 0.02 || s.display === "none" || s.visibility !== "visible") continue;
    if (opacityOf(parentOf(el)) < 0.02) continue;
    if (el.closest('[aria-hidden="true"],[inert],dialog:not([open]),[popover]')) continue;
    let out = false;
    for (let e = el; e && e !== doc; e = parentOf(e)) {
      if (!(e instanceof Element)) continue;
      const p = style(e).position;
      if (p === "absolute" || p === "fixed") { out = true; break; }
    }
    if (out) continue;
    const r = el.getBoundingClientRect();
    const chars = (el.textContent || "").replace(/\s+/g, " ").trim().length;
    if (r.width < 20 || r.height < 10 || chars < 40) continue;
    hidden.push({ what: describe(el), chars, box: { x: r1(r.left + sx), y: r1(r.top + sy), w: r1(r.width), h: r1(r.height) } });
  }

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
    inks,
    pairs,
    clipped,
    theme,
    overflow,
    broken,
    hidden,
    controls,
    shadowRoots: roots.length - 1,
    inventory,
  };
}
