// kit.js: installed in every page vproof opens, before the page's own scripts run (addInitScript), as
// `(source)()`. It keeps what vproof needs between its looks at one page and changes nothing else.
//
// - A gate on requestAnimationFrame. Installed first, so a framework that keeps its own reference to the
//   function keeps this one: while vproof holds a frame, script-driven motion waits instead of moving, and
//   picks up where it was when the frame is let go. Unheld, it passes every call straight through.
// - Layout shifts and input-to-paint times as the browser reports them (layout-shift, event timing), so load
//   shifts and slow responses are read from the browser's own numbers.
// - Ink it can hide and show again: a CSS highlight painted transparent over chosen runs of text. Nothing in
//   the DOM moves; the frame with the ink hidden differs from the frame without the text by zero pixels.
() => {
  if (window.__vproof) return;
  const realRaf = window.requestAnimationFrame && window.requestAnimationFrame.bind(window);
  const realCancel = window.cancelAnimationFrame && window.cancelAnimationFrame.bind(window);
  let held = null;
  let seq = 0;
  if (realRaf) {
    window.requestAnimationFrame = function requestAnimationFrame(cb) {
      if (held) {
        const id = -++seq;
        held.push([id, cb]);
        return id;
      }
      return realRaf(cb);
    };
    window.cancelAnimationFrame = function cancelAnimationFrame(id) {
      if (held && id < 0) {
        const i = held.findIndex((x) => x[0] === id);
        if (i >= 0) held.splice(i, 1);
        return;
      }
      return realCancel(id);
    };
  }

  const kit = {
    shifts: [],
    events: [],
    nodes: [],
    paused: [],
    videos: [],
    moving: [],
    sheet: null,
    styled: [],
    // Every animation of the page, including those inside open shadow roots, which the document does not list
    // in every engine.
    animations() {
      const out = new Set(document.getAnimations ? document.getAnimations() : []);
      const walk = (root) => {
        for (const el of root.querySelectorAll("*")) {
          if (el.shadowRoot) {
            for (const a of el.shadowRoot.getAnimations ? el.shadowRoot.getAnimations() : []) out.add(a);
            walk(el.shadowRoot);
          }
        }
      };
      walk(document);
      return [...out];
    },
    // Let what is finite finish, up to ms: an entrance that is still under way is not yet what a visitor looks at.
    async settle(ms = 2000) {
      const finite = (a) => {
        const end = a.effect && a.effect.getComputedTiming ? a.effect.getComputedTiming().endTime : Infinity;
        return a.playState === "running" && Number.isFinite(end);
      };
      const waiting = this.animations().filter(finite).map((a) => a.finished.catch(() => {}));
      if (waiting.length) await Promise.race([Promise.all(waiting), new Promise((done) => setTimeout(done, ms))]);
    },
    // Let what is finite finish (up to ms), then hold the frame: script-driven motion waits at the gate, CSS and
    // Web Animations pause, videos pause. What was still moving at that moment is remembered: text in it is
    // looked at as moving, not judged as if it were at rest.
    async freeze(ms = 2000) {
      await this.settle(ms);
      held = held || [];
      await new Promise((done) => setTimeout(done, 50));
      this.moving = [];
      this.paused = [];
      for (const a of this.animations()) {
        if (a.playState !== "running") continue;
        const t = a.effect && a.effect.target;
        if (t) this.moving.push(t);
        a.pause();
        this.paused.push(a);
      }
      this.videos = [...document.querySelectorAll("video")].filter((v) => !v.paused);
      for (const v of this.videos) v.pause();
      return { moving: this.moving.length };
    },
    thaw() {
      for (const a of this.paused) {
        try { a.play(); } catch {}
      }
      for (const v of this.videos) v.play().catch(() => {});
      this.paused = [];
      this.videos = [];
      const q = held || [];
      held = null;
      for (const [, cb] of q) realRaf(cb);
    },
    // The parent a visitor's eye follows: a slotted node's slot, an element's parent, a shadow root's host.
    parentOf(n) {
      return n.assignedSlot || n.parentElement || (n.parentNode && n.parentNode.host) || null;
    },
    // The opacity an element is composited with: its own times every ancestor's, as axe-core counts it.
    opacityOf(el) {
      let out = 1;
      for (let e = el; e; e = this.parentOf(e)) if (e instanceof Element) out *= +getComputedStyle(e).opacity;
      return out;
    },
    // The part of a rectangle (viewport px) that survives every clipping ancestor and the screen: the rule
    // measure.js applies to cut-off text, here for text whose pixels are about to be read. `seen` is null when
    // nothing survives; `scrolls` says whether a box that cut it off can be scrolled by a visitor (auto, scroll),
    // unlike one that hides what overflows it for good (hidden, clip).
    seenOf(el, r) {
      let x0 = r.left, y0 = r.top, x1 = r.right, y1 = r.bottom;
      let scrolls = false;
      // The body's overflow belongs to the viewport while the root's is visible (CSS Overflow 3, propagation).
      const root = getComputedStyle(document.documentElement);
      const bodyClips = root.overflowX !== "visible" || root.overflowY !== "visible";
      for (let e = el; e && e !== document.documentElement; e = this.parentOf(e)) {
        if (!(e instanceof Element)) continue;
        if (e === document.body && !bodyClips) continue;
        const s = getComputedStyle(e);
        const cx = s.overflowX !== "visible", cy = s.overflowY !== "visible";
        if (cx || cy) {
          const b = e.getBoundingClientRect();
          const was = [x0, y0, x1, y1].join();
          if (cx) { x0 = Math.max(x0, b.left); x1 = Math.min(x1, b.right); }
          if (cy) { y0 = Math.max(y0, b.top); y1 = Math.min(y1, b.bottom); }
          if (was !== [x0, y0, x1, y1].join() && /auto|scroll/.test(`${cx ? s.overflowX : ""} ${cy ? s.overflowY : ""}`)) scrolls = true;
        }
        if (/^inset\(\s*(50%|100%)|^circle\(\s*0/.test(s.clipPath)) return { seen: null, scrolls: false };
        if (/^rect\(0px,? 0px,? 0px,? 0px\)$/.test(s.clip) && s.position !== "static") return { seen: null, scrolls: false };
        if (s.position === "fixed") break;
      }
      x0 = Math.max(0, x0);
      y0 = Math.max(0, y0);
      x1 = Math.min(document.documentElement.clientWidth, x1);
      y1 = Math.min(document.documentElement.clientHeight, y1);
      return { seen: x1 - x0 >= 1 && y1 - y0 >= 1 ? { left: x0, top: y0, right: x1, bottom: y1 } : null, scrolls };
    },
    // Is this node inside something that was moving when the frame was held?
    inMotion(node) {
      if (!this.moving.length) return false;
      for (let e = node; e; e = e.assignedSlot || e.parentElement || (e.parentNode && e.parentNode.host) || null) {
        if (this.moving.includes(e)) return true;
      }
      return false;
    },
    ensureSheet(root = document) {
      if (typeof CSSStyleSheet === "undefined") return;
      try {
        if (!this.sheet) {
          this.sheet = new CSSStyleSheet();
          this.sheet.replaceSync(
            "::highlight(vproof-hide){color:transparent;-webkit-text-fill-color:transparent;text-shadow:none;text-decoration-color:transparent}",
          );
        }
        // A shadow tree takes only its own style sheets, so the highlight's style is adopted there too.
        if (!root.adoptedStyleSheets.includes(this.sheet)) root.adoptedStyleSheets = [...root.adoptedStyleSheets, this.sheet];
      } catch {
        this.sheet = null;
      }
    },
    shadowRoots() {
      const out = [];
      const walk = (root) => {
        for (const el of root.querySelectorAll("*")) {
          if (el.shadowRoot) {
            out.push(el.shadowRoot);
            walk(el.shadowRoot);
          }
        }
      };
      walk(document);
      return out;
    },
    paint(ranges) {
      for (const r of ranges) {
        const root = r.startContainer.getRootNode();
        this.ensureSheet(root instanceof ShadowRoot ? root : document);
      }
      if (window.CSS && CSS.highlights && typeof Highlight !== "undefined" && this.sheet) {
        CSS.highlights.set("vproof-hide", new Highlight(...ranges));
        return true;
      }
      return false;
    },
    // Every letter on the page hidden: what is left is what text is drawn on.
    hideAll() {
      this.show();
      const ranges = [document.body, ...this.shadowRoots()].map((n) => {
        const r = document.createRange();
        r.selectNodeContents(n);
        return r;
      });
      return this.paint(ranges);
    },
    // Every letter hidden except those of one element.
    hideAllBut(el) {
      this.show();
      const root = el.getRootNode();
      const top = root instanceof ShadowRoot ? root : document.body;
      const before = document.createRange();
      before.setStart(top, 0);
      before.setEndBefore(el);
      const after = document.createRange();
      after.setStartAfter(el);
      after.setEnd(top, top.childNodes.length);
      // When the element lives in a shadow tree, the light document's text and every other tree are hidden whole;
      // the element's own tree is hidden around it.
      const others = [document.body, ...this.shadowRoots()]
        .filter((n) => n !== top)
        .map((n) => {
          const r = document.createRange();
          r.selectNodeContents(n);
          return r;
        });
      return this.paint([before, after, ...others]);
    },
    // Hide the ink of the given text nodes (by index into the last reading) and of the given elements.
    hide(indexes = [], elements = []) {
      this.show();
      const ranges = [];
      for (const i of indexes) {
        const n = this.nodes[i];
        if (!n || !n.isConnected) continue;
        const r = document.createRange();
        r.selectNodeContents(n);
        ranges.push(r);
      }
      for (const el of elements) {
        if (!el || !el.isConnected) continue;
        const r = document.createRange();
        r.selectNodeContents(el);
        ranges.push(r);
      }
      if (this.paint(ranges)) return "highlight";
      // No highlight API: hide the ink by style, on the elements that hold it, and put the style back after.
      const holders = new Set([...indexes.map((i) => this.nodes[i] && this.nodes[i].parentElement), ...elements].filter(Boolean));
      for (const el of holders) {
        this.styled.push([el, el.style.getPropertyValue("color"), el.style.getPropertyPriority("color"), el.style.getPropertyValue("-webkit-text-fill-color")]);
        el.style.setProperty("color", "transparent", "important");
        el.style.setProperty("-webkit-text-fill-color", "transparent", "important");
      }
      return "style";
    },
    show() {
      if (window.CSS && CSS.highlights) CSS.highlights.delete("vproof-hide");
      for (const [el, color, prio, fill] of this.styled) {
        el.style.setProperty("color", color, prio);
        el.style.setProperty("-webkit-text-fill-color", fill);
      }
      this.styled = [];
    },
    // An extra style sheet the page cannot refuse: constructed sheets are not inline <style>, so a strict
    // style-src policy leaves them alone, unlike the visitor's own page styles which it governs as written.
    adopt(css) {
      const s = new CSSStyleSheet();
      s.replaceSync(css);
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, s];
      return () => {
        document.adoptedStyleSheets = document.adoptedStyleSheets.filter((x) => x !== s);
      };
    },
    // Two real frames, past the gate even while the page is held: a screenshot taken right after a style change
    // shows the change in Chromium but not always in WebKit, which may hand back the frame before it.
    nextFrame() {
      return new Promise((done) => (realRaf ? realRaf(() => realRaf(() => done(true))) : setTimeout(() => done(true), 34)));
    },
    deepActive() {
      let a = document.activeElement;
      while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement;
      return a;
    },
    // Where in source a component wrote this element, when a development build leaves a trail: React 19's
    // _debugStack (an Error whose stack names the JSX call site), React 18's _debugSource, Vue's __file, Svelte's
    // __svelte_meta, or an explicit data-vproof-source. A production bundle leaves none, and null is returned.
    sourceOf(el) {
      const clean = (raw) =>
        String(raw || "")
          .replace(/^(?:webpack-internal:\/\/\/(?:\.\/)?|rsc:\/\/[^/]+\/|file:\/\/\/?|https?:\/\/[^/]+\/(?:_fs\/)?)/, "")
          .replace(/\?[^:]+(?=:|$)/, "");
      for (let e = el; e && e !== document.documentElement; e = this.parentOf(e)) {
        if (!(e instanceof Element)) continue;
        const attr = e.getAttribute("data-vproof-source");
        if (attr) return attr;
        if (e.__svelte_meta && e.__svelte_meta.loc) return `${clean(e.__svelte_meta.loc.file)}:${(e.__svelte_meta.loc.line || 0) + 1}`;
        const vue = e.__vueParentComponent && e.__vueParentComponent.type && e.__vueParentComponent.type.__file;
        if (vue) return clean(vue);
        const fk = Object.keys(e).find((k) => k.startsWith("__reactFiber$"));
        for (let f = fk && e[fk]; f; f = f._debugOwner || f.return) {
          if (f._debugSource && f._debugSource.fileName) return `${clean(f._debugSource.fileName)}:${f._debugSource.lineNumber || 1}`;
          const stack = f._debugStack && f._debugStack.stack;
          if (typeof stack === "string") {
            for (const line of stack.split("\n")) {
              if (/node_modules|react-dom|react-server-dom|jsx-dev-runtime|<anonymous>/.test(line)) continue;
              const m = line.match(/(?:\(|at\s+|@)([^\s()]+\.(?:[jt]sx?|vue|svelte|astro|html|mjs)):(\d+)(?::\d+)?\)?\s*$/);
              if (m) return `${clean(m[1])}:${m[2]}`;
            }
          }
        }
      }
      return null;
    },
    snapBoxes() {
      const out = [];
      for (const root of [document.body, ...this.shadowRoots()]) {
        if (!root) continue;
        for (const e of root.querySelectorAll("*")) {
          if (out.length >= 800) break;
          const s = getComputedStyle(e);
          const shown = s.display !== "none" && s.visibility === "visible";
          const r = shown ? e.getBoundingClientRect() : { width: 0, height: 0 };
          out.push([e, shown, Math.round(r.width * 10) / 10, Math.round(r.height * 10) / 10]);
        }
      }
      this.boxSnap = out;
    },
    jumpCause() {
      const snap = this.boxSnap || [];
      this.boxSnap = null;
      const changes = [];
      for (const [e, wasShown, w0, h0] of snap) {
        if (!e.isConnected || e === document.body || e === document.documentElement) continue;
        const s = getComputedStyle(e);
        const shown = s.display !== "none" && s.visibility === "visible";
        const r = shown ? e.getBoundingClientRect() : { width: 0, height: 0 };
        const w1 = Math.round(r.width * 10) / 10;
        const h1 = Math.round(r.height * 10) / 10;
        const dw = Math.round((w1 - w0) * 10) / 10;
        const dh = Math.round((h1 - h0) * 10) / 10;
        if (Math.abs(dw) >= 1 || Math.abs(dh) >= 1) changes.push({ e, wasShown, shown, w0, h0, w1, h1, dw, dh, mag: Math.abs(dh) + Math.abs(dw) });
      }
      if (!changes.length) return null;
      const leaf = changes.filter((c) => !changes.some((o) => o.e !== c.e && c.e.contains(o.e) && o.mag >= c.mag * 0.7));
      const best = (leaf.length ? leaf : changes).reduce((a, b) => (b.mag > a.mag ? b : a));
      const label = (el) => {
        const id = el.id ? `#${el.id}` : "";
        const cls = typeof el.className === "string" && el.className.trim() ? `.${el.className.trim().split(/\s+/)[0]}` : "";
        const txt = el.matches && el.matches("button,[role='tab'],[role='button'],summary") ? (el.innerText || "").replace(/\s+/g, " ").trim().slice(0, 28) : "";
        return `${el.tagName.toLowerCase()}${id}${cls}${txt ? ` “${txt}”` : ""}`;
      };
      const axis = Math.abs(best.dh) >= Math.abs(best.dw)
        ? (!best.wasShown && best.shown ? `opened to ${best.h1} px tall` : best.wasShown && !best.shown ? `collapsed from ${best.h0} px tall` : `height ${best.h0} → ${best.h1} px (${best.dh > 0 ? "+" : ""}${best.dh} px)`)
        : `width ${best.w0} → ${best.w1} px (${best.dw > 0 ? "+" : ""}${best.dw} px)`;
      let align = null;
      for (let a = this.parentOf(best.e); a && a !== document.documentElement; a = this.parentOf(a)) {
        if (!(a instanceof Element)) continue;
        const cs = getComputedStyle(a);
        if (/flex|grid/.test(cs.display)) {
          const jc = cs.justifyContent;
          if (jc && !/^(normal|flex-start|start|left)$/.test(jc)) {
            align = `${label(a)} (justify-content: ${jc})`;
            break;
          }
        }
      }
      return { what: `${label(best.e)} ${axis}${align ? ` in ${align}` : ""}`, source: this.sourceOf(best.e) };
    },
  };
  Object.defineProperty(window, "__vproof", { value: kit, configurable: true });

  try {
    const types = (window.PerformanceObserver && PerformanceObserver.supportedEntryTypes) || [];
    if (types.includes("layout-shift")) {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) kit.shifts.push({ value: e.value, input: e.hadRecentInput, t: Math.round(e.startTime) });
      }).observe({ type: "layout-shift", buffered: true });
    }
    if (types.includes("event")) {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          if (e.interactionId) kit.events.push({ name: e.name, id: e.interactionId, t: Math.round(e.startTime), duration: Math.round(e.duration) });
        }
      }).observe({ type: "event", durationThreshold: 16, buffered: true });
    }
  } catch {}
}
