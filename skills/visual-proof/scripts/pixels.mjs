// pixels.mjs: what the screen actually shows, read from the PNG the browser returned, with nothing but zlib.
//
// Three questions in vproof are answered by pixels rather than by styles, because styles cannot answer them:
// whether a run of text is visible where it crosses another (stacking contexts, transforms, opacity and blend
// modes all decide that, and only the composited frame knows the result), what colour the top edge of the page
// really is under a translucent header, and how much contrast text has over a gradient or a picture, which
// axe-core leaves as "needs review". Every reading is taken on a frozen frame, so two looks agree.

import { inflateSync } from "node:zlib";

// Chromium and WebKit screenshots are 8-bit RGB or RGBA, not interlaced; anything else is refused by name.
export function decodePng(buf) {
  let p = 8;
  let w = 0, h = 0, depth = 0, type = 0, interlace = 0;
  const idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p);
    const kind = buf.toString("latin1", p + 4, p + 8);
    const data = buf.subarray(p + 8, p + 8 + len);
    if (kind === "IHDR") {
      w = data.readUInt32BE(0);
      h = data.readUInt32BE(4);
      depth = data[8];
      type = data[9];
      interlace = data[12];
    } else if (kind === "IDAT") idat.push(data);
    else if (kind === "IEND") break;
    p += 12 + len;
  }
  if (depth !== 8 || (type !== 2 && type !== 6) || interlace) throw new Error(`png: depth ${depth}, colour type ${type}, interlace ${interlace} is not a screenshot format`);
  const bpp = type === 6 ? 4 : 3;
  const stride = w * bpp;
  const raw = inflateSync(Buffer.concat(idat));
  const out = Buffer.alloc(w * h * 4);
  let prev = Buffer.alloc(stride);
  let q = 0;
  for (let y = 0; y < h; y++) {
    const filter = raw[q++];
    const line = Buffer.from(raw.subarray(q, q + stride));
    q += stride;
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? line[i - bpp] : 0;
      const b = prev[i];
      const c = i >= bpp ? prev[i - bpp] : 0;
      let v = line[i];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      line[i] = v & 255;
    }
    for (let x = 0; x < w; x++) {
      const s = x * bpp, d = (y * w + x) * 4;
      out[d] = line[s];
      out[d + 1] = line[s + 1];
      out[d + 2] = line[s + 2];
      out[d + 3] = bpp === 4 ? line[s + 3] : 255;
    }
    prev = line;
  }
  return { w, h, data: out };
}

// How many pixels of two equal-sized images differ by more than antialiasing noise. The same frozen frame
// rendered twice differs by 0; a different size is a different picture altogether.
export function differing(a, b, tolerance = 24) {
  if (a.w !== b.w || a.h !== b.h) return a.w * a.h;
  let n = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    if (Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]) > tolerance) n++;
  }
  return n;
}

// A rectangle of a decoded image (image pixels), cut to the image.
export function crop(img, x, y, w, h) {
  const x0 = Math.max(0, Math.floor(x)), y0 = Math.max(0, Math.floor(y));
  const x1 = Math.min(img.w, Math.ceil(x + w)), y1 = Math.min(img.h, Math.ceil(y + h));
  const cw = Math.max(0, x1 - x0), ch = Math.max(0, y1 - y0);
  const data = Buffer.alloc(cw * ch * 4);
  for (let row = 0; row < ch; row++) img.data.copy(data, row * cw * 4, ((y0 + row) * img.w + x0) * 4, ((y0 + row) * img.w + x1) * 4);
  return { w: cw, h: ch, data };
}

const hex = (c) => "#" + c.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");

// The colour most of a strip is painted with, and what share of it: one colour for a plain header, no single
// colour for a photograph or a gradient. Columns at the very edges are left out (a scrollbar, a rounded corner).
export function dominant(img, from = 0.1, to = 0.9) {
  const counts = new Map();
  let total = 0;
  const x0 = Math.floor(img.w * from), x1 = Math.max(x0 + 1, Math.ceil(img.w * to));
  for (let y = 0; y < img.h; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * img.w + x) * 4;
      const k = (img.data[i] << 16) | (img.data[i + 1] << 8) | img.data[i + 2];
      counts.set(k, (counts.get(k) || 0) + 1);
      total++;
    }
  }
  let best = 0, bestN = 0;
  for (const [k, n] of counts) if (n > bestN) [best, bestN] = [k, n];
  const rgb = [(best >> 16) & 255, (best >> 8) & 255, best & 255];
  return { colour: hex(rgb), rgb, share: total ? Math.round((bestN / total) * 1000) / 1000 : 0 };
}

