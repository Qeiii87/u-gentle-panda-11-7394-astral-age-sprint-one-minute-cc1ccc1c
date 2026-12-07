// Astral Age Sprint — video generator (build-time program, runs on my machine).
// Renders a 45 s vertical video (720x1280 after upscale) frame by frame in pure
// Node, synthesises a dreamy pad soundtrack, and muxes both with ffmpeg.
// Every pixel and every sample is generated here from a fixed seed: no borrowed
// footage, art, music, logos, or real people. Fully deterministic.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const W = 360;
export const H = 640;
export const FPS = 15;
export const DUR = 45;
export const FRAMES = FPS * DUR; // 675 frames, 8 scenes of 5.625 s
export const SCENES = 8;
export const SCENE_LEN = DUR / SCENES;
const REPO = path.dirname(fileURLToPath(import.meta.url));

// ---- deterministic random -----------------------------------------------
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const clamp255 = (v) => (v < 0 ? 0 : v > 255 ? 255 : v | 0);
const lerp = (a, b, t) => a + (b - a) * t;

// ---- frame buffer helpers (RGB24, additive light) ------------------------
function newFrame() {
  return new Uint8Array(W * H * 3);
}
function addPx(buf, x, y, r, g, b, k = 1) {
  if (x < 0 || x >= W || y < 0 || y >= H) return;
  const i = (y * W + x) * 3;
  buf[i] = clamp255(buf[i] + r * k);
  buf[i + 1] = clamp255(buf[i + 1] + g * k);
  buf[i + 2] = clamp255(buf[i + 2] + b * k);
}
function setPx(buf, x, y, r, g, b) {
  if (x < 0 || x >= W || y < 0 || y >= H) return;
  const i = (y * W + x) * 3;
  buf[i] = r;
  buf[i + 1] = g;
  buf[i + 2] = b;
}
// Vertical gradient: stops = [[yFraction, [r,g,b]], ...] sorted by y.
function vgrad(buf, stops) {
  for (let y = 0; y < H; y++) {
    const f = y / (H - 1);
    let a = stops[0];
    let b = stops[stops.length - 1];
    for (let s = 0; s < stops.length - 1; s++) {
      if (f >= stops[s][0] && f <= stops[s + 1][0]) {
        a = stops[s];
        b = stops[s + 1];
        break;
      }
    }
    const span = b[0] - a[0] || 1;
    const t = Math.min(1, Math.max(0, (f - a[0]) / span));
    const r = lerp(a[1][0], b[1][0], t);
    const g = lerp(a[1][1], b[1][1], t);
    const bl = lerp(a[1][2], b[1][2], t);
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 3;
      buf[i] = r;
      buf[i + 1] = g;
      buf[i + 2] = bl;
    }
  }
}
// Soft radial nebula blob, added additively.
function blob(buf, cx, cy, rad, rgb, peak) {
  const sig = rad / 2.2;
  const x0 = Math.max(0, Math.floor(cx - rad * 2));
  const x1 = Math.min(W - 1, Math.ceil(cx + rad * 2));
  const y0 = Math.max(0, Math.floor(cy - rad * 2));
  const y1 = Math.min(H - 1, Math.ceil(cy + rad * 2));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const v = peak * Math.exp(-(dx * dx + dy * dy) / (2 * sig * sig));
      if (v < 0.004) continue;
      addPx(buf, x, y, rgb[0], rgb[1], rgb[2], v);
    }
  }
}
// Glowing disc: bright core fading out, plus a wide faint halo.
function disc(buf, cx, cy, rad, rgb, core = 1) {
  const ext = Math.ceil(rad * 2.2);
  const x0 = Math.max(0, Math.floor(cx - ext));
  const x1 = Math.min(W - 1, Math.ceil(cx + ext));
  const y0 = Math.max(0, Math.floor(cy - ext));
  const y1 = Math.min(H - 1, Math.ceil(cy + ext));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const d = Math.hypot(x - cx, y - cy);
      const inside = Math.max(0, 1 - d / rad);
      const halo = 0.4 * Math.exp(-(d * d) / (2 * rad * rad * 1.7));
      const v = core * inside * inside + halo;
      if (v < 0.004) continue;
      addPx(buf, x, y, rgb[0], rgb[1], rgb[2], v);
    }
  }
}
// Twinkling star: bright centre with a short cross sparkle.
function drawStar(buf, x, y, s, rgb, tw) {
  const xi = Math.round(x);
  const yi = Math.round(y);
  const k = 0.35 + 0.65 * tw;
  addPx(buf, xi, yi, rgb[0], rgb[1], rgb[2], k);
  if (s >= 1) {
    addPx(buf, xi - 1, yi, rgb[0], rgb[1], rgb[2], 0.55 * k);
    addPx(buf, xi + 1, yi, rgb[0], rgb[1], rgb[2], 0.55 * k);
    addPx(buf, xi, yi - 1, rgb[0], rgb[1], rgb[2], 0.55 * k);
    addPx(buf, xi, yi + 1, rgb[0], rgb[1], rgb[2], 0.55 * k);
  }
  if (s >= 2) {
    addPx(buf, xi - 2, yi, rgb[0], rgb[1], rgb[2], 0.3 * k);
    addPx(buf, xi + 2, yi, rgb[0], rgb[1], rgb[2], 0.3 * k);
    addPx(buf, xi, yi - 2, rgb[0], rgb[1], rgb[2], 0.3 * k);
    addPx(buf, xi, yi + 2, rgb[0], rgb[1], rgb[2], 0.3 * k);
  }
}
// Thick line drawn as a chain of small discs.
function thickLine(buf, x0, y0, x1, y1, rgb, w, k = 1) {
  const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0)));
  const r = Math.max(0.6, w / 2);
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const cx = lerp(x0, x1, t);
    const cy = lerp(y0, y1, t);
    const rr = Math.ceil(r);
    for (let dy = -rr; dy <= rr; dy++) {
      for (let dx = -rr; dx <= rr; dx++) {
        if (dx * dx + dy * dy <= r * r + 0.5) {
          addPx(buf, Math.round(cx + dx), Math.round(cy + dy), rgb[0], rgb[1], rgb[2], k);
        }
      }
    }
  }
}
// Ellipse outline, sampled densely, with a soft glow pass.
function ring(buf, cx, cy, rx, ry, rgb, w = 2, glowK = 0.25) {
  const n = 260;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const x = cx + Math.cos(a) * rx;
    const y = cy + Math.sin(a) * ry;
    thickLine(buf, x, y, x + 0.4, y + 0.4, rgb, w, 1);
    addPx(buf, Math.round(x), Math.round(y), rgb[0], rgb[1], rgb[2], glowK);
  }
}
// Scanline-filled polygon, solid colour (set, not additive).
function poly(buf, pts, rgb) {
  let minY = H - 1;
  let maxY = 0;
  for (const [, y] of pts) {
    minY = Math.min(minY, Math.floor(y));
    maxY = Math.max(maxY, Math.ceil(y));
  }
  minY = Math.max(0, minY);
  maxY = Math.min(H - 1, maxY);
  for (let y = minY; y <= maxY; y++) {
    const xs = [];
    for (let i = 0; i < pts.length; i++) {
      const [x1, y1] = pts[i];
      const [x2, y2] = pts[(i + 1) % pts.length];
      if ((y1 <= y && y2 > y) || (y2 <= y && y1 > y)) {
        xs.push(x1 + ((y - y1) * (x2 - x1)) / (y2 - y1));
      }
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const xa = Math.max(0, Math.ceil(xs[k]));
      const xb = Math.min(W - 1, Math.floor(xs[k + 1]));
      for (let x = xa; x <= xb; x++) setPx(buf, x, y, rgb[0], rgb[1], rgb[2]);
    }
  }
}

