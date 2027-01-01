import test from 'node:test';
import assert from 'node:assert/strict';
import { Knit, RATIO, chart, isUndone, measure, stitchAt, textGrid, toGrid } from '../stockinette.js';

/** Paint a fake ImageData with a function from pixel to [r, g, b, a]. */
function picture(width, height, paint) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(paint(x, y), (y * width + x) * 4);
  return { data, width, height };
}
const plain = (cols, rows) => ({ cols, rows, palette: ['#336699', '#cc3344'], cells: Uint8Array.from({ length: cols * rows }, (_, i) => (i % 7 ? 0 : 1)) });
const settle = (piece, seconds) => { for (let t = 0; t < seconds; t += 1 / 60) piece.step(1 / 60); };
const sound = (piece) => { for (let i = 0; i < piece.n; i++) assert.ok(Number.isFinite(piece.px[i]) && Number.isFinite(piece.py[i]), `node ${i} is not a number`); };

test('flat colours survive unchanged', () => {
  const g = toGrid(picture(60, 50, (x) => (x < 30 ? [200, 30, 40, 255] : [20, 60, 120, 255])), { cols: 10, rows: 10 });
  assert.deepEqual([...g.palette].sort(), ['#143c78', '#c81e28']);
  assert.equal(g.palette[g.cells[0]], '#c81e28');
  assert.equal(g.palette[g.cells[9]], '#143c78');
});

test('blended edge pixels do not get their own ball of yarn', () => {
  const g = toGrid(picture(120, 100, (x) => (x < 62 ? [240, 220, 40, 255] : x < 64 ? [130, 140, 90, 255] : [20, 60, 140, 255])), { cols: 20, rows: 20, colors: 8 });
  assert.equal(g.palette.length, 2);
});

test('transparent pixels take the ground colour', () => {
  const g = toGrid(picture(20, 20, () => [0, 0, 0, 0]), { cols: 4, rows: 4, ground: '#ff8800' });
  assert.deepEqual(g.palette, ['#ff8800']);
});

test('never more colours than asked for, and always the same result', () => {
  const noisy = picture(90, 90, (x, y) => [(x * 37) % 256, (y * 91) % 256, (x * y) % 256, 255]);
  for (const colors of [1, 2, 5, 12]) {
    const a = toGrid(noisy, { cols: 30, rows: 30, colors }), b = toGrid(noisy, { cols: 30, rows: 30, colors });
    assert.ok(a.palette.length <= colors);
    assert.deepEqual(a, b);
  }
});

test('a picture smaller than the grid still fills every stitch', () => {
  const g = toGrid(picture(3, 2, () => [10, 200, 10, 255]), { cols: 24, rows: 24 });
  assert.equal(g.cells.length, 576);
  assert.equal(g.palette.length, 1);
});

test('rows come undone back and forth from the top right', () => {
  assert.deepEqual([0, 1, 4, 5, 9, 10].map((k) => stitchAt(k, 5)), [[0, 4], [0, 3], [0, 0], [1, 0], [1, 4], [2, 4]]);
});

test('isUndone agrees with the order of undoing', () => {
  const cols = 7, rows = 5;
  for (let undone = 0; undone <= cols * rows; undone++) {
    const off = new Set(Array.from({ length: undone }, (_, k) => stitchAt(k, cols).join()));
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) assert.equal(isUndone(r, c, undone, cols), off.has(`${r},${c}`));
  }
});

test('words become stitches, with accents and wrapping', () => {
  const g = textGrid('Grüezi mitenand');
  assert.equal(g.cells.length, g.cols * g.rows);
  assert.ok(g.cells.includes(1) && g.cells.includes(2));
  assert.ok(textGrid('one two three four five').rows > textGrid('one').rows);
  assert.ok(textGrid('straße “quoted” — é ñ ♥'));
  assert.ok(textGrid(''));
  assert.ok(textGrid('x'.repeat(60)));
});

test('scripts without built-in letters are left to the system font', () => {
  assert.equal(textGrid('こんにちは'), null);
  assert.equal(textGrid('🧶'), null);
});

test('measure counts stitches and floats', () => {
  const g = { cols: 6, rows: 1, palette: ['#000000', '#ffffff'], cells: Uint8Array.from([1, 0, 0, 0, 0, 1]) };
  const m = measure(g);
  assert.deepEqual(m.counts, [4, 2]);
  assert.equal(m.float, 4);
  assert.ok(Math.abs(measure(plain(22, 30)).width - 10) < 1e-9);
  assert.ok(Math.abs(measure(plain(22, 30)).height - 10) < 1e-9);
});

