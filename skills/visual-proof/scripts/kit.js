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
    // Let what is finite finish (up to ms), then hold the frame: script-driven motion waits at the gate, CSS and
    // Web Animations pause, videos pause. What was still moving at that moment is remembered: text in it is
    // looked at as moving, not judged as if it were at rest.
    async freeze(ms = 2000) {
      const finite = (a) => {
        const end = a.effect && a.effect.getComputedTiming ? a.effect.getComputedTiming().endTime : Infinity;
        return a.playState === "running" && Number.isFinite(end);
      };
      const waiting = this.animations().filter(finite).map((a) => a.finished.catch(() => {}));
      if (waiting.length) await Promise.race([Promise.all(waiting), new Promise((done) => setTimeout(done, ms))]);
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