// ---- 5x7 bitmap font (original glyphs, only the letters the titles need) ----
const FONT = {
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  C: ["01110", "10001", "10000", "10000", "10000", "10001", "01110"],
  D: ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  F: ["11111", "10000", "10000", "11110", "10000", "10000", "10000"],
  G: ["01110", "10001", "10000", "10111", "10001", "10001", "01111"],
  H: ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
  I: ["01110", "00100", "00100", "00100", "00100", "00100", "01110"],
  L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  M: ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
  N: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
  O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
  P: ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
  R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
  T: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
  U: ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
  W: ["10001", "10001", "10001", "10101", "10101", "11011", "10001"],
};
const WHITE = [255, 255, 255];
const CYAN = [120, 230, 255];
const MAGENTA = [255, 90, 200];
const VIOLET = [150, 90, 255];
const GOLD = [255, 210, 130];

// Chrome title text: dark drop shadow, then a vertical chrome gradient
// (white top -> cyan middle -> magenta bottom) across the glyph rows.
function drawText(buf, str, cx, y, scale, accent) {
  const glyphW = 5 * scale;
  const step = 6 * scale;
  const totalW = str.length * step - scale;
  let x = Math.round(cx - totalW / 2);
  const rows = 7 * scale;
  // soft glow behind the whole line
  blob(buf, cx, y + rows / 2, totalW * 0.55, accent, 0.16);
  for (const ch of str) {
    const glyph = FONT[ch];
    if (!glyph) {
      x += step;
      continue;
    }
    for (let r = 0; r < 7; r++) {
      // chrome gradient by row: white -> cyan -> magenta
      const col =
        r < 2 ? WHITE : r < 4 ? CYAN : r < 6 ? [200, 160, 255] : MAGENTA;
      for (let c = 0; c < 5; c++) {
        if (glyph[r][c] !== "1") continue;
        for (let dy = 0; dy < scale; dy++) {
          for (let dx = 0; dx < scale; dx++) {
            // drop shadow, drawn first so the bright pixel lands on top
            setPx(buf, x + c * scale + dx + 2, y + r * scale + dy + 2, 26, 5, 48);
            setPx(buf, x + c * scale + dx, y + r * scale + dy, col[0], col[1], col[2]);
          }
        }
      }
    }
    x += step;
  }
}