// WCAG 2.x relative luminance and contrast ratio, on 0..255 channels.
const channel = (v) => {
  v /= 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
export const luminance = (c) => 0.2126 * channel(c[0]) + 0.7152 * channel(c[1]) + 0.0722 * channel(c[2]);
export const contrastRatio = (a, b) => {
  const la = luminance(a), lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
};

// How strongly a run of text shows in a region: of the pixels its ink changes, the 90th percentile contrast between
// the pixel with the ink and without it. Letters as drawn reach their full contrast; a ghost of them behind
// frosted or translucent glass changes pixels too, but faintly, and nobody reads it there.
export function strokeContrast(withInk, without, tolerance = 24) {
  if (withInk.w !== without.w || withInk.h !== without.h) return { changed: 0, contrast: 1 };
  const ratios = [];
  for (let i = 0; i < withInk.data.length; i += 4) {
    const a = [withInk.data[i], withInk.data[i + 1], withInk.data[i + 2]];
    const b = [without.data[i], without.data[i + 1], without.data[i + 2]];
    if (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) > tolerance) ratios.push(contrastRatio(a, b));
  }
  if (!ratios.length) return { changed: 0, contrast: 1 };
  ratios.sort((x, y) => x - y);
  return { changed: ratios.length, contrast: Math.round(ratios[Math.min(ratios.length - 1, Math.floor(ratios.length * 0.9))] * 100) / 100 };
}

// Contrast where the letters actually show: the pixels that change when the ink is hidden are the visible glyphs;
// the hidden frame gives what lies behind exactly those pixels. Letters under something opaque change nothing and
// are not judged; anti-aliased edges are read from the background they sit on, never from the glyph itself.
export function maskedContrast(text, shown, hidden, tolerance = 24) {
  if (shown.w !== hidden.w || shown.h !== hidden.h) return null;
  const bg = { w: 0, h: 1, data: [] };
  const picked = [];
  for (let i = 0; i < shown.data.length; i += 4) {
    const d = Math.abs(shown.data[i] - hidden.data[i]) + Math.abs(shown.data[i + 1] - hidden.data[i + 1]) + Math.abs(shown.data[i + 2] - hidden.data[i + 2]);
    if (d > tolerance) picked.push(hidden.data[i], hidden.data[i + 1], hidden.data[i + 2], 255);
  }
  if (picked.length < 12) return null;
  bg.w = picked.length / 4;
  bg.data = picked;
  const out = textContrast(text, bg);
  const mid = Math.floor(bg.w / 2) * 4;
  return out && { ...out, under: hex([picked[mid], picked[mid + 1], picked[mid + 2]]) };
}

// The contrast a text colour gets over the background pixels behind its letters (read with the letters hidden).
// A translucent text colour is composited over each pixel first, as the browser does. The low percentile, not
// the minimum, so one stray pixel of a border does not decide a gradient's verdict.
export function textContrast(text, img, percentile = 0.02) {
  const alpha = text[3] === undefined ? 1 : text[3];
  const ratios = [];
  for (let i = 0; i < img.data.length; i += 4) {
    const bg = [img.data[i], img.data[i + 1], img.data[i + 2]];
    const fg = [0, 1, 2].map((k) => text[k] * alpha + bg[k] * (1 - alpha));
    ratios.push(contrastRatio(fg, bg));
  }
  if (!ratios.length) return null;
  ratios.sort((a, b) => a - b);
  const low = ratios[Math.min(ratios.length - 1, Math.floor(ratios.length * percentile))];
  return { ratio: Math.round(low * 100) / 100, worst: Math.round(ratios[0] * 100) / 100, pixels: ratios.length };
}
