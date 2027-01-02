/*!
 * stockinette: knit any image in the browser, then pull the loose end.
 * One file, no dependencies, no build step. MIT licence.
 * https://github.com/jonasboos/stockinette
 */

/** Height of a stitch divided by its width. 22 stitches by 30 rows makes a 10 cm square. */
export const RATIO = 22 / 30;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const hash = (a, b = 0) => {
  let h = Math.imul(a + 374761393, 668265263) ^ Math.imul(b + 1274126177, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 3266489917);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

// ---------------------------------------------------------------- colour

const LINEAR = Float32Array.from({ length: 256 }, (_, i) => {
  const c = i / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});
const gamma = (c) => 255 * clamp(c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055, 0, 1);

function toLab(r, g, b) {
  const R = LINEAR[r], G = LINEAR[g], B = LINEAR[b];
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function fromLab([L, a, b]) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    gamma(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    gamma(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    gamma(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ].map(Math.round);
}

const toHex = (rgb) => '#' + rgb.map((v) => v.toString(16).padStart(2, '0')).join('');
const fromHex = (hex) => {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? [...h].map((c) => c + c).join('') : h;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
};
const gap = (p, q) => (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2;

// ---------------------------------------------------------------- image to stitches

/**
 * Turn RGBA pixels into a grid of stitches.
 * Every stitch takes the colour that most of its pixels voted for, so edges stay
 * clean instead of picking up blended in-between colours.
 *
 * @param {{data: ArrayLike<number>, width: number, height: number}} image
 * @param {{cols: number, rows: number, colors?: number, ground?: string}} options
 * @returns {{cols: number, rows: number, palette: string[], cells: Uint8Array}}
 */
export function toGrid(image, { cols, rows, colors = 8, ground = '#f3ead8' }) {
  const { data, width, height } = image;
  const back = fromHex(ground);
  const bins = new Map();
  const pixelBin = new Uint16Array(width * height);
  for (let i = 0; i < width * height; i++) {
    const alpha = data[i * 4 + 3] / 255;
    const r = Math.round(lerp(back[0], data[i * 4], alpha));
    const g = Math.round(lerp(back[1], data[i * 4 + 1], alpha));
    const b = Math.round(lerp(back[2], data[i * 4 + 2], alpha));
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    pixelBin[i] = key;
    const bin = bins.get(key);
    if (bin) {
      bin.r += r; bin.g += g; bin.b += b; bin.n++;
    } else bins.set(key, { r, g, b, n: 1 });
  }
  const points = [...bins].map(([key, { r, g, b, n }]) => ({
    key, n, lab: toLab(Math.round(r / n), Math.round(g / n), Math.round(b / n)),
  }));
  const labOf = new Map(points.map((p) => [p.key, p.lab]));

  let centres = cluster(swatches(), clamp(Math.round(colors), 1, 24));
  let cells = vote(centres);

  // Yarn used for only a handful of stitches is nearly always an edge artefact.
  const used = new Uint32Array(centres.length);
  for (const c of cells) used[c]++;
  const least = Math.max(2, cols * rows * 0.0025);
  const kept = centres.filter((_, i) => used[i] >= least);
  if (kept.length && kept.length < centres.length) {
    centres = kept;
    cells = vote(centres);
  }
  return { cols, rows, palette: centres.map((c) => toHex(fromLab(c))), cells };

  /** Call visit(key) for every pixel, cell by cell, and done(cell) after each. */
  function walk(visit, done) {
    for (let r = 0; r < rows; r++) {
      const y0 = Math.floor((r * height) / rows);
      const y1 = Math.max(y0 + 1, Math.floor(((r + 1) * height) / rows));
      for (let c = 0; c < cols; c++) {
        const x0 = Math.floor((c * width) / cols);
        const x1 = Math.max(x0 + 1, Math.floor(((c + 1) * width) / cols));
        for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) visit(pixelBin[y * width + x]);
        done(r * cols + c);
      }
    }
  }

  /**
   * One colour per stitch to choose the yarn from: the main colour where there is
   * one, otherwise the average. Blended edge pixels hardly ever win a stitch, so
   * they do not use up a ball of yarn.
   */
  function swatches() {
    const seen = new Map(), out = new Map();
    let total = 0;
    walk((key) => { seen.set(key, (seen.get(key) || 0) + 1); total++; }, () => {
      let top = -1, most = 0;
      const mean = [0, 0, 0];
      for (const [key, n] of seen) {
        if (n > most) { most = n; top = key; }
        const lab = labOf.get(key);
        for (let i = 0; i < 3; i++) mean[i] += (lab[i] * n) / total;
      }
      const clear = most >= total * 0.45;
      const lab = clear ? labOf.get(top) : mean;
      const id = clear ? top : lab.map((v) => Math.round(v * 60)).join();
      const swatch = out.get(id);
      if (swatch) swatch.n++;
      else out.set(id, { lab, n: 1 });
      seen.clear();
      total = 0;
    });
    return [...out.values()].sort((p, q) => q.n - p.n);
  }

  function vote(labs) {
    const nearest = new Map(points.map((p) => [p.key, closest(p.lab, labs)]));
    const out = new Uint8Array(cols * rows);
    const tally = new Uint32Array(labs.length);
    walk((key) => { tally[nearest.get(key)]++; }, (cell) => {
      let best = 0;
      for (let i = 1; i < tally.length; i++) if (tally[i] > tally[best]) best = i;
      out[cell] = best;
      tally.fill(0);
    });
    return out;
  }
}

function closest(lab, labs) {
  let best = 0, d = Infinity;
  for (let i = 0; i < labs.length; i++) {
    const e = gap(lab, labs[i]);
    if (e < d) { d = e; best = i; }
  }
  return best;
}

/** Deterministic k-means: the same picture always gets the same yarn. */
function cluster(points, k) {
  const centres = [points[0].lab];
  while (centres.length < k) {
    let best = null, score = 0.0004;
    for (const p of points) {
      const d = gap(p.lab, centres[closest(p.lab, centres)]);
      const s = d < 0.0004 ? 0 : d * Math.sqrt(p.n);
      if (s > score) { score = s; best = p; }
    }
    if (!best) break;
    centres.push(best.lab);
  }
  for (let round = 0; round < 14; round++) {
    const sums = centres.map(() => [0, 0, 0, 0]);
    for (const p of points) {
      const s = sums[closest(p.lab, centres)];
      for (let i = 0; i < 3; i++) s[i] += p.lab[i] * p.n;
      s[3] += p.n;
    }
    sums.forEach((s, i) => { if (s[3]) centres[i] = [s[0] / s[3], s[1] / s[3], s[2] / s[3]]; });
  }
  return centres;
}

// ---------------------------------------------------------------- the order of undoing

/**
 * Knitting comes undone in the reverse of the order it was made: from the last
 * stitch of the last row, back and forth, one row at a time.
 * @returns {[row: number, col: number]}
 */
export function stitchAt(k, cols) {
  const row = Math.floor(k / cols), i = k % cols;
  return [row, row % 2 ? i : cols - 1 - i];
}

/** True when stitch (row, col) is already off after `undone` stitches have been pulled. */
export function isUndone(row, col, undone, cols) {
  const i = row % 2 ? col : cols - 1 - col;
  return row * cols + i < undone;
}

// ---------------------------------------------------------------- drawing one stitch

/*
 * A stitch is a tube of plied yarn following a curve. Each sprite is lit per
 * pixel once as a brightness map, then tinted for every colour in the picture.
 * Curves are in units of one stitch width, x to the right, y down, origin in the
 * middle of the cell.
 */
const H = RATIO;
const curve = (a, b, c, d, steps = 18) => Array.from({ length: steps + 1 }, (_, i) => {
  const t = i / steps, u = 1 - t;
  return [0, 1].map((k) => u * u * u * a[k] + 3 * u * u * t * b[k] + 3 * u * t * t * c[k] + t * t * t * d[k]);
});

function shapes(kind, j) {
  const wob = (n, amount) => (hash(j * 31 + n, 7) - 0.5) * amount;
  const leg = (side) => {
    const lean = wob(side + 2, 0.05);
    return {
      pts: curve(
        [side * 0.045, H * 0.78 + wob(side + 5, 0.05)],
        [side * (0.11 + lean), H * 0.44],
        [side * (0.3 + lean), H * 0.1],
        [side * (0.335 + lean * 0.5), -H * 0.72 + wob(side + 8, 0.05)],
      ),
      radius: 0.218 + wob(side + 11, 0.02),
      twist: side,
      taper: [0.42, 0.8],
    };
  };
  if (kind === 'knit') return [leg(-1), leg(1)];
  if (kind === 'loop') {
    const head = {
      pts: curve([-0.34, -H * 0.5], [-0.37, -H * 1.42], [0.37, -H * 1.42], [0.34, -H * 0.5], 24),
      radius: 0.15, twist: 1, taper: [1, 1], under: true,
    };
    return [head, leg(-1), leg(1)];
  }
  if (kind === 'chain') {
    return [{
      pts: curve([-0.62, 0.06 + wob(1, 0.06)], [-0.3, -0.3], [0.2, -0.26], [0.56, 0.1 + wob(2, 0.06)]),
      radius: 0.215, twist: 1, taper: [0.55, 0.8],
    }];
  }
  return [{
    pts: curve([-0.56, -0.06], [-0.3, 0.22 + wob(1, 0.05)], [0.3, 0.22 + wob(2, 0.05)], [0.56, -0.06]),
    radius: 0.17, twist: -1, taper: [0.8, 0.8],
  }];
}

/** Brightness and coverage for one sprite. Returns {size, light, cover}. */
function light(kind, variant, w) {
  const size = Math.ceil(w * 2.2);
  const SS = w < 26 ? 3 : 2;
  const n = size * SS;
  const lum = new Float32Array(size * size), cover = new Float32Array(size * size);
  const tubes = shapes(kind, variant);
  const solid = kind === 'knit' || kind === 'loop';
  const LX = -0.46, LY = -0.62, LZ = 0.635;
  for (let py = 0; py < n; py++) {
    for (let px = 0; px < n; px++) {
      const x = ((px + 0.5) / SS - size / 2) / w, y = ((py + 0.5) / SS - size / 2) / w;
      let top = -1, shade = 0, alpha = 0;
      for (const tube of tubes) {
        const { pts, radius, twist, taper } = tube;
        let d2 = Infinity, at = 0, nx = 0, ny = 0, tx = 0, ty = 1;
        for (let i = 0; i < pts.length - 1; i++) {
          const [ax, ay] = pts[i], ex = pts[i + 1][0] - ax, ey = pts[i + 1][1] - ay;
          const t = clamp(((x - ax) * ex + (y - ay) * ey) / (ex * ex + ey * ey), 0, 1);
          const qx = x - ax - ex * t, qy = y - ay - ey * t, e = qx * qx + qy * qy;
          if (e < d2) {
            const len = Math.hypot(ex, ey);
            d2 = e; at = (i + t) / (pts.length - 1); nx = qx; ny = qy; tx = ex / len; ty = ey / len;
          }
        }
        const r = radius * (at < 0.5 ? lerp(taper[0], 1, smooth(0, 0.45, at)) : lerp(1, taper[1], smooth(0.6, 1, at)));
        const side = nx * -ty + ny * tx >= 0 ? 1 : -1;
        const u = (Math.sqrt(d2) / r) * side;
        const grain = hash(Math.round(x * w * 1.7) + 91 * variant, Math.round(y * w * 1.7));
        if (Math.abs(u) > 1.0 + 0.1 * grain) continue;
        const inside = clamp(u, -0.999, 0.999);
        const up = Math.sqrt(1 - inside * inside);
        const z = up * r + (tube.under ? -0.3 : 0);
        if (z < top) continue;
        top = z;
        // Three plies wind round the tube, so their grooves run at a slant.
        const wind = at * 6.4 * twist + Math.asin(inside) * 0.95 + variant * 0.7;
        const ply = Math.abs(Math.sin(wind * 1.5));
        const groove = smooth(0, 0.42, ply);
        const tilt = Math.cos(wind * 1.5) * Math.sign(Math.sin(wind * 1.5)) * 0.42 * up;
        const across = inside + tilt;
        const sx = -ty * across, sy = tx * across;
        const diffuse = clamp(sx * LX + sy * LY + up * LZ, 0, 1);
        const hair = (hash(Math.round(wind * 9), Math.round(at * 26) + variant * 50) - 0.5) * 0.13;
        const sheen = (1 - up) ** 3 * 0.16;
        let s = 0.3 + 0.95 * diffuse + sheen + hair;
        s *= lerp(0.66, 1, groove);
        s *= lerp(0.7, 1, smooth(0, 0.3, at)) * lerp(0.55, 1, smooth(0.05, 0.42, 1 - at));
        if (tube.under) s *= 0.72;
        shade = s;
        alpha = 1;
      }
      // Between the legs you look into the shade behind them, not through the fabric.
      if (!alpha && solid && Math.abs(x) <= 0.5 && Math.abs(y) <= H / 2 + 0.02) {
        shade = 0.27;
        alpha = 1;
      }
      if (alpha) {
        const i = Math.floor(py / SS) * size + Math.floor(px / SS);
        lum[i] += shade;
        cover[i] += 1;
      }
    }
  }
  for (let i = 0; i < lum.length; i++) {
    if (cover[i]) lum[i] /= cover[i];
    cover[i] /= SS * SS;
  }
  return { size, lum, cover };
}

const VARIANTS = 6, SHADES = 4;
const KINDS = ['knit', 'loop', 'chain', 'cast'];
const lightCache = new Map();

function lightSet(w) {
  let set = lightCache.get(w);
  if (!set) {
    set = {};
    for (const kind of KINDS) {
      const count = kind === 'knit' ? VARIANTS : 2;
      set[kind] = Array.from({ length: count }, (_, v) => light(kind, v, w));
    }
    if (lightCache.size > 5) lightCache.delete(lightCache.keys().next().value);
    lightCache.set(w, set);
  }
  return set;
}

/** Shadows keep their hue and gain a little saturation, as dyed wool does. */
function tint(hex) {
  const lab = toLab(...fromHex(hex));
  const ramp = [];
  for (let i = 0; i <= 64; i++) {
    const s = i / 48;
    const L = s < 1
      ? lab[0] * lerp(0.3, 1, s ** 0.9)
      : lab[0] + (1 - lab[0]) * (s - 1) * 0.75;
    const sat = s < 1 ? lerp(0.85, 1.06, s) : lerp(1.06, 0.8, (s - 1) * 3);
    // Very dark yarn still needs visible stitches.
    ramp.push(fromLab([Math.max(L, 0.035) + 0.05 * s * (1 - lab[0]), lab[1] * sat, lab[2] * sat]));
  }
  return ramp;
}

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

/** One sheet per colour: a column per variant, a row per shade level. */
function sheet(hex, w) {
  const set = lightSet(w), ramp = tint(hex), size = set.knit[0].size;
  const columns = KINDS.flatMap((kind) => set[kind]);
  const canvas = makeCanvas(size * columns.length, size * SHADES);
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(canvas.width, canvas.height);
  columns.forEach(({ lum, cover }, column) => {
    for (let level = 0; level < SHADES; level++) {
      const dim = 1 - level * 0.085;
      for (let i = 0; i < lum.length; i++) {
        if (!cover[i]) continue;
        const rgb = ramp[clamp(Math.round(lum[i] * dim * 48), 0, 64)];
        const o = 4 * ((level * size + Math.floor(i / size)) * canvas.width + column * size + (i % size));
        image.data[o] = rgb[0];
        image.data[o + 1] = rgb[1];
        image.data[o + 2] = rgb[2];
        image.data[o + 3] = 255 * cover[i];
      }
    }
  });
  ctx.putImageData(image, 0, 0);
  return { canvas, size, dark: toHex(ramp[14]), mid: toHex(ramp[36]), base: toHex(ramp[46]), lit: toHex(ramp[57]) };
}

const COLUMN = { knit: 0, loop: VARIANTS, chain: VARIANTS + 2, cast: VARIANTS + 4 };

// ---------------------------------------------------------------- the knitted piece

const TAIL = 15;        // nodes of loose yarn that are there from the start
const MAX_NODES = 1700; // the whole piece never needs more rope than this
const STEP = 1 / 120;
const PATIENCE = 2.2;   // seconds until a dropped piece is knitted back in

/**
 * The model behind everything: a grid of stitches, how many of them are off, and
 * the yarn that came out of them. It draws to any 2D context and knows nothing
 * about the page, so it also renders clips and runs without a pointer.
 * Lengths are in CSS pixels.
 */
export class Knit {
  constructor(grid, { cell = 10, x = 0, y = 0, floor = 600, left = 0, right = 1000, scale = 1 } = {}) {
    this.grid = grid;
    this.total = grid.cols * grid.rows;
    this.perNode = Math.max(2, Math.ceil(this.total / MAX_NODES));
    this.undone = 0;
    this.flow = 0;      // stitches per second
    this.hand = null;   // {x, y} while somebody holds the yarn
    this.grip = 0;      // index of the node in the hand
    this.mode = 'idle'; // idle, pull, loose, knit
    this.time = 0;
    this.rest = 0;
    this.heat = 0;      // grows while somebody keeps pulling
    this.auto = null;   // set while the piece unravels by itself
    this.calm = false;  // no swaying, for people who prefer less motion
    this.tug = { x: 0, y: 0 };
    this.drawnFrom = -1;
    const cap = TAIL + Math.ceil(this.total / this.perNode) + 8;
    this.px = new Float32Array(cap);
    this.py = new Float32Array(cap);
    this.ox = new Float32Array(cap);
    this.oy = new Float32Array(cap);
    this.still = new Uint8Array(cap);  // frames without movement, 255 = asleep
    this.bin = new Int16Array(cap).fill(-1);
    this.colour = new Uint8Array(cap);
    this.n = 0;
    this.place({ cell, x, y, floor, left, right, scale });
    this.hangTail();
    this.anchor = this.exit();
  }

  get rows() { return this.grid.rows; }
  get cols() { return this.grid.cols; }
  get progress() { return this.undone / this.total; }

  /** Move or resize the piece. The yarn keeps its place relative to the fabric. */
  place({ cell = this.cell, x = this.x, y = this.y, floor = this.floor, left = this.left, right = this.right, scale = this.scale }) {
    if (this.n && cell !== this.cell) {
      const k = cell / this.cell;
      for (let i = 0; i < this.n; i++) {
        this.px[i] = this.ox[i] = x + (this.px[i] - this.x) * k;
        this.py[i] = this.oy[i] = y + (this.py[i] - this.y) * k;
        this.wake(i);
      }
    }
    else if (this.n && this.undone < 1) {
      // Untouched: the loose end simply comes along.
      const dx = x - this.x, dy = y - this.y;
      for (let i = 0; i < this.n; i++) {
        this.px[i] += dx; this.ox[i] += dx;
        this.py[i] += dy; this.oy[i] += dy;
      }
    } else if (this.n && (x !== this.x || y !== this.y)) {
      for (let i = 0; i < this.n; i++) if (this.bin[i] < 0) this.still[i] = 0;
    }
    Object.assign(this, { cell, x, y, floor, left, right, scale });
    this.seg = cell * 1.18;
    this.thick = cell * 0.47;
    this.binWidth = Math.max(6, cell);
    const bins = Math.max(1, Math.ceil((right - left) / this.binWidth));
    if (!this.pile || this.pile.length !== bins) {
      this.pile = new Float32Array(bins);
      for (let i = 0; i < this.n; i++) { this.bin[i] = -1; this.still[i] = 0; }
    }
    const w = Math.max(3, Math.round(cell * scale));
    if (w !== this.w) {
      this.w = w;
      this.h = Math.round(w * RATIO);
      this.sheets = null;
    }
  }

  /** Where the yarn leaves the fabric. */
  exit() {
    const k = Math.min(this.undone, this.total - 1);
    const [row, col] = stitchAt(Math.floor(k), this.cols);
    const along = k % 1;
    const dir = row % 2 ? 1 : -1;
    return {
      x: this.x + (col + 0.5 + dir * along + (k < 1 ? 0.6 * (1 - k) : 0)) * this.cell,
      y: this.y + (row + 0.1) * this.cell * RATIO,
      row, col,
    };
  }

  colourAt(k) {
    const [r, c] = stitchAt(clamp(Math.floor(k), 0, this.total - 1), this.cols);
    return this.grid.cells[r * this.cols + c];
  }

  hangTail() {
    const e = this.exit();
    this.n = TAIL;
    for (let i = 0; i < TAIL; i++) {
      const back = TAIL - 1 - i;
      this.px[i] = this.ox[i] = e.x + this.cell * (0.6 + Math.min(back, 2) * 0.6) + Math.sin(back * 0.8) * 2;
      this.py[i] = this.oy[i] = e.y + Math.max(0, back - 2) * this.seg * 0.9;
      this.still[i] = 0;
      this.bin[i] = -1;
      this.colour[i] = this.colourAt(0);
    }
  }

  // ---- yarn bookkeeping

  feed() {
    const want = TAIL + Math.floor(this.undone / this.perNode);
    if (want > this.n) {
      const e = this.exit(), add = want - this.n, from = this.n - 1;
      const fx = this.px[from], fy = this.py[from];
      for (let i = 1; i <= add; i++) {
        const j = this.n++;
        // Each freed stitch springs a little, which keeps the yarn lively.
        const kick = (hash(j, 3) - 0.5) * this.cell * 0.5;
        this.px[j] = lerp(fx, e.x, i / add);
        this.py[j] = lerp(fy, e.y, i / add);
        this.ox[j] = this.px[j] - kick;
        this.oy[j] = this.py[j] + Math.abs(kick);
        this.still[j] = 0;
        this.bin[j] = -1;
        this.colour[j] = this.colourAt((j - TAIL) * this.perNode);
      }
    }
    while (this.n > want) this.wake(--this.n);
  }

  wake(i) {
    if (this.bin[i] >= 0) {
      this.pile[this.bin[i]] = Math.max(0, this.pile[this.bin[i]] - this.heap());
      this.bin[i] = -1;
    }
    this.still[i] = 0;
  }

  heap() { return (this.thick * this.seg * 0.3) / this.binWidth; }

  settle(i) {
    let b = clamp(Math.floor((this.px[i] - this.left) / this.binWidth), 0, this.pile.length - 1);
    // Yarn slides off a steep heap.
    for (let k = 0; k < 24; k++) {
      const l = b > 0 ? this.pile[b - 1] : Infinity, r = b < this.pile.length - 1 ? this.pile[b + 1] : Infinity;
      const low = Math.min(l, r);
      if (this.pile[b] - low < this.thick * 0.55) break;
      b += l === r ? (i % 2 ? 1 : -1) : l < r ? -1 : 1;
      b = clamp(b, 0, this.pile.length - 1);
    }
    this.pile[b] += this.heap();
    this.bin[i] = b;
    this.still[i] = 255;
  }

  surface(x) {
    const b = clamp(Math.floor((x - this.left) / this.binWidth), 0, this.pile.length - 1);
    return this.floor - this.pile[b];
  }

  // ---- what people do

  /** Index of the yarn node within reach of a point, or -1. */
  near(x, y, reach) {
    let best = -1, d = reach * reach;
    for (let i = 0; i < this.n; i++) {
      const e = (this.px[i] - x) ** 2 + (this.py[i] - y) ** 2;
      if (e < d) { d = e; best = i; }
    }
    return best;
  }

  grab(x, y, node = this.near(x, y, Infinity)) {
    this.auto = null;
    this.hold(x, y, node);
  }

  hold(x, y, node) {
    const from = this.attached ? this.n - 2 : this.n - 1;
    this.grip = clamp(node, 0, from);
    this.hand = { x: this.px[this.grip], y: this.py[this.grip], tx: x, ty: y };
    this.mode = 'pull';
    this.heat = 0;
    for (let i = Math.max(0, this.grip - 30); i < this.n; i++) this.wake(i);
  }

  move(x, y) {
    if (this.hand) { this.hand.tx = x; this.hand.ty = y; }
  }

  letGo() {
    this.hand = null;
    this.auto = null;
    this.mode = 'loose';
    this.rest = 0;
    this.heat = 0;
  }

  /** Put everything back. The yarn is drawn in from wherever it lies. */
  reknit() {
    this.hand = null;
    this.auto = null;
    this.flow = 0;
    this.rest = 0;
    if (this.undone === 0) return;
    if (!this.attached) this.anchor = { x: this.px[this.n - 1], y: this.py[this.n - 1] };
    this.mode = 'knit';
    this.wake(this.n - 1);
  }

  /** Unravel without a pointer, done after roughly `seconds`. */
  pull(seconds = 7) {
    if (!this.attached) return;
    this.hold(this.px[0], this.py[0], 3);
    this.auto = { t: 0, from: this.undone, seconds };
  }

  /** A small shake of the loose end, to show that it is there. */
  nudge(force = 1) {
    if (this.hand || this.undone >= 1) return;
    this.rest = 0;
    for (let i = 0; i < this.n - 1; i++) {
      this.wake(i);
      this.ox[i] = this.px[i] - this.cell * 0.1 * force * (1 - i / this.n);
    }
  }

  /** Jump straight to the end or the start, for people who prefer no motion. */
  skip(undone) {
    this.letGo();
    this.undone = undone ? this.total : 0;
    this.pile.fill(0);
    this.n = 0;
    if (!undone) { this.mode = 'idle'; this.hangTail(); this.anchor = this.exit(); }
    this.drawnFrom = this.rows;
  }

  get attached() { return this.undone < this.total; }

  // ---- physics

  /** Advance by dt seconds. */
  step(dt) {
    this.owed = Math.min((this.owed || 0) + dt, 0.05);
    while (this.owed >= STEP) {
      this.owed -= STEP;
      this.tick(STEP);
    }
  }

  tick(dt) {
    this.time += dt;
    this.rest += dt;
    const { hand, cell, seg } = this;
    if (this.auto) this.drive(dt);
    if (hand) {
      hand.x += (hand.tx - hand.x) * 0.35;
      hand.y += (hand.ty - hand.y) * 0.35;
    }
    if (hand && this.attached) {
      const e = this.exit();
      const dist = Math.hypot(hand.x - e.x, hand.y - e.y);
      const taut = dist - (this.n - 1 - this.grip) * seg;
      if (!this.auto) {
        // A yank takes stitches off at once. Holding the yarn taut keeps them
        // coming, and faster the longer it goes on.
        const held = taut > -seg * 2;
        this.heat = clamp(this.heat + (held ? dt / 5 : -dt / 2), 0, 1);
        const yank = clamp(taut / seg, 0, 3) * this.perNode / dt * 0.5;
        const reach = smooth(cell * 4, Math.min(this.cols * 0.45, 32) * cell, dist);
        const steady = held ? reach * this.cols * lerp(3.5, 12, this.heat) : 0;
        const want = Math.min(yank + steady, this.cols * 16);
        this.flow += (want - this.flow) * (want > this.flow ? 0.06 : 0.12);
        if (!held) this.flow *= 0.9;
        this.undone = Math.min(this.total, this.undone + this.flow * dt);
      }
      const k = smooth(-seg * 2, seg, taut) * cell * 0.85 / Math.max(dist, 1);
      this.tug.x += ((hand.x - e.x) * k - this.tug.x) * 0.2;
      this.tug.y += ((hand.y - e.y) * k - this.tug.y) * 0.2;
    } else {
      this.tug.x *= 0.86;
      this.tug.y *= 0.86;
      if (this.mode === 'knit') this.takeUp(dt);
      else this.flow = 0;
    }
    this.feed();
    const e = this.exit();
    if (this.mode !== 'knit') this.anchor = { x: e.x, y: e.y };

    // Yarn slides through the hand instead of stretching or bunching up behind it.
    if (this.hand && this.attached) {
      const dist = Math.hypot(this.hand.x - e.x, this.hand.y - e.y);
      const need = Math.max(2, Math.ceil(dist / seg) + 1);
      for (let slip = 0; this.grip < this.n - 1 - need && slip < 4; slip++) {
        const i = this.grip++;
        // What has passed the hand falls in coils.
        const coil = Math.sin(i * 0.31) * cell * 0.6 + (hash(i, 5) - 0.5) * cell * 0.3;
        this.ox[i] = this.px[i] - coil;
        this.oy[i] = this.py[i] - cell * 0.12;
      }
      this.grip = Math.min(this.grip, this.n - 2);
    }
    this.integrate(dt);
  }

  /** The hand that pulls when nobody does. */
  drive(dt) {
    const { auto, hand, cell, cols } = this;
    auto.t += dt;
    const width = cols * cell;
    const reachX = Math.min(this.right - cell * 3, this.x + width + cell * 9);
    const swing = auto.t * 2.3;
    hand.tx = reachX - (1 - Math.cos(swing)) * width * 0.11;
    hand.ty = Math.max(this.y - cell * 4, this.y + (Math.sin(swing * 0.5) * 0.28 + 0.1) * width);
    const t = clamp((auto.t - 0.35) / auto.seconds, 0, 1);
    // Start slowly, finish briskly.
    const done = t * t * (1.55 - 0.55 * t);
    this.undone = Math.max(this.undone, Math.min(this.total, lerp(auto.from, this.total, done)));
    if (!this.attached && auto.t > auto.seconds + 0.75) this.letGo();
  }

  /** Knit the yarn back in, faster while there is a lot of it. */
  takeUp(dt) {
    const e = this.exit(), { anchor, cell } = this;
    const dx = e.x - anchor.x, dy = e.y - anchor.y, d = Math.hypot(dx, dy);
    const most = cell * 260 * dt;
    const k = d > most ? most / d : 1;
    anchor.x += dx * k;
    anchor.y += dy * k;
    if (d > cell * 4 && this.flow === 0) return;
    const top = this.cols * clamp(2 + (this.undone / this.cols) * 0.55, 3, 26);
    this.flow += (top - this.flow) * 0.012;
    this.undone = Math.max(0, this.undone - this.flow * dt);
    if (this.undone === 0) {
      this.mode = 'idle';
      this.flow = 0;
      this.rest = 0;
      this.pile.fill(0);
      this.bin.fill(-1);
    }
  }

  integrate(dt) {
    const { px, py, ox, oy, still, n, seg, hand, grip } = this;
    const attached = this.attached || this.mode === 'knit';
    const last = n - 1;
    const { anchor } = this;
    const g = this.cell * 190 * dt * dt;
    const pinned = hand ? grip : -1;
    const idle = this.undone < 1 && !hand;
    // A heap left alone tires, so that it stops twitching and costs nothing.
    const tired = this.mode === 'loose' ? smooth(2, 5, this.rest) : 0;
    const drag = lerp(0.986, 0.72, tired), quiet = this.cell * (0.05 + tired * 0.35);
    const edge = this.x + this.cols * this.cell + this.thick * 1.1;
    let low = n;
    for (let i = 0; i < n; i++) {
      if (still[i] === 255) continue;
      if (i < low) low = i;
      const vx = clamp((px[i] - ox[i]) * drag, -seg * 2.2, seg * 2.2);
      const vy = clamp((py[i] - oy[i]) * drag, -seg * 2.2, seg * 2.2);
      ox[i] = px[i];
      oy[i] = py[i];
      px[i] += vx;
      py[i] += vy + g;
      if (idle && !this.calm) px[i] += Math.sin(this.time * 1.7 + i * 0.25) * this.cell * 0.0009 * (last - i) * smooth(5, 2.5, this.rest);
    }
    if (low === n) return;
    const from = Math.max(1, low);
    const middle = pinned >= 0 ? pinned : attached ? last : -1;
    for (let round = 0; round < 9; round++) {
      if (attached) { px[last] = anchor.x + this.tug.x; py[last] = anchor.y + this.tug.y; }
      if (pinned >= 0) { px[pinned] = hand.x; py[pinned] = hand.y; }
      if (middle >= 0) {
        for (let i = middle; i >= from; i--) this.link(i - 1, i, pinned, attached ? last : -1);
        for (let i = middle + 1; i <= last; i++) this.link(i - 1, i, pinned, attached ? last : -1);
      } else for (let i = from; i <= last; i++) this.link(i - 1, i, -1, -1);
      if (round % 3 === 0) for (let i = from + 1; i < last; i++) this.spread(i - 2, i, pinned);
    }
    for (let i = low; i < n; i++) {
      if (still[i] === 255 || i === pinned || (attached && i === last)) continue;
      if (idle && px[i] < edge && i < last - 1) px[i] += (edge - px[i]) * 0.3;
      px[i] = clamp(px[i], this.left + this.thick, this.right - this.thick);
      const ground = this.surface(px[i]) - this.thick * 0.5;
      if (py[i] >= ground) {
        py[i] = ground;
        ox[i] = lerp(ox[i], px[i], 0.5);
        oy[i] = py[i];
        const speed = Math.abs(px[i] - ox[i]);
        const nearHand = pinned >= 0 && Math.abs(i - pinned) < 5;
        if (speed < this.cell * 0.02 + tired * quiet && !nearHand) {
          if (++still[i] > 14) this.settle(i);
        } else still[i] = 0;
      } else if (!idle && !hand && Math.hypot(px[i] - ox[i], py[i] - oy[i]) < quiet) {
        // Hanging between other loops, or from the fabric, without moving.
        if (++still[i] > 60) still[i] = 255;
      } else still[i] = 0;
    }
  }

  link(a, b, pinA, pinB) {
    const { px, py, still, seg } = this;
    const dx = px[b] - px[a], dy = py[b] - py[a];
    const d = Math.hypot(dx, dy) || 1e-6;
    const stretch = d - seg;
    if (still[a] === 255 && still[b] === 255) return;
    if (stretch > seg * 0.7) {
      if (still[a] === 255) this.wake(a);
      if (still[b] === 255) this.wake(b);
    }
    const fa = still[a] === 255 || a === pinA || a === pinB ? 0 : 1;
    const fb = still[b] === 255 || b === pinA || b === pinB ? 0 : 1;
    if (!(fa + fb)) return;
    // Yarn resists stretching, but folds up easily.
    const k = (stretch > 0 ? 1 : 0.12) * stretch / d / (fa + fb);
    px[a] += dx * k * fa;
    py[a] += dy * k * fa;
    px[b] -= dx * k * fb;
    py[b] -= dy * k * fb;
  }

  /** Yarn does not fold flat on itself: keep every second node a little apart. */
  spread(a, b, pinned) {
    const { px, py, still, seg } = this;
    if (a < 0 || still[a] === 255 || still[b] === 255 || a === pinned || b === pinned) return;
    const dx = px[b] - px[a], dy = py[b] - py[a];
    const d = Math.hypot(dx, dy) || 1e-6, least = seg * 1.55;
    if (d >= least) return;
    const k = ((d - least) / d) * 0.16;
    px[a] += dx * k;
    py[a] += dy * k;
    px[b] -= dx * k;
    py[b] -= dy * k;
  }

  /** True when nothing on screen would change. */
  get asleep() {
    if (this.hand || this.mode === 'knit') return false;
    if (this.undone < 1) return this.rest > 5;
    // Stay awake long enough to be knitted back in, see KnitImg.follow().
    if (this.mode === 'loose' && this.attached && this.rest < PATIENCE + 0.3) return false;
    for (let i = this.n - (this.attached ? 2 : 1); i >= 0; i--) if (this.still[i] !== 255) return false;
    return true;
  }

  // ---- drawing

  sheet(i) {
    this.sheets ||= [];
    return (this.sheets[i] ||= sheet(this.grid.palette[i], this.w));
  }

  /** Canvas size in device pixels, with room for the edges. */
  get canvasSize() {
    return { width: this.w * (this.cols + 2), height: this.h * (this.rows + 4), padX: this.w, padY: this.h * 2 };
  }

  /**
   * Draw the fabric in device pixels with the first stitch at (padX, padY).
   * Only the rows near the working edge move, so the rest is left alone unless
   * `all` is set.
   */
  drawFabric(ctx, all = false) {
    const { width, height, padX, padY } = this.canvasSize;
    const { w, h, cols, rows } = this;
    const row = Math.min(Math.floor(this.undone / cols), rows);
    const seam = Math.min(row + 7, rows);
    const from = all ? rows : Math.max(seam, this.drawnFrom);
    const bottom = from >= rows ? height : padY + from * h;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, width, bottom);
    ctx.clip();
    ctx.clearRect(0, 0, width, bottom);
    this.drawnFrom = seam;
    if (this.undone < this.total) {
      const e = this.exit();
      const ex = e.col, ey = e.row, k = this.scale;
      const tx = this.tug.x * k, ty = this.tug.y * k;
      const end = Math.min(rows, from + 2);
      if (end === rows) {
        for (let c = 0; c < cols; c++) {
          if (!isUndone(rows - 1, c, this.undone, cols)) this.stamp(ctx, 'cast', rows - 1, c, padX + c * w, padY + (rows - 1) * h + Math.round(h * 0.72), 1);
        }
      }
      for (let r = end - 1; r >= row; r--) {
        for (let c = 0; c < cols; c++) {
          if (isUndone(r, c, this.undone, cols)) continue;
          let x = padX + c * w, y = padY + r * h;
          const dx = c - ex, dy = (r - ey) * RATIO;
          const q = (dx * dx) / 14 + (dy * dy) / 3.2;
          if (q < 6) {
            const f = Math.exp(-q);
            x += tx * f;
            y += ty * f;
          }
          const open = r > 0 && isUndone(r - 1, c, this.undone, cols);
          this.stamp(ctx, open ? 'loop' : 'knit', r, c, x, y);
        }
      }
      if (row === 0) {
        for (let c = 0; c < cols; c++) {
          if (!isUndone(0, c, this.undone, cols)) this.stamp(ctx, 'chain', 0, c, padX + c * w, padY - Math.round(h * 0.66), 0);
        }
      }
    }
    ctx.restore();
  }

  stamp(ctx, kind, r, c, x, y, shade) {
    const s = this.sheet(this.grid.cells[r * this.cols + c]);
    const pick = hash(r, c);
    const column = COLUMN[kind] + Math.floor(pick * (kind === 'knit' ? VARIANTS : 2));
    if (shade === undefined) {
      const edge = Math.min(c, this.cols - 1 - c);
      const wave = Math.sin(c * 0.21 + r * 0.05) + Math.sin(r * 0.17 - c * 0.07 + 2);
      shade = clamp(Math.round((edge < 1 ? 1.6 : edge < 2 ? 0.7 : 0) + wave * 0.45 + hash(c, r + 99) * 0.9), 0, SHADES - 1);
    }
    const o = (s.size - this.w) / 2;
    ctx.drawImage(s.canvas, column * s.size, shade * s.size, s.size, s.size, x - o, y + this.h / 2 - s.size / 2, s.size, s.size);
  }

  /** Draw the yarn in CSS pixels. */
  drawYarn(ctx) {
    const { n, colour, thick } = this;
    if (n < 2) return;
    const pts = this.crimp();
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const chunk = 36;
    for (let a = 0; a < n - 1; a += chunk) {
      const b = Math.min(n - 1, a + chunk);
      ctx.strokeStyle = 'rgba(28,16,10,.26)';
      ctx.lineWidth = thick * 1.35;
      ctx.setLineDash([]);
      ctx.beginPath();
      trace(ctx, pts, a, b, thick * 0.25, thick * 0.5);
      ctx.stroke();
      const runs = new Map();
      for (let i = a; i < b;) {
        let j = i;
        while (j < b && colour[j] === colour[i]) j++;
        if (!runs.has(colour[i])) runs.set(colour[i], []);
        runs.get(colour[i]).push([i, j]);
        i = j;
      }
      for (const pass of [0, 1, 2, 3]) {
        for (const [c, list] of runs) {
          const s = this.sheet(c);
          ctx.beginPath();
          const off = pass === 0 ? 0 : pass === 1 ? -thick * 0.05 : -thick * 0.13;
          for (const [i, j] of list) trace(ctx, pts, i, j, off, off);
          ctx.strokeStyle = pass === 0 ? s.dark : pass === 1 ? s.mid : pass === 2 ? s.base : s.lit;
          ctx.lineWidth = thick * [1.08, 0.86, 0.56, 0.26][pass];
          // The dashes are the plies catching the light.
          ctx.setLineDash(pass === 2 ? [thick * 0.42, thick * 0.5] : pass === 3 ? [thick * 0.16, thick * 0.76] : []);
          ctx.lineDashOffset = pass === 3 ? -thick * 0.1 : 0;
          ctx.stroke();
        }
      }
    }
    ctx.restore();
  }

  /** Yarn that has been knitted keeps its waves until it is pulled straight. */
  crimp() {
    const { px, py, n, thick, seg } = this;
    const out = (this.wave ||= []);
    out.length = 0;
    for (let i = 0; i < n - 1; i++) {
      const dx = px[i + 1] - px[i], dy = py[i + 1] - py[i];
      const d = Math.hypot(dx, dy) || 1e-6;
      const slack = clamp(1.15 - (d / seg - 0.85) * 1.6, 0.35, 1.15);
      const fresh = this.hand && i >= this.grip ? 0.55 : 1;
      const a = thick * 0.62 * slack * fresh * (i < 3 ? i / 3 : 1);
      const ux = -dy / d, uy = dx / d;
      out.push(
        px[i] + dx * 0.25 + ux * a, py[i] + dy * 0.25 + uy * a,
        px[i] + dx * 0.75 - ux * a, py[i] + dy * 0.75 - uy * a,
      );
    }
    return out;
  }
}

/** Draw a whole piece, undamaged, onto a new canvas. `cell` is in device pixels. */
export function render(grid, cell = 16) {
  const piece = new Knit(grid, { cell, scale: 1 });
  const { width, height } = piece.canvasSize;
  const canvas = makeCanvas(width, height);
  piece.drawFabric(canvas.getContext('2d'), true);
  return canvas;
}

/**
 * A piece on its own stage, for pictures and clips. Call step(dt) until it returns
 * false; `canvas` holds the current frame.
 */
export function film(grid, { width = 1080, height = 1080, seconds = 6, background = '#efe6d6', under = '', margin = 0.14 } = {}) {
  const canvas = makeCanvas(width, height), ctx = canvas.getContext('2d', { alpha: false });
  const room = Math.min(width, height) * margin;
  const cell = Math.min((width - room * 2) / grid.cols, (height - room * 2.1) / (grid.rows * RATIO));
  const w = cell * grid.cols, h = cell * grid.rows * RATIO;
  const x = (width - w) / 2, y = room * 0.9 + Math.max(0, (height - room * 2.1 - h) / 2);
  const piece = new Knit(grid, { cell, x, y, floor: height - 2, left: 0, right: width, scale: 1 });
  const { width: fw, height: fh } = piece.canvasSize;
  const fabric = makeCanvas(fw, fh), fx = fabric.getContext('2d');
  piece.drawFabric(fx, true);
  let time = 0, pulled = false;
  const draw = () => {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, width, height);
    if (under) {
      const lines = wrap(under, 24), longest = Math.max(6, ...lines.map((l) => l.length));
      const size = Math.min(h * 0.3, (w / longest) * 1.5, (h * 0.85) / (lines.length * 1.25));
      ctx.fillStyle = '#2b211a';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `700 ${size}px Georgia, serif`;
      lines.forEach((line, i) => ctx.fillText(line, width / 2, y + h / 2 + (i - (lines.length - 1) / 2) * size * 1.25, w * 0.92));
    }
    const top = Math.ceil(piece.undone / piece.cols) * cell * RATIO;
    if (top < h) {
      ctx.save();
      ctx.shadowColor = 'rgba(44,24,10,.38)';
      ctx.shadowBlur = cell * 2.4;
      ctx.shadowOffsetY = cell * 0.8;
      ctx.fillStyle = grid.palette[0];
      ctx.fillRect(x + 2, y + top + 2, w - 4, h - top - 4);
      ctx.restore();
    }
    ctx.drawImage(fabric, x - cell, y - 2 * cell * RATIO, (grid.cols + 2) * cell, (grid.rows + 4) * cell * RATIO);
    piece.drawYarn(ctx);
  };
  draw();
  return {
    canvas, piece,
    step(dt) {
      time += dt;
      if (time > 0.7 && !pulled) { pulled = true; piece.pull(seconds); }
      piece.step(dt);
      piece.drawFabric(fx);
      draw();
      return time < seconds + 3.2;
    },
  };
}

/** Record the unravelling as a video blob, in real time. */
export function clip(grid, options = {}) {
  const type = ['video/mp4;codecs=avc1.640028', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find((t) => globalThis.MediaRecorder?.isTypeSupported(t));
  if (!type) return Promise.reject(new Error('This browser cannot record video.'));
  const reel = film(grid, options);
  const recorder = new MediaRecorder(reel.canvas.captureStream(60), { mimeType: type, videoBitsPerSecond: 12e6 });
  const parts = [];
  recorder.ondataavailable = (e) => parts.push(e.data);
  return new Promise((ok, no) => {
    recorder.onstop = () => ok(new Blob(parts, { type: type.split(';')[0] }));
    recorder.onerror = (e) => no(e.error);
    recorder.start();
    let last = 0;
    const tick = (now) => {
      const more = reel.step(last ? Math.min((now - last) / 1000, 0.05) : 0);
      last = now;
      options.onprogress?.(reel.piece.progress);
      if (more) requestAnimationFrame(tick);
      else recorder.stop();
    };
    requestAnimationFrame(tick);
  });
}

/** Smooth line through the crimped points of nodes a to b. */
function trace(ctx, pts, a, b, ox, oy) {
  const last = pts.length / 2 - 1;
  const from = Math.max(0, a * 2 - 1), to = Math.min(last, b * 2);
  const mid = (i) => [(pts[i * 2] + pts[i * 2 + 2]) / 2 + ox, (pts[i * 2 + 1] + pts[i * 2 + 3]) / 2 + oy];
  if (from >= to) return;
  const [sx, sy] = from === 0 ? [pts[0] + ox, pts[1] + oy] : mid(from);
  ctx.moveTo(sx, sy);
  for (let i = from + 1; i < to; i++) {
    const [mx, my] = mid(i);
    ctx.quadraticCurveTo(pts[i * 2] + ox, pts[i * 2 + 1] + oy, mx, my);
  }
  if (to === last) ctx.lineTo(pts[to * 2] + ox, pts[to * 2 + 1] + oy);
}

// ---------------------------------------------------------------- words

/*
 * Capitals, seven rows of five stitches. Each character is one row in base 32,
 * so 'e' is 01110 and 'h' is 10001.
 */
const GLYPHS = {
  A: 'ehhvhhh', B: 'uhhuhhu', C: 'ehggghe', D: 'uhhhhhu', E: 'vgguggv', F: 'vgguggg', G: 'ehgnhhf',
  H: 'hhhvhhh', I: 'e44444e', J: '72222ic', K: 'hikokih', L: 'ggggggv', M: 'hrllhhh', N: 'hhpljhh',
  O: 'ehhhhhe', P: 'uhhuggg', Q: 'ehhhlid', R: 'uhhukih', S: 'fgge11u', T: 'v444444', U: 'hhhhhhe',
  V: 'hhhhha4', W: 'hhhllla', X: 'hha4ahh', Y: 'hhha444', Z: 'v1248gv',
  0: 'ehjlphe', 1: '4c4444e', 2: 'eh1248v', 3: 'v2421he', 4: '26aiv22', 5: 'vgu11he', 6: '68guhhe',
  7: 'v124888', 8: 'ehhehhe', 9: 'ehhf12c',
  '!': '4444004', '?': 'eh12404', '.': '00000cc', ',': '0000c48', ':': '0cc0cc0', ';': '0cc0c48',
  '-': '000e000', '+': '044v440', '=': '00v0v00', '/': '01248g0', '\\': '0g84210', '(': '2488842',
  ')': '8422248', '[': 'e88888e', ']': 'e22222e', '{': '2448442', '}': '8442448', '<': '248g842',
  '>': '8421248', "'": '4480000', '"': 'aaa0000', '#': 'aavavaa', '&': 'cik8lid', '@': 'eh1dlle',
  '*': '04lel40', _: '000000v', '%': 'op248j3', $: '4fke5u4', '♥': '0avve40', '~': '008l200', '^': '4ah0000',
  ' ': '0000000',
};
const MARKS = { '\u0308': 'a', '\u0301': '2', '\u0300': '8', '\u0302': '4', '\u0303': 'e', '\u030a': '4', '\u030c': 'a' };
const PLAIN = { '’': "'", '‘': "'", '“': '"', '”': '"', '«': '"', '»': '"', '–': '-', '—': '-', '…': '...', '❤': '♥', '\ufe0f': '', Ø: 'O', Æ: 'AE', Œ: 'OE' };

/** Letters with their accents, or null if the built-in alphabet lacks one. */
function spell(text) {
  const out = [];
  const plain = [...text.toUpperCase()].map((c) => PLAIN[c] ?? c).join('');
  for (const c of plain.normalize('NFD')) {
    if (MARKS[c] && out.length) out[out.length - 1].mark = MARKS[c];
    else if (GLYPHS[c]) out.push({ glyph: GLYPHS[c] });
    else return null;
  }
  return out;
}

function wrap(text, most) {
  const lines = [];
  for (const part of text.split('\n')) {
    let line = '';
    for (let word of part.trim().split(/\s+/)) {
      while ([...word].length > most) {
        if (line) { lines.push(line); line = ''; }
        lines.push([...word].slice(0, most).join(''));
        word = [...word].slice(most).join('');
      }
      if (line && [...line, ...word].length + 1 > most) { lines.push(line); line = word; }
      else line = line ? line + ' ' + word : word;
    }
    lines.push(line);
  }
  return lines;
}

/** Bands for the top of a jumper. '.' is the ground, a and b are the two accents. */
const BANDS = [
  ['aaaa', '....', 'a...', 'aa.a', '.aaa', '..a.', '....', 'bbbb'],
  ['............', '.b.........b', '..b..b..b...', 'b..bb.bb..b.', '.bb..b..bb..', '..bb.b.bb...', 'b...bbb...b.', '.bbbb.bbbb..', 'b...bbb...b.', '..bb.b.bb...', '.bb..b..bb..', 'b..bb.bb..b.', '..b..b..b...', '.b.........b'],
  ['....', 'aaaa', '....', '.b.b', 'b.b.', '....', 'aaaa'],
];

/**
 * Words as a grid of stitches, framed by pattern bands like a winter jumper.
 * Returns null if the text needs letters outside the built-in alphabet.
 */
export function textGrid(text, { palette = ['#9c2f2f', '#f5ecd9', '#e3b04b'], most = 11, bands = true } = {}) {
  const lines = wrap(text.trim() || ' ', most).map(spell);
  if (lines.some((l) => !l)) return null;
  const inner = Math.max(...lines.map((l) => l.length * 6 - 1), 29);
  const cols = Math.ceil((inner + 12) / 12) * 12 + 1;
  const rows = [];
  const blank = () => new Uint8Array(cols);
  const band = (pattern) => {
    for (const row of pattern) rows.push(Uint8Array.from({ length: cols }, (_, c) => '.ab'.indexOf(row[c % row.length])));
  };
  rows.push(blank(), blank());
  if (bands) { band(BANDS[0]); band(BANDS[1]); band(BANDS[2]); }
  rows.push(blank(), blank());
  for (const line of lines) {
    const block = Array.from({ length: 14 }, blank);
    const start = Math.floor((cols - (line.length * 6 - 1)) / 2);
    line.forEach(({ glyph, mark }, n) => {
      const put = (bits, r) => {
        for (let i = 0; i < 5; i++) if ((parseInt(bits, 32) >> (4 - i)) & 1) block[r][start + n * 6 + i] = 1;
      };
      if (mark) put(mark, 1);
      // Stitches are wide, so two rows are knitted twice to keep the letters upright.
      [0, 1, 1, 2, 3, 4, 5, 5, 6].forEach((from, to) => put(glyph[from], to + 3));
    });
    rows.push(...block);
  }
  rows.push(blank(), blank());
  if (bands) {
    band([...BANDS[2]].reverse());
    band([...BANDS[0]].reverse());
  }
  rows.push(blank(), blank());
  const cells = new Uint8Array(cols * rows.length);
  rows.forEach((row, r) => cells.set(row, r * cols));
  return { cols, rows: rows.length, palette: [...palette], cells };
}

// ---------------------------------------------------------------- a chart to knit from

const escapeXml = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Stitches per colour, finished size at the standard gauge, and the longest float. */
export function measure(grid) {
  const { cols, rows, cells, palette } = grid;
  const counts = palette.map(() => 0);
  for (const c of cells) counts[c]++;
  let float = 0;
  for (let r = 0; r < rows; r++) {
    const last = new Map();
    for (let c = 0; c < cols; c++) {
      const y = cells[r * cols + c];
      if (last.has(y)) float = Math.max(float, c - last.get(y) - 1);
      last.set(y, c);
    }
  }
  return { counts, width: (cols / 22) * 10, height: (rows / 30) * 10, float };
}

/** A printable knitting chart as an SVG string. */
export function chart(grid, { title = 'Knitting chart' } = {}) {
  const { cols, rows, cells } = grid, palette = grid.palette.map(escapeXml);
  const { counts, width, height, float } = measure(grid);
  const W = 12, R = W * RATIO, left = 30, top = 64;
  const gridW = cols * W, gridH = rows * R;
  const keyTop = top + gridH + 46;
  const perLine = Math.max(1, Math.floor(gridW / 190));
  const full = { w: Math.max(gridW, 430) + left * 2 + 8, h: keyTop + Math.ceil(palette.length / perLine) * 26 + 66 };
  const symbols = '·×○△□◆+▽●/▲■◇\\▼=★#☆%&@$?';
  const parts = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols;) {
      let e = c;
      const y = cells[r * cols + c];
      while (e < cols && cells[r * cols + e] === y) e++;
      parts.push(`<rect x="${left + c * W}" y="${(top + r * R).toFixed(2)}" width="${(e - c) * W}" height="${R.toFixed(2)}" fill="${palette[y]}"/>`);
      c = e;
    }
  }
  const ink = palette.map((p) => (toLab(...fromHex(p))[0] > 0.6 ? '#000' : '#fff'));
  const marks = palette.map(() => []);
  cells.forEach((y, i) => marks[y].push(`<use href="#s${y}" x="${left + (i % cols) * W + W / 2}" y="${(top + Math.floor(i / cols) * R + R * 0.5).toFixed(2)}"/>`));
  const symbol = (i) => `<symbol id="s${i}" overflow="visible"><text text-anchor="middle" dy="2.4" font-size="7" fill="${ink[i]}" fill-opacity=".55">${escapeXml(symbols[i % symbols.length])}</text></symbol>`;
  const lines = [];
  for (let c = 0; c <= cols; c++) {
    const bold = (cols - c) % 10 === 0;
    lines.push(`<path d="M${left + c * W} ${top}v${gridH}" stroke-opacity="${bold ? 0.75 : 0.22}"/>`);
    if (bold && c < cols) lines.push(`<text x="${left + c * W - W / 2 + W}" y="${top + gridH + 13}" text-anchor="middle" stroke="none">${cols - c}</text>`);
  }
  for (let r = 0; r <= rows; r++) {
    lines.push(`<path d="M${left} ${(top + r * R).toFixed(2)}h${gridW}" stroke-opacity="${(rows - r) % 10 === 0 ? 0.75 : 0.22}"/>`);
  }
  for (let n = 1; n <= rows; n++) {
    const y = (top + (rows - n) * R + R * 0.78).toFixed(2);
    // Right-side rows are read from the right, wrong-side rows from the left.
    if (n % 2) lines.push(`<text x="${left + gridW + 4}" y="${y}" font-size="7" stroke="none">${n}</text>`);
    else lines.push(`<text x="${left - 4}" y="${y}" font-size="7" text-anchor="end" stroke="none">${n}</text>`);
  }
  const key = palette.map((p, i) => {
    const x = left + (i % perLine) * 190, y = keyTop + Math.floor(i / perLine) * 26;
    return `<rect x="${x}" y="${y}" width="22" height="16" fill="${p}" stroke="#333"/><text x="${x + 11}" y="${y + 11.5}" text-anchor="middle" font-size="9" fill="${ink[i]}">${escapeXml(symbols[i % symbols.length])}</text><text x="${x + 30}" y="${y + 12}">${p} · ${counts[i]} sts</text>`;
  });
  const notes = [
    `Cast on ${cols} stitches in the colours of row 1. Stocking stitch: knit odd rows (read right to left), purl even rows (left to right).`,
    float > 5 ? `The longest float is ${float} stitches. Catch long floats on the back, or work those areas as intarsia.` : `The longest float is ${float} stitches, short enough for stranded knitting.`,
    'Made by a computer and not test-knitted. Swatch first.',
  ];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${full.w} ${full.h.toFixed(0)}" width="${full.w}" height="${full.h.toFixed(0)}" font-family="system-ui,sans-serif" font-size="11" fill="#222">
<rect width="100%" height="100%" fill="#fff"/>
<defs>${palette.map((_, i) => symbol(i)).join('')}</defs>
<text x="${left}" y="28" font-size="18" font-weight="600">${escapeXml(title)}</text>
<text x="${left}" y="47">${cols} stitches × ${rows} rows · about ${width.toFixed(0)} × ${height.toFixed(0)} cm at 22 stitches and 30 rows to 10 cm</text>
${parts.join('')}
${marks.flat().join('')}
<g stroke="#000" stroke-width=".7" font-size="8">${lines.join('')}</g>
${key.join('\n')}
${notes.map((n, i) => `<text x="${left}" y="${(full.h - 46 + i * 15).toFixed(0)}" font-size="10" fill="#555">${escapeXml(n)}</text>`).join('\n')}
</svg>`;
}

// ---------------------------------------------------------------- on the page

const calm = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** One canvas above the page that holds the yarn of every piece on it. */
const layer = {
  pieces: new Set(),
  running: false,

  add(el) {
    if (!this.canvas) this.open();
    if (!this.canvas.isConnected) document.body.append(this.canvas);
    this.pieces.add(el);
    this.wake();
  },

  remove(el) {
    if (this.held?.el === el) this.held = null;
    this.pieces.delete(el);
    this.clear();
    this.wake();
    if (!this.pieces.size) this.canvas?.remove();
  },

  open() {
    this.canvas = makeCanvas(0, 0);
    this.canvas.setAttribute('aria-hidden', 'true');
    this.canvas.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483000';
    this.ctx = this.canvas.getContext('2d');
    this.fit();
    const on = (type, fn, options) => addEventListener(type, fn, options);
    on('resize', () => { this.fit(); this.wake(); });
    on('scroll', () => {
      if (this.held) this.held.piece.move(this.held.cx + scrollX, this.held.cy + scrollY);
      this.wake();
    }, { passive: true, capture: true });
    new ResizeObserver(() => this.wake()).observe(document.body);
    on('pointerdown', (e) => this.down(e), { capture: true });
    on('pointermove', (e) => this.moved(e), { passive: true });
    on('pointerup', (e) => this.up(e));
    on('pointercancel', (e) => this.up(e));
    // Scrolling must not start when a finger lands on the yarn.
    on('touchstart', (e) => {
      const t = e.touches[0];
      const hit = e.touches.length === 1 && this.hit(t.clientX, t.clientY, 34);
      if (hit && this.free(e, hit.el)) e.preventDefault();
    }, { passive: false, capture: true });
    // Dragging yarn across a link must not follow the link.
    on('click', (e) => {
      if (this.dragged) { e.preventDefault(); e.stopPropagation(); }
      this.dragged = false;
    }, { capture: true });
  },

  fit() {
    this.scale = Math.min(devicePixelRatio || 1, 2);
    this.width = document.documentElement.clientWidth;
    this.height = innerHeight;
    this.canvas.width = Math.round(this.width * this.scale);
    this.canvas.height = Math.round(this.height * this.scale);
    this.canvas.style.width = this.width + 'px';
    this.canvas.style.height = this.height + 'px';
    this.dirty = null;
  },

  /** Links and buttons win over yarn that lies on them, unless the piece is inside one. */
  free(e, el) {
    const control = e.composedPath()[0].closest?.('a,button,input,select,textarea,label,summary');
    return !control || control.contains(el);
  },

  /** Hidden pieces have no yarn, and neither do untouched ones outside the window. */
  shown(el) {
    const { piece } = el;
    return Boolean(piece && el.clientWidth && (el.visible !== false || piece.undone > 0 || piece.hand));
  },

  hit(x, y, reach) {
    let best = null, d = reach * reach;
    for (const el of this.pieces) {
      const { piece } = el;
      if (!this.shown(el)) continue;
      const px = x + scrollX, py = y + scrollY;
      const i = piece.near(px, py, reach);
      if (i < 0) continue;
      const e = (piece.px[i] - px) ** 2 + (piece.py[i] - py) ** 2;
      if (e < d) { d = e; best = { el, piece, node: i }; }
    }
    return best;
  },

  down(e) {
    this.dragged = false;
    if (e.button || this.held) return;
    const hit = this.hit(e.clientX, e.clientY, e.pointerType === 'mouse' ? 20 : 34);
    if (!hit || !this.free(e, hit.el)) return;
    e.preventDefault();
    e.stopPropagation();
    this.held = { ...hit, id: e.pointerId, x: e.clientX, y: e.clientY, cx: e.clientX, cy: e.clientY, far: 0 };
    hit.piece.grab(e.clientX + scrollX, e.clientY + scrollY, hit.node);
    this.cursor('grabbing');
    this.wake();
  },

  moved(e) {
    const { held } = this;
    if (held && e.pointerId === held.id) {
      held.far = Math.max(held.far, Math.hypot(e.clientX - held.x, e.clientY - held.y));
      held.cx = e.clientX;
      held.cy = e.clientY;
      held.piece.move(e.clientX + scrollX, e.clientY + scrollY);
    } else if (!held && e.pointerType === 'mouse') {
      const hit = this.hit(e.clientX, e.clientY, 20);
      this.cursor(hit && this.free(e, hit.el) ? 'grab' : '');
    }
  },

  up(e) {
    const { held } = this;
    if (!held || e.pointerId !== held.id) return;
    this.held = null;
    // Only the click that belongs to this drag is swallowed.
    this.dragged = held.far > 5;
    setTimeout(() => { this.dragged = false; });
    // A tap on a finished heap of yarn knits it up again.
    if (!held.piece.attached && held.far <= 5) held.piece.reknit();
    else held.piece.letGo();
    this.cursor('');
    this.wake();
  },

  cursor(name) {
    if (this.pointer === name) return;
    this.pointer = name;
    document.documentElement.style.cursor = name;
  },

  wake() {
    if (this.running || !this.pieces.size) return;
    this.running = true;
    this.last = 0;
    requestAnimationFrame((t) => this.frame(t));
  },

  clear() {
    const { ctx, dirty, scale } = this;
    if (!ctx) return;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    if (dirty) ctx.clearRect(dirty[0], dirty[1], dirty[2] - dirty[0], dirty[3] - dirty[1]);
    this.dirty = null;
  },

  frame(now) {
    const dt = this.last ? Math.min((now - this.last) / 1000, 0.05) : 1 / 60;
    this.last = now;
    this.clear();
    const { ctx } = this;
    let busy = false;
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    for (const el of this.pieces) {
      const { piece } = el;
      if (!piece) continue;
      piece.calm = calm();
      if (el.clientWidth) el.follow();
      if (!piece.asleep) { busy = true; piece.step(dt); }
      el.paint();
      if (!this.shown(el)) continue;
      if (el.piece !== piece) continue;
      const pad = piece.cell * 2;
      for (let i = 0; i < piece.n; i++) {
        const x = piece.px[i] - scrollX, y = piece.py[i] - scrollY;
        if (x - pad < box[0]) box[0] = x - pad;
        if (y - pad < box[1]) box[1] = y - pad;
        if (x + pad > box[2]) box[2] = x + pad;
        if (y + pad > box[3]) box[3] = y + pad;
      }
      ctx.save();
      ctx.translate(-scrollX, -scrollY);
      piece.drawYarn(ctx);
      ctx.restore();
    }
    this.dirty = [Math.max(0, box[0]), Math.max(0, box[1]), Math.min(this.width, box[2]), Math.min(this.height, box[3])];
    if (busy) requestAnimationFrame((t) => this.frame(t));
    else this.running = false;
  },
};

const STYLE = `
:host{display:block;position:relative;user-select:none;-webkit-user-select:none}
:host([hidden]){display:none}
.under{position:absolute;inset:0;border-radius:3px;display:grid;place-items:center;overflow:hidden;visibility:hidden}
.under.on{visibility:visible}
.under.open{user-select:text;-webkit-user-select:text}
.under.plain{position:static}
.shade{position:absolute;inset:0;border-radius:3px;box-shadow:0 .5em 1.6em rgba(44,24,10,.3),0 .1em .3em rgba(44,24,10,.28);pointer-events:none}
canvas{position:absolute;display:block;pointer-events:none}
canvas[hidden]{display:none}
button{position:absolute;right:.6em;top:.6em;font:600 14px/1 system-ui,sans-serif;padding:.7em 1em;border:0;border-radius:2em;background:#221a14;color:#fff;opacity:0;pointer-events:none}
button:focus-visible{opacity:1;pointer-events:auto;outline:3px solid #fff;outline-offset:-5px}
img{display:block;width:100%}
`;

const Base = globalThis.HTMLElement ?? class {};

/**
 * <knit-img src="cat.png" alt="A cat"></knit-img>
 * <knit-img text="Happy birthday">whatever is hidden underneath</knit-img>
 *
 * Events: `unravel` (detail.progress from 0 to 1), `unravelled`, `knitted`, `ready`, `error`.
 */
export class KnitImg extends Base {
  static observedAttributes = ['src', 'text', 'stitches', 'colors', 'ground', 'palette', 'alt'];

  constructor() {
    super();
    const root = this.attachShadow({ mode: 'open' });
    root.innerHTML = `<div class="under" inert><slot></slot></div><div class="shade" hidden></div><canvas role="img"></canvas><button type="button" hidden></button>`;
    this.dress();
    [this.under, this.shade, this.canvas, this.button] = ['.under', '.shade', 'canvas', 'button'].map((q) => root.querySelector(q));
    this.ctx = this.canvas.getContext('2d');
    this.button.addEventListener('click', () => this.toggle());
    this.addEventListener('pointerdown', () => { if (!calm()) { this.piece?.nudge(3); layer.wake(); } });
  }

  /** A constructed style sheet also works where a Content Security Policy forbids <style>. */
  dress() {
    const root = this.shadowRoot, Sheet = (this.ownerDocument.defaultView ?? globalThis).CSSStyleSheet;
    if (root.adoptedStyleSheets && Sheet?.prototype.replaceSync) {
      const sheet = new Sheet();
      sheet.replaceSync(STYLE);
      root.adoptedStyleSheets = [sheet];
    } else if (!root.querySelector('style')) {
      root.prepend(Object.assign(this.ownerDocument.createElement('style'), { textContent: STYLE }));
    }
  }

  // A constructed sheet does not move along to another document.
  adoptedCallback() { this.dress(); }

  connectedCallback() {
    this.sizes = new ResizeObserver(() => this.fit());
    this.sizes.observe(this);
    this.seen = new IntersectionObserver(([e]) => {
      this.visible = e.isIntersecting;
      if (e.isIntersecting && !calm()) this.piece?.nudge(2);
      layer.wake();
    });
    this.seen.observe(this);
    this.hint = setInterval(() => {
      if (this.visible && this.piece?.mode === 'idle' && !calm() && !document.hidden) { this.piece.nudge(1.6); layer.wake(); }
    }, 7000);
    if (this.grid) this.cast(this.grid);
    else this.load();
  }

  disconnectedCallback() {
    this.sizes?.disconnect();
    this.seen?.disconnect();
    clearInterval(this.hint);
    layer.remove(this);
    this.settled?.();
  }

  attributeChangedCallback(name, before, after) {
    if (before === after) return;
    if (!this.isConnected || !this.sizes) {
      // connectedCallback() loads it later.
      if (name !== 'alt') this.grid = null;
      return;
    }
    if (name === 'alt') this.label();
    else if (!this.queued) {
      this.queued = true;
      queueMicrotask(() => { this.queued = false; this.load(); });
    }
  }

  /** How much is undone, from 0 to 1. */
  get progress() { return this.piece?.progress ?? 0; }

  async load() {
    const turn = (this.turn = (this.turn || 0) + 1);
    const text = this.getAttribute('text'), src = this.getAttribute('src');
    const number = (name, fallback, lo, hi) => clamp(parseInt(this.getAttribute(name), 10) || fallback, lo, hi);
    const colors = number('colors', 8, 1, 24);
    const ground = hexOf(this.getAttribute('ground'), '#f3ead8');
    try {
      let grid = null;
      if (text !== null) {
        const palette = this.getAttribute('palette')?.split(',').map((c, i) => hexOf(c, ['#9c2f2f', '#f5ecd9', '#e3b04b'][i]));
        grid = textGrid(text, palette?.length === 3 ? { palette } : {})
          ?? pixels(words(text, palette), number('stitches', 96, 12, 240), 3, ground);
      } else if (src) {
        const image = new Image();
        image.crossOrigin = 'anonymous';
        image.src = src;
        await image.decode();
        grid = pixels(image, number('stitches', 72, 12, 240), colors, ground);
      }
      if (turn === this.turn && grid) this.cast(grid);
    } catch (error) {
      if (turn !== this.turn) return;
      // Without readable pixels there is nothing to knit, so show the plain picture.
      this.piece = this.grid = null;
      layer.remove(this);
      this.settled?.();
      this.plain?.remove();
      this.plain = new Image();
      this.plain.src = src;
      this.plain.alt = this.getAttribute('alt') || '';
      // Whatever was to be covered goes below it: without stitches to pull, it must not stay hidden.
      this.shadowRoot.insertBefore(this.plain, this.under);
      this.style.aspectRatio = '';
      this.under.inert = false;
      this.under.classList.add('on', 'open', 'plain');
      this.canvas.hidden = this.shade.hidden = this.button.hidden = true;
      this.dispatchEvent(new CustomEvent('error', { detail: error }));
    }
  }

  /** Show a grid made by toGrid() or textGrid(). */
  cast(grid) {
    this.turn = (this.turn || 0) + 1;
    this.grid = grid;
    this.piece = null;
    this.plain?.remove();
    this.canvas.hidden = false;
    this.settled?.();
    this.style.aspectRatio = `${grid.cols + 2} / ${grid.rows * RATIO}`;
    this.button.hidden = false;
    this.shade.hidden = false;
    this.shade.style.top = '';
    // Stitches have fine gaps. Without yarn colour behind them, hidden content shows through.
    this.shade.style.background = grid.palette[0];
    this.under.classList.remove('plain');
    this.under.classList.add('on');
    this.reveal(false);
    this.label();
    if (!this.isConnected) return;
    this.fit();
    layer.add(this);
    // Later, so that scripts further down the page can still listen for it.
    setTimeout(() => this.dispatchEvent(new CustomEvent('ready')));
  }

  label() {
    const name = this.getAttribute('alt') || this.getAttribute('text') || 'a knitted picture';
    this.canvas.setAttribute('aria-label', name);
    this.canvas.setAttribute('aria-hidden', Boolean(this.open) || (this.getAttribute('alt') === '' && !this.hasAttribute('text')));
    this.button.textContent = this.open ? 'Knit it again' : 'Pull the thread';
  }

  /** Page position and size of the fabric. The element keeps one stitch free on either side for the edges. */
  spot() {
    const r = this.getBoundingClientRect();
    const cell = (r.width || this.clientWidth) / (this.grid.cols + 2);
    return { x: r.left + scrollX + cell, y: r.top + scrollY, cell };
  }

  fit() {
    if (!this.grid || !this.isConnected || !this.clientWidth) return layer.wake();
    const spot = this.spot();
    const scale = Math.min(devicePixelRatio || 1, 2);
    const world = { ...spot, scale, left: 0, right: document.documentElement.clientWidth };
    if (this.piece) this.piece.place(world);
    else {
      this.piece = new Knit(this.grid, { ...world, floor: this.ground(spot) });
      this.piece.calm = calm();
      // Let the loose end hang still from the first picture on.
      if (this.piece.calm) for (let i = 0; i < 700; i++) this.piece.tick(STEP);
    }
    const { width, height } = this.piece.canvasSize;
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    const { cols, rows } = this.piece;
    Object.assign(this.canvas.style, { left: 0, width: '100%', top: `${-200 / rows}%`, height: `${(1 + 4 / rows) * 100}%` });
    for (const part of [this.under, this.shade]) part.style.left = part.style.right = `${100 / (cols + 2)}%`;
    this.piece.drawFabric(this.ctx, true);
    this.painted = this.piece.undone;
    layer.wake();
  }

  /** Yarn lands on the bottom of the window, or of the page if that comes first. */
  ground(spot) {
    const page = Math.max(document.documentElement.scrollHeight, spot.y + this.clientHeight), fold = scrollY + innerHeight;
    if (spot.y > fold) return page;
    // Until somebody pulls, the loose end may hang past the bottom of the window.
    return Math.min(page, this.piece?.hand ? fold : Math.max(fold, spot.y + spot.cell * 20));
  }

  /** Keep up with layout changes, and choose the floor while no yarn lies on it. */
  follow() {
    const { piece } = this, spot = this.spot(), right = document.documentElement.clientWidth;
    if (Math.abs(spot.cell - piece.cell) > 0.01) this.fit();
    else if (Math.abs(spot.x - piece.x) > 0.5 || Math.abs(spot.y - piece.y) > 0.5 || right !== piece.right) piece.place({ x: spot.x, y: spot.y, right });
    if (piece.undone < 1) piece.floor = this.ground(spot);
    if (piece.mode === 'loose' && piece.attached && piece.undone > 0 && piece.rest > PATIENCE && !this.hasAttribute('loose')) piece.reknit();
  }

  paint() {
    const { piece } = this, { undone } = piece;
    const moving = undone !== this.painted || Math.hypot(piece.tug.x, piece.tug.y) > 0.05;
    if (moving || this.tugged) piece.drawFabric(this.ctx);
    this.tugged = moving;
    if (undone === this.painted) return;
    this.painted = undone;
    if (undone === 0 || undone >= piece.total) this.settled?.();
    this.shade.style.top = `${(Math.ceil(undone / piece.cols) / piece.rows) * 100}%`;
    this.shade.hidden = undone >= piece.total;
    this.dispatchEvent(new CustomEvent('unravel', { detail: { progress: piece.progress } }));
    if (undone >= piece.total) {
      this.reveal(true);
      this.dispatchEvent(new CustomEvent('unravelled'));
    } else if (this.open) this.reveal(false);
    if (undone === 0) this.dispatchEvent(new CustomEvent('knitted'));
  }

  reveal(open) {
    this.open = open;
    this.under.inert = !open;
    this.under.classList.toggle('open', open);
    this.label();
  }

  toggle() {
    if (this.piece?.auto) this.piece.letGo();
    else if (this.open) this.knit();
    else this.pull();
  }

  /** Resolves once the piece is all off, all back, replaced or removed. `open` tells which. */
  ended() {
    this.end ||= new Promise((ok) => { this.settled = () => { this.end = this.settled = null; ok(); }; });
    return this.end;
  }

  /** Unravel it all without a pointer. Resolves when that is over, also if somebody interrupts it. */
  pull(seconds = 7) {
    const { piece } = this;
    if (!piece) return Promise.resolve();
    if (this.open) {
      if (piece.mode === 'knit') piece.letGo();
      this.settled?.();
      return Promise.resolve();
    }
    const done = this.ended();
    if (calm()) { piece.skip(true); piece.drawFabric(this.ctx, true); } else piece.pull(seconds);
    layer.wake();
    return done;
  }

  /** Knit it up again. Resolves when that is over, also if somebody interrupts it. */
  knit() {
    const { piece } = this;
    if (!piece) return Promise.resolve();
    if (piece.undone === 0) {
      piece.letGo();
      piece.mode = 'idle';
      this.settled?.();
      return Promise.resolve();
    }
    const done = this.ended();
    if (calm()) { piece.skip(false); piece.drawFabric(this.ctx, true); } else piece.reknit();
    layer.wake();
    return done;
  }

  /** The knitting chart as an SVG string. */
  chart(title = this.getAttribute('alt') || this.getAttribute('text') || undefined) {
    return chart(this.grid, { title });
  }

  /** The fabric as a PNG blob. */
  png(cell = 16) {
    return new Promise((ok) => render(this.grid, cell).toBlob(ok, 'image/png'));
  }
}

/** Any CSS colour as #rrggbb. */
function hexOf(value, fallback = '#000000') {
  const ctx = makeCanvas(1, 1).getContext('2d'), c = (value ?? '').trim();
  ctx.fillStyle = fallback;
  ctx.fillStyle = /^(?:[\da-f]{3}){1,2}$/i.test(c) ? '#' + c : c;
  return ctx.fillStyle[0] === '#' ? ctx.fillStyle : fallback;
}

/** Sample a picture or canvas at a few pixels per stitch. */
function pixels(source, cols, colors, ground) {
  const width = source.naturalWidth || source.width || 300, height = source.naturalHeight || source.height || 150;
  const rows = clamp(Math.round((cols * height) / width / RATIO), 4, 400);
  const canvas = makeCanvas(cols * 6, rows * 5);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return toGrid(ctx.getImageData(0, 0, canvas.width, canvas.height), { cols, rows, colors, ground });
}

/** Text in scripts the knitted alphabet does not have, drawn with the system font. */
function words(text, palette) {
  const [back, ink] = palette?.length === 3 ? palette : ['#9c2f2f', '#f5ecd9'];
  const lines = wrap(text.trim(), 8);
  const canvas = makeCanvas(960, 130 * lines.length + 110);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = back;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = ink;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '800 108px system-ui, sans-serif';
  lines.forEach((line, i) => ctx.fillText(line, 480, 120 + i * 130, 880));
  return canvas;
}

/**
 * Replace an <img> on the page with its knitted version, as soon as it has loaded.
 * @param {HTMLImageElement | string} target an image or a selector
 */
export default function stockinette(target, options = {}) {
  const image = typeof target === 'string' ? document.querySelector(target) : target;
  const el = document.createElement('knit-img');
  const swap = () => {
    const from = { src: image.currentSrc || image.src, ...(image.hasAttribute('alt') && { alt: image.alt }), ...options };
    for (const [name, value] of Object.entries(from)) el.setAttribute(name, value);
    if (image.clientWidth) el.style.width = `${image.clientWidth}px`;
    el.style.maxWidth = '100%';
    image.replaceWith(el);
  };
  if (image.complete) swap();
  else for (const type of ['load', 'error']) image.addEventListener(type, swap, { once: true });
  return el;
}

if (globalThis.customElements && !customElements.get('knit-img')) customElements.define('knit-img', KnitImg);