// ---- the hooded traveller -------------------------------------------------
// A near-black violet silhouette with a glowing rim on one side, glowing
// eyes under the hood, and a staff topped by a light orb. The same figure
// opens the video (scene 0) and returns for the last shot (scene 7).
function drawTraveller(buf, cx, baseY, s, accent, opts = {}) {
  const staff = opts.staff !== false;
  const eyes = opts.eyes !== false;
  const rim = opts.rim !== false;
  const cloak = [13, 7, 22];
  // cloak: shoulders -> waist -> flared hem
  poly(buf, [
    [cx - 13 * s, baseY - 148 * s],
    [cx + 13 * s, baseY - 148 * s],
    [cx + 17 * s, baseY - 80 * s],
    [cx + 30 * s, baseY],
    [cx - 30 * s, baseY],
    [cx - 17 * s, baseY - 80 * s],
  ], cloak);
  // hood: round crown plus a pointed tip
  disc(buf, cx, baseY - 156 * s, 12.5 * s, cloak, 1);
  poly(buf, [
    [cx - 11 * s, baseY - 158 * s],
    [cx, baseY - 176 * s],
    [cx + 11 * s, baseY - 158 * s],
  ], cloak);
  // face shadow, darker than the cloak
  disc(buf, cx, baseY - 154 * s, 7.5 * s, [4, 2, 10], 1);
  if (eyes) {
    disc(buf, cx - 3.5 * s, baseY - 155 * s, 1.6 * s, CYAN, 1);
    disc(buf, cx + 3.5 * s, baseY - 155 * s, 1.6 * s, CYAN, 1);
    blob(buf, cx, baseY - 155 * s, 9 * s, CYAN, 0.35);
  }
  if (staff) {
    thickLine(buf, cx + 20 * s, baseY - 100 * s, cx + 27 * s, baseY - 188 * s, [90, 70, 110], 2.5 * s);
    disc(buf, cx + 27 * s, baseY - 192 * s, 6 * s, accent, 1);
    blob(buf, cx + 27 * s, baseY - 192 * s, 22 * s, accent, 0.6);
  }
  if (rim) {
    // light catching the cloak's left edge and the hood
    thickLine(buf, cx - 13 * s, baseY - 146 * s, cx - 29 * s, baseY - 2 * s, accent, 1.6 * s, 0.8);
    thickLine(buf, cx - 11 * s, baseY - 166 * s, cx - 2 * s, baseY - 176 * s, accent, 1.4 * s, 0.8);
  }
  // faint violet light pooling at the traveller's feet
  blob(buf, cx, baseY - 4 * s, 34 * s, accent, 0.18);
}

// ---- chrome geometry ------------------------------------------------------
// A faceted pyramid: pale left face, deep violet right face, bright edges.
function pyramid(buf, cx, baseY, w, h) {
  const apex = [cx, baseY - h];
  poly(buf, [apex, [cx - w / 2, baseY], [cx, baseY]], [176, 214, 235]);
  poly(buf, [apex, [cx, baseY], [cx + w / 2, baseY]], [88, 44, 138]);
  thickLine(buf, apex[0], apex[1], cx - w / 2, baseY, WHITE, 1.5, 0.9);
  thickLine(buf, apex[0], apex[1], cx + w / 2, baseY, [255, 150, 220], 1.5, 0.9);
  thickLine(buf, apex[0], apex[1], cx, baseY, [255, 255, 255], 1, 0.7);
  // sheen down the pale face
  thickLine(buf, apex[0] - w * 0.12, apex[1] + h * 0.25, cx - w * 0.28, baseY - 4, WHITE, 1, 0.35);
}
// A floating faceted crystal, two tones split down the middle.
function crystal(buf, cx, cy, w, h, c1, c2) {
  poly(buf, [[cx, cy - h / 2], [cx + w / 2, cy], [cx, cy + h / 2], [cx, cy]], c1);
  poly(buf, [[cx, cy - h / 2], [cx, cy], [cx, cy + h / 2], [cx - w / 2, cy]], c2);
  thickLine(buf, cx, cy - h / 2, cx, cy + h / 2, WHITE, 1, 0.8);
  thickLine(buf, cx - w / 2, cy, cx + w / 2, cy, [255, 255, 255], 1, 0.5);
  blob(buf, cx, cy - h * 0.28, w * 0.5, c1, 0.25);
}
// A glowing sigil: twin rings, radial ticks, a five-point star, a bright core.
function sigil(buf, cx, cy, R, rot, colA, colB, pulse) {
  ring(buf, cx, cy, R, R, colA, 2.5, 0.3);
  ring(buf, cx, cy, R * 0.68, R * 0.68, colB, 2, 0.3);
  const ticks = 12;
  for (let i = 0; i < ticks; i++) {
    const a = rot + (i / ticks) * Math.PI * 2;
    const x1 = cx + Math.cos(a) * R * 0.78;
    const y1 = cy + Math.sin(a) * R * 0.78;
    const x2 = cx + Math.cos(a) * R * 0.92;
    const y2 = cy + Math.sin(a) * R * 0.92;
    thickLine(buf, x1, y1, x2, y2, colA, 2, 0.9);
  }
  // five-point star outline
  const starPts = [];
  for (let i = 0; i < 10; i++) {
    const a = rot * 0.5 - Math.PI / 2 + (i / 10) * Math.PI * 2;
    const rr = i % 2 === 0 ? R * 0.62 : R * 0.26;
    starPts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
  }
  for (let i = 0; i < 10; i++) {
    const [x1, y1] = starPts[i];
    const [x2, y2] = starPts[(i + 1) % 10];
    thickLine(buf, x1, y1, x2, y2, colB, 1.8, 0.9);
  }
  disc(buf, cx, cy, R * 0.1 + 4 * pulse, colA, 0.9);
  blob(buf, cx, cy, R * 0.55, colA, 0.22 + 0.18 * pulse);
}
// A chrome ring (torus seen at an angle) with a bright leading edge.
function chromeRing(buf, cx, cy, rx, ry, rgb) {
  ring(buf, cx, cy, rx, ry, [40, 30, 70], 7, 0.2);
  ring(buf, cx, cy, rx, ry, rgb, 2.5, 0.35);
  const a = -0.6;
  addPx(buf, Math.round(cx + Math.cos(a) * rx), Math.round(cy + Math.sin(a) * ry), 255, 255, 255, 1);
}