test('the chart has a mark for every stitch and escapes its title', () => {
  const g = plain(12, 9), svg = chart(g, { title: '<script>"x"&' });
  assert.equal(svg.match(/<use /g).length, 108);
  assert.ok(!svg.includes('<script>'));
});

test('the chart escapes hostile colours', () => {
  const svg = chart({ ...plain(4, 4), palette: ['"/><script>alert(1)</script>', '#ffffff'] });
  assert.ok(!svg.includes('<script>'));
});

test('pulling takes stitches off and never puts them back', () => {
  const piece = new Knit(plain(40, 30), { x: 100, y: 100, floor: 700 });
  piece.grab(piece.px[2], piece.py[2], 2);
  let before = 0;
  for (let i = 0; i < 240; i++) {
    piece.move(560 + Math.sin(i / 9) * 160, 60 + Math.cos(i / 7) * 120);
    piece.step(1 / 60);
    assert.ok(piece.undone >= before);
    before = piece.undone;
  }
  assert.ok(piece.undone > 40, `only ${piece.undone} stitches came off`);
  sound(piece);
});

test('slack yarn takes nothing off', () => {
  const piece = new Knit(plain(40, 30), { x: 100, y: 100, floor: 700 });
  piece.grab(piece.px[2], piece.py[2], 2);
  piece.move(piece.exit().x + 5, piece.exit().y);
  settle(piece, 2);
  assert.equal(piece.undone, 0);
});

test('unravel by itself, then knit everything back', () => {
  const piece = new Knit(plain(50, 40), { x: 50, y: 50, floor: 700 });
  piece.pull(2);
  settle(piece, 4);
  assert.equal(piece.progress, 1);
  assert.equal(piece.attached, false);
  settle(piece, 5);
  sound(piece);
  assert.ok(piece.asleep, 'the heap never comes to rest');
  piece.reknit();
  settle(piece, 15);
  assert.equal(piece.undone, 0);
  assert.equal(piece.mode, 'idle');
  sound(piece);
});

test('a dropped piece stays awake until it can be knitted back', () => {
  const piece = new Knit(plain(40, 30), { x: 100, y: 100, floor: 420 });
  piece.pull(4);
  settle(piece, 2);
  piece.letGo();
  while (piece.rest < 2.3) {
    assert.equal(piece.asleep, false, `asleep after ${piece.rest.toFixed(2)} s`);
    piece.step(1 / 60);
  }
});

test('the loose end comes along when the page moves the piece', () => {
  const piece = new Knit(plain(40, 30), { x: 100, y: 100, floor: 900 });
  settle(piece, 6);
  const before = [piece.px[0], piece.py[0]];
  piece.place({ x: 150, y: 300 });
  assert.ok(Math.abs(piece.px[0] - before[0] - 50) < 0.01 && Math.abs(piece.py[0] - before[1] - 200) < 0.01);
});

test('yarn stays inside the window and above the floor', () => {
  const piece = new Knit(plain(50, 40), { x: 50, y: 50, floor: 600, left: 0, right: 640 });
  piece.pull(2);
  settle(piece, 6);
  for (let i = 0; i < piece.n; i++) assert.ok(piece.px[i] >= 0 && piece.px[i] <= 640 && piece.py[i] <= 601, `node ${i} escaped`);
});

test('yarn does not stretch visibly once it hangs still', () => {
  const piece = new Knit(plain(50, 40), { x: 50, y: 50, floor: 700 });
  settle(piece, 3);
  for (let i = 1; i < piece.n; i++) {
    const d = Math.hypot(piece.px[i] - piece.px[i - 1], piece.py[i] - piece.py[i - 1]);
    assert.ok(d < piece.seg * 1.25, `segment ${i} is ${(d / piece.seg).toFixed(2)} times its length`);
  }
});

test('resizing while yarn lies around keeps everything finite', () => {
  const piece = new Knit(plain(50, 40), { x: 50, y: 50, floor: 700, right: 900 });
  piece.pull(3);
  settle(piece, 2);
  piece.place({ cell: 5, x: 10, y: 30, right: 360, floor: 500 });
  settle(piece, 4);
  sound(piece);
  assert.equal(piece.progress, 1);
});

test('tiny and large grids both work', () => {
  for (const [c, r] of [[1, 1], [2, 1], [240, 300]]) {
    const piece = new Knit(plain(c, r), { cell: 4, floor: 900 });
    piece.pull(1);
    settle(piece, 3);
    assert.equal(piece.progress, 1);
    assert.ok(piece.n < 1800);
    sound(piece);
  }
});

test('a stitch is wider than it is tall', () => assert.ok(RATIO > 0.7 && RATIO < 0.76));