// ---- scene backgrounds (precomputed once per scene) -----------------------
// Each background: a vertical sky gradient, soft nebula blobs, a dark
// reflective floor below the horizon, and a vignette darkening the corners.
const GROUND_Y = 520;
function makeBg(stops, blobs, floorTop, floorBot) {
  const bg = newFrame();
  vgrad(bg, stops);
  for (const [cx, cy, rad, rgb, peak] of blobs) blob(bg, cx, cy, rad, rgb, peak);
  // reflective floor
  for (let y = GROUND_Y; y < H; y++) {
    const t = (y - GROUND_Y) / (H - GROUND_Y);
    const r = lerp(floorTop[0], floorBot[0], t);
    const g = lerp(floorTop[1], floorBot[1], t);
    const b = lerp(floorTop[2], floorBot[2], t);
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 3;
      bg[i] = r;
      bg[i + 1] = g;
      bg[i + 2] = b;
    }
  }
  // horizon sheen
  for (let x = 0; x < W; x++) {
    addPx(bg, x, GROUND_Y, 255, 200, 230, 0.5);
    addPx(bg, x, GROUND_Y + 1, 200, 120, 200, 0.3);
  }
  // vignette
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const dx = (x - W / 2) / (W / 2);
      const dy = (y - H / 2) / (H / 2);
      const d2 = dx * dx + dy * dy;
      if (d2 > 0.9) {
        const k = Math.max(0.72, 1 - (d2 - 0.9) * 0.35);
        const i = (y * W + x) * 3;
        bg[i] *= k;
        bg[i + 1] *= k;
        bg[i + 2] *= k;
      }
    }
  }
  return bg;
}
const BACKGROUNDS = [
  // 0 opening sunset: deep purple -> magenta -> ember horizon
  makeBg(
    [[0, [24, 8, 46]], [0.45, [96, 32, 110]], [0.8, [214, 84, 110]], [1, [255, 140, 90]]],
    [[70, 130, 120, [150, 60, 200], 0.5], [300, 90, 110, [60, 140, 220], 0.4], [180, 300, 150, [255, 90, 140], 0.35]],
    [58, 20, 66], [10, 4, 20]
  ),
  // 1 pyramid plain: teal night -> violet horizon
  makeBg(
    [[0, [6, 20, 44]], [0.5, [30, 50, 110]], [0.82, [120, 60, 140]], [1, [200, 110, 150]]],
    [[90, 100, 130, [40, 120, 200], 0.45], [290, 180, 120, [170, 60, 180], 0.4]],
    [40, 30, 80], [8, 6, 22]
  ),
  // 2 sigil night: dark indigo
  makeBg(
    [[0, [10, 8, 40]], [0.55, [40, 24, 96]], [0.82, [110, 50, 140]], [1, [180, 90, 160]]],
    [[60, 110, 110, [80, 200, 230], 0.4], [310, 90, 100, [220, 70, 190], 0.4], [180, 260, 130, [120, 80, 220], 0.3]],
    [30, 18, 64], [8, 4, 18]
  ),
  // 3 crystal field: deep teal -> blue
  makeBg(
    [[0, [4, 26, 44]], [0.5, [16, 70, 110]], [0.82, [80, 110, 170]], [1, [170, 120, 180]]],
    [[280, 100, 130, [230, 60, 160], 0.45], [60, 220, 110, [50, 180, 200], 0.4]],
    [26, 40, 76], [6, 10, 26]
  ),
  // 4 portal: dark violet, bright centre
  makeBg(
    [[0, [14, 6, 40]], [0.5, [52, 22, 100]], [0.82, [130, 60, 140]], [1, [200, 110, 150]]],
    [[180, 330, 150, [140, 220, 255], 0.5], [50, 120, 110, [200, 70, 180], 0.35]],
    [34, 18, 66], [8, 4, 18]
  ),
  // 5 nebula sea: rose and magenta
  makeBg(
    [[0, [40, 10, 60]], [0.45, [120, 40, 110]], [0.8, [220, 90, 120]], [1, [255, 160, 120]]],
    [[90, 140, 140, [255, 80, 160], 0.5], [300, 260, 130, [120, 80, 255], 0.4], [180, 60, 100, [80, 200, 240], 0.35]],
    [64, 22, 70], [12, 4, 22]
  ),
  // 6 climax: near-black sky, bright core
  makeBg(
    [[0, [8, 6, 30]], [0.5, [36, 18, 84]], [0.82, [120, 50, 130]], [1, [190, 100, 150]]],
    [[180, 300, 160, [160, 200, 255], 0.5], [60, 120, 100, [220, 70, 180], 0.35], [310, 140, 100, [70, 200, 220], 0.3]],
    [30, 16, 60], [8, 4, 16]
  ),
  // 7 return: same sunset as the opening, now with a sigil behind the hero
  makeBg(
    [[0, [24, 8, 46]], [0.45, [96, 32, 110]], [0.8, [214, 84, 110]], [1, [255, 140, 90]]],
    [[70, 130, 120, [150, 60, 200], 0.5], [300, 90, 110, [60, 140, 220], 0.4], [180, 300, 150, [255, 90, 140], 0.35]],
    [58, 20, 66], [10, 4, 20]
  ),
];
// One starfield per scene, fixed by seed so every run matches.
function makeStars(sceneIdx, count, yMax) {
  const rnd = mulberry32(20261207 + sceneIdx * 7919);
  const stars = [];
  for (let i = 0; i < count; i++) {
    stars.push({
      x: rnd() * W,
      y: rnd() * yMax,
      s: rnd() < 0.12 ? 2 : rnd() < 0.45 ? 1 : 0,
      ph: rnd() * Math.PI * 2,
      sp: 0.6 + rnd() * 2.2,
      rgb: rnd() < 0.7 ? WHITE : rnd() < 0.5 ? CYAN : [255, 200, 220],
    });
  }
  return stars;
}
const STARFIELDS = BACKGROUNDS.map((_, i) => makeStars(i, 150, 500));
function drawStars(buf, sceneIdx, t) {
  for (const st of STARFIELDS[sceneIdx]) {
    const tw = 0.55 + 0.45 * Math.sin(t * st.sp + st.ph);
    drawStar(buf, st.x, st.y, st.s, st.rgb, tw);
  }
}
// A shooting star: a short bright streak that crosses once per scene.
function shootingStar(buf, t, localT, x0, y0, vx, vy, life) {
  const p = localT / life;
  if (p < 0 || p > 1) return;
  const x = x0 + vx * p;
  const y = y0 + vy * p;
  const fade = Math.sin(p * Math.PI);
  for (let s = 0; s < 14; s++) {
    const k = (1 - s / 14) * fade;
    addPx(buf, Math.round(x - vx * 0.02 * s), Math.round(y - vy * 0.02 * s), 255, 240, 255, k);
  }
  disc(buf, x, y, 2.5, WHITE, fade);
}

// ---- one frame of one scene ------------------------------------------------
// t: global seconds; localT: seconds inside the scene (0..5.625).
function renderFrame(buf, scene, t, localT) {
  buf.set(BACKGROUNDS[scene]);
  drawStars(buf, scene, t);
  const p = localT / SCENE_LEN; // 0..1 across the scene
  const breathe = 0.5 + 0.5 * Math.sin(t * 1.4);
  switch (scene) {
    case 0: {
      // OPENING: the traveller against a huge ember sun; the title arrives.
      // a distinct ember sun: bright pale core so it reads against the pink sky
      disc(buf, 180, 500, 95, [255, 170, 100], 0.95);
      disc(buf, 180, 500, 58, [255, 235, 200], 1);
      disc(buf, 180, 500, 130, [255, 120, 110], 0.35);
      // ringed planet, top right
      disc(buf, 292, 92, 22, [190, 200, 235], 0.9);
      ring(buf, 292, 92, 38, 10, [220, 210, 255], 2, 0.2);
      // slow title rise + fade in over the first 3 seconds
      const rise = Math.min(1, localT / 3);
      const titleY = Math.round(92 + (1 - rise) * 26);
      if (localT > 0.4) {
        drawText(buf, "ASTRAL AGE", 180, titleY, 4, MAGENTA);
        drawText(buf, "STAR MAGIC", 180, titleY + 40, 2, CYAN);
      }
      // the traveller, large and centred, backlit
      blob(buf, 180, 470, 120, [255, 150, 120], 0.25);
      drawTraveller(buf, 180, 560, 1.15, CYAN);
      break;
    }
    case 1: {
      // CHROME PYRAMIDS: the traveller crosses a plain of mirrors.
      pyramid(buf, 96, 540, 150, 190);
      pyramid(buf, 268, 540, 190, 250);
      pyramid(buf, 320, 540, 90, 120);
      // reflections on the floor
      for (let x = 40; x < 330; x += 7) {
        addPx(buf, x, 552 + Math.round(Math.sin(x * 0.2 + t) * 2), 150, 120, 200, 0.16);
      }
      shootingStar(buf, t, localT, 30, 80, 260, 120, 4.5);
      // walk from left to right
      const wx = lerp(105, 215, p);
      const bob = Math.sin(p * Math.PI * 6) * 3;
      drawTraveller(buf, wx, 556 + bob, 0.8, CYAN);
      break;
    }
    case 2: {
      // THE SIGIL: rings ignite under the traveller's raised hand.
      const pulse = 0.5 + 0.5 * Math.sin(t * 2.2);
      sigil(buf, 180, 380, 128 + 6 * pulse, t * 0.12, CYAN, MAGENTA, pulse);
      // rune sparks orbiting the outer ring
      for (let i = 0; i < 8; i++) {
        const a = t * 0.7 + (i / 8) * Math.PI * 2;
        disc(buf, 180 + Math.cos(a) * 150, 380 + Math.sin(a) * 150, 2.5, GOLD, 0.9);
      }
      drawTraveller(buf, 180, 560, 0.9, MAGENTA);
      break;
    }
    case 3: {
      // FLOATING CRYSTALS: an obelisk and drifting shards.
      const bob1 = Math.sin(t * 0.9) * 8;
      const bob2 = Math.sin(t * 0.9 + 2.1) * 10;
      const bob3 = Math.sin(t * 0.9 + 4.2) * 7;
      crystal(buf, 240, 300 + bob1, 90, 210, [150, 220, 255], [90, 60, 160]);
      crystal(buf, 80, 240 + bob2, 56, 130, [255, 170, 220], [140, 60, 170]);
      crystal(buf, 310, 430 + bob3, 44, 100, [170, 240, 255], [70, 90, 180]);
      // tall chrome obelisk behind the crystals, strongly tapered
      poly(buf, [[274, 150], [282, 150], [294, 540], [258, 540]], [96, 120, 175]);
      thickLine(buf, 274, 150, 258, 540, WHITE, 1.5, 0.7);
      thickLine(buf, 282, 150, 294, 540, [200, 220, 255], 1.5, 0.6);
      drawTraveller(buf, 108, 556, 0.62, CYAN, { staff: true });
      blob(buf, 240, 300, 90, CYAN, 0.12 + 0.1 * breathe);
      break;
    }
    case 4: {
      // THE PORTAL: a swirling gate of light; the traveller steps toward it.
      const cx = 180;
      const cy = 350;
      disc(buf, cx, cy, 108, [190, 230, 255], 0.65);
      disc(buf, cx, cy, 70, WHITE, 0.45);
      // spiral arms, rotating
      for (let arm = 0; arm < 3; arm++) {
        for (let s = 0; s < 40; s++) {
          const a = t * 1.1 + arm * (Math.PI * 2 / 3) + s * 0.09;
          const r = 20 + s * 2.4;
          const x = cx + Math.cos(a) * r;
          const y = cy + Math.sin(a) * r * 0.92;
          addPx(buf, Math.round(x), Math.round(y), 200, 240, 255, 0.85);
        }
      }
      ring(buf, cx, cy, 132, 122, CYAN, 3, 0.35);
      ring(buf, cx, cy, 148, 137, MAGENTA, 2, 0.25);
      // light rays fanning out
      for (let i = 0; i < 7; i++) {
        const a = -Math.PI / 2 + (i - 3) * 0.22 + Math.sin(t * 0.8) * 0.03;
        thickLine(buf, cx, cy, cx + Math.cos(a) * 300, cy + Math.sin(a) * 300, [180, 220, 255], 1.5, 0.12);
      }
      const wx = lerp(78, 138, p);
      drawTraveller(buf, wx, 556, 0.85, CYAN);
      break;
    }
    case 5: {
      // NEBULA SEA: chrome rings orbit a small planet; the traveller rides a disc.
      disc(buf, 180, 250, 46, [200, 220, 255], 0.9);
      const orbit = t * 0.5;
      chromeRing(buf, 180 + Math.cos(orbit) * 0, 250, 86, 26, CYAN);
      chromeRing(buf, 180, 250, 118, 34, MAGENTA);
      // orbiting sparkle
      disc(buf, 180 + Math.cos(orbit * 1.6) * 118, 250 + Math.sin(orbit * 1.6) * 34, 3, GOLD, 1);
      disc(buf, 180 + Math.cos(orbit * 1.6 + Math.PI) * 86, 250 + Math.sin(orbit * 1.6 + Math.PI) * 26, 2.5, CYAN, 1);
      shootingStar(buf, t, localT, 320, 60, -300, 150, 4.0);
      // the traveller stands on a floating chrome disc
      ring(buf, 180, 512, 74, 16, [190, 220, 255], 3, 0.3);
      poly(buf, [[106, 512], [254, 512], [240, 528], [120, 528]], [90, 80, 140]);
      drawTraveller(buf, 180, 512, 0.9, GOLD);
      break;
    }
    case 6: {
      // CLIMAX: staff raised, sigil halo, starburst.
      const pulse = 0.5 + 0.5 * Math.sin(t * 3.1);
      // radiating rays behind the hero
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2 + t * 0.05;
        thickLine(buf, 180, 380, 180 + Math.cos(a) * 320, 380 + Math.sin(a) * 320, [200, 180, 255], 2, 0.1 + 0.08 * pulse);
      }
      // halo ring behind the hood
      ring(buf, 180, 380, 96 + 8 * pulse, 96 + 8 * pulse, GOLD, 3, 0.4);
      ring(buf, 180, 380, 78, 78, CYAN, 2, 0.3);
      blob(buf, 180, 380, 130, [200, 170, 255], 0.3 + 0.2 * pulse);
      // staff orb flares
      disc(buf, 207, 368, 10 + 6 * pulse, WHITE, 1);
      blob(buf, 207, 368, 60, CYAN, 0.5);
      drawTraveller(buf, 180, 560, 1.2, GOLD);
      break;
    }
    case 7: {
      // RETURN: the opening shot again, now with the sigil behind the hero.
      disc(buf, 180, 500, 95, [255, 170, 100], 0.95);
      disc(buf, 180, 500, 58, [255, 235, 200], 1);
      disc(buf, 180, 500, 130, [255, 120, 110], 0.35);
      disc(buf, 292, 92, 22, [190, 200, 235], 0.9);
      ring(buf, 292, 92, 38, 10, [220, 210, 255], 2, 0.2);
      const pulse = 0.5 + 0.5 * Math.sin(t * 2.0);
      ring(buf, 180, 400, 118 + 5 * pulse, 118 + 5 * pulse, CYAN, 2.5, 0.35);
      ring(buf, 180, 400, 92, 92, MAGENTA, 2, 0.3);
      blob(buf, 180, 470, 120, [255, 150, 120], 0.25);
      drawTraveller(buf, 180, 560, 1.15, CYAN);
      const rise = Math.min(1, localT / 3);
      const titleY = Math.round(88 + (1 - rise) * 26);
      if (localT > 0.4) {
        drawText(buf, "STAR MAGIC", 180, titleY, 3, CYAN);
        drawText(buf, "THE PILOT", 180, titleY + 34, 2, MAGENTA);
      }
      break;
    }
  }
}

// ---- soundtrack: original synth pads, generated sample by sample -----------
// Six dreamy chords (Am9 - Fmaj7 - Cmaj7 - G6 - Em7 - Fmaj7), one per 7.5 s,
// each a stack of sines with slow attack and release, a low sub root, a
// quiet pentatonic sparkle arpeggio, and a short feedback echo. Nothing
// borrowed: every sample is computed here.
const SR = 44100;
const CHORDS = [
  [45, 52, 59, 60], // Am9
  [41, 45, 48, 52], // Fmaj7
  [48, 52, 55, 59], // Cmaj7
  [43, 47, 50, 52], // G6
  [40, 43, 47, 50], // Em7
  [41, 45, 48, 52], // Fmaj7
];
const PENTA = [69, 72, 74, 76, 79, 81, 84, 88]; // A minor pentatonic
const midiFreq = (m) => 440 * Math.pow(2, (m - 69) / 12);
function synthPad() {
  const total = SR * DUR;
  const left = new Float32Array(total);
  const right = new Float32Array(total);
  const chordLen = DUR / CHORDS.length; // 7.5 s
  // pad voices
  for (let c = 0; c < CHORDS.length; c++) {
    const chord = CHORDS[c];
    const start = Math.floor(c * chordLen * SR);
    const end = Math.min(total, Math.floor((c + 1) * chordLen * SR));
    const root = midiFreq(chord[0] - 12); // sub root, one octave down
    for (let i = start; i < end; i++) {
      const age = (i - start) / SR;
      const env = Math.min(1, age / 2) * Math.min(1, (chordLen - age) / 2);
      const tt = i / SR;
      let s = 0;
      for (const m of chord) {
        const f = midiFreq(m);
        s += Math.sin(2 * Math.PI * f * tt) * 0.16;
        s += Math.sin(2 * Math.PI * f * 2 * tt) * 0.05;
        s += Math.sin(2 * Math.PI * f * 3 * tt) * 0.02;
      }
      s += Math.sin(2 * Math.PI * root * tt) * 0.2;
      // gentle slow swell so the pad breathes
      s *= env * (0.85 + 0.15 * Math.sin(2 * Math.PI * 0.11 * tt + c));
      left[i] += s;
      right[i] += s * (0.92 + 0.08 * Math.sin(2 * Math.PI * 0.13 * tt));
    }
  }
  // sparkle arpeggio: deterministic blips on a half-second grid
  const rnd = mulberry32(777);
  for (let step = 0; step < DUR * 2; step++) {
    if (rnd() > 0.55) continue;
    const note = PENTA[Math.floor(rnd() * PENTA.length)];
    const f = midiFreq(note);
    const t0 = Math.floor(step * 0.5 * SR);
    const len = Math.floor(0.9 * SR);
    for (let i = 0; i < len && t0 + i < total; i++) {
      const tt = i / SR;
      const env = Math.exp(-tt * 5) * 0.11;
      const v = Math.sin(2 * Math.PI * f * tt) * env;
      left[t0 + i] += v;
      right[t0 + i] += v * 0.9;
    }
  }
  // feedback echo, 0.27 s, for a spacious 80s pad feel
  const delay = Math.floor(0.27 * SR);
  for (let ch of [left, right]) {
    for (let i = delay; i < total; i++) {
      ch[i] += ch[i - delay] * 0.32;
    }
  }
  // soft-clip and write a 16-bit stereo WAV
  const bytes = new Uint8Array(44 + total * 4);
  const view = new DataView(bytes.buffer);
  const wstr = (off, s) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  wstr(0, "RIFF");
  view.setUint32(4, 36 + total * 4, true);
  wstr(8, "WAVE");
  wstr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 2, true);
  view.setUint32(24, SR, true);
  view.setUint32(28, SR * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 16, true);
  wstr(36, "data");
  view.setUint32(40, total * 4, true);
  for (let i = 0; i < total; i++) {
    const l = Math.max(-1, Math.min(1, Math.tanh(left[i] * 0.9)));
    const r = Math.max(-1, Math.min(1, Math.tanh(right[i] * 0.9)));
    view.setInt16(44 + i * 4, Math.round(l * 32767), true);
    view.setInt16(44 + i * 4 + 2, Math.round(r * 32767), true);
  }
  return Buffer.from(bytes);
}

// ---- main pipeline ---------------------------------------------------------
async function writeFramesTo(ffmpeg, frame) {
  for (let f = 0; f < FRAMES; f++) {
    const t = f / FPS;
    const scene = Math.min(SCENES - 1, Math.floor(t / SCENE_LEN));
    const localT = t - scene * SCENE_LEN;
    renderFrame(frame, scene, t, localT);
    const chunk = Buffer.from(frame);
    if (!ffmpeg.stdin.write(chunk)) {
      await new Promise((res) => ffmpeg.stdin.once("drain", res));
    }
    if (f % 100 === 0) process.stderr.write(`frame ${f}/${FRAMES}\n`);
  }
  ffmpeg.stdin.end();
}
function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { stdio: "inherit", ...opts });
  if (r.status !== 0) throw new Error(`${cmd} exited ${r.status}`);
}
async function main() {
  const frame = newFrame();
  const tmpVideo = path.join(os.tmpdir(), "astral-age-video-only.mp4");
  const tmpWav = path.join(os.tmpdir(), "astral-age-pad.wav");
  const outVideo = path.join(REPO, "video.mp4");
  // 1. encode the video track from raw frames (single thread, fixed metadata:
  //    the same input must give the same bytes on a re-run)
  const ff = spawn("ffmpeg", [
    "-v", "error", "-y",
    "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", `${W}x${H}`, "-r", String(FPS),
    "-i", "-",
    "-an",
    "-vf", "scale=720:1280:flags=lanczos",
    "-c:v", "libx264", "-preset", "medium", "-crf", "20",
    "-pix_fmt", "yuv420p", "-threads", "1",
    "-metadata", "creation_time=2026-01-01T00:00:00Z",
    tmpVideo,
  ], { stdio: ["pipe", "inherit", "inherit"] });
  const done = new Promise((res, rej) => {
    ff.on("error", rej);
    ff.on("close", (code) => (code === 0 ? res() : rej(new Error(`ffmpeg video exited ${code}`))));
  });
  await writeFramesTo(ff, frame);
  await done;
  // 2. synthesise the soundtrack
  fs.writeFileSync(tmpWav, synthPad());
  // 3. mux picture + sound into the final vertical MP4
  run("ffmpeg", [
    "-v", "error", "-y",
    "-i", tmpVideo, "-i", tmpWav,
    "-c:v", "copy", "-c:a", "aac", "-b:a", "128k",
    "-shortest", "-movflags", "+faststart",
    "-metadata", "creation_time=2026-01-01T00:00:00Z",
    outVideo,
  ]);
  const st = fs.statSync(outVideo);
  console.log(`wrote ${outVideo} (${st.size} bytes)`);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
