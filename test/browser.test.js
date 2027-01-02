import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { launch, serve, unavailable } from '../tools/browser.mjs';

const why = unavailable();
const options = { skip: why ? `browser tests: ${why}` : false, timeout: 90000 };
if (why) console.log(`Skipping the browser tests: ${why}.`);

const FIXTURE = `<!doctype html>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="icon" href="data:,">
<script type="module" src="/stockinette.js"></script>
<knit-img text="Boo" style="width:360px;margin:60px"><a href="#found">The butler did it.</a></knit-img>`;

// Bright green behind small pieces: no yarn is green, so any green is a leak.
const COVERED = `<!doctype html>
<meta charset="utf-8">
<link rel="icon" href="data:,">
<script type="module" src="/stockinette.js"></script>
<body style="margin:20px">
${[120, 174, 332].map((w) => `<knit-img text="Boo" style="width:${w}px;margin-bottom:30px"><i style="position:absolute;inset:0;background:#0f0"></i></knit-img>`).join('')}`;

/** Count the green pixels of a PNG. */
const green = async (base64) => {
  const image = new Image();
  image.src = `data:image/png;base64,${base64}`;
  await image.decode();
  const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
  const ctx = canvas.getContext('2d');
  ctx.drawImage(image, 0, 0);
  const { data } = ctx.getImageData(0, 0, image.width, image.height);
  let n = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i + 1] - Math.max(data[i], data[i + 2]) > 12) n++;
  return n;
};

// A strict policy forbids <style> elements, also inside a shadow root.
const STRICT = `<!doctype html>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'self'">
<link rel="icon" href="/cat.svg">
<script type="module" src="/stockinette.js"></script>
<knit-img text="Boo"><a href="#found">The butler did it.</a></knit-img>`;

// One picture is missing, the other comes from a site that does not allow CORS.
const lost = (other) => `<!doctype html>
<meta charset="utf-8">
<link rel="icon" href="data:,">
<script type="module" src="/stockinette.js"></script>
<knit-img id="gone" src="/gone.png" alt="Gone" style="width:300px"><a href="#a">The butler did it.</a></knit-img>
<knit-img id="foreign" src="${other}cat.svg" alt="A cat" style="width:300px"><a href="#b">The gardener did it.</a></knit-img>
<knit-img id="bare" src="${other}cat.svg" alt="A cat" style="width:300px"></knit-img>`;

let server, other, browser;
before(async () => {
  if (why) return;
  other = await serve();
  server = await serve(undefined, { '/fixture.html': FIXTURE, '/covered.html': COVERED, '/strict.html': STRICT, '/lost.html': lost(other.url) });
  browser = await launch();
});
after(async () => {
  await browser?.close();
  await server?.close();
  await other?.close();
});

/** Open a path and wait until the piece matching `selector` has been knitted. */
async function visit(path, selector, view) {
  const page = await browser.page(view);
  await page.goto(server.url + path);
  await page.waitFor((s) => document.querySelector(s)?.piece, selector);
  return page;
}

/** What somebody can see and reach of the first piece on the fixture page. */
const state = () => {
  const el = document.querySelector('knit-img'), under = el.shadowRoot.querySelector('.under'), link = el.querySelector('a');
  const box = link.getBoundingClientRect();
  return {
    open: el.open,
    progress: el.progress,
    inert: under.inert,
    visibility: getComputedStyle(under).visibility,
    reachable: document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) === link,
    button: el.shadowRoot.querySelector('button').textContent,
  };
};

const painted = () => {
  const canvas = document.querySelector('knit-img').canvas;
  const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
  let n = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i]) n++;
  return n / (data.length / 4);
};

test('a piece renders and keeps its content covered', options, async () => {
  const page = await visit('fixture.html', 'knit-img');
  assert.ok((await page.evaluate(painted)) > 0.5, 'the fabric is drawn');
  const seen = await page.evaluate(state);
  assert.deepEqual([seen.open, seen.progress, seen.inert, seen.reachable, seen.button], [false, 0, true, false, 'Pull the thread']);
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('covered content does not show through the fabric', options, async () => {
  const page = await visit('covered.html', 'knit-img', { width: 400, height: 700, reducedMotion: true });
  await page.waitFor(() => [...document.querySelectorAll('knit-img')].every((el) => el.piece));
  const look = async () => page.evaluate(green, (await page.screenshot()).toString('base64'));
  assert.equal(await look(), 0, 'nothing shows while covered');
  await page.evaluate(() => Promise.all([...document.querySelectorAll('knit-img')].map((el) => el.pull())));
  await page.waitFor(() => [...document.querySelectorAll('knit-img')].every((el) => el.open));
  assert.ok((await look()) > 10000, 'and everything once it is open');
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('content stays covered under a strict Content Security Policy', options, async () => {
  const page = await visit('strict.html', 'knit-img');
  const seen = await page.evaluate(state);
  assert.deepEqual([seen.open, seen.inert, seen.reachable], [false, true, false]);
  // Without the style sheet the content would sit beside the fabric instead of under it.
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('knit-img').shadowRoot.querySelector('.under')).position), 'absolute');
  await page.evaluate(() => document.querySelector('knit-img').pull(1));
  await page.waitFor(() => document.querySelector('knit-img').open);
  assert.equal((await page.evaluate(state)).reachable, true);
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('content is shown below a picture that cannot be knitted, and covered again by one that can', options, async () => {
  const page = await browser.page();
  await page.goto(server.url + 'lost.html');
  await page.waitFor(() => [...document.querySelectorAll('knit-img')].every((el) => el.shadowRoot?.querySelector('img')?.complete));
  const look = () => [...document.querySelectorAll('knit-img')].map((el) => {
    const link = el.querySelector('a'), picture = el.shadowRoot.querySelector('img');
    if (!link) return { extra: el.getBoundingClientRect().height - picture.getBoundingClientRect().height };
    link.scrollIntoView();
    const box = link.getBoundingClientRect();
    return {
      reachable: document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) === link,
      below: !picture || box.top >= picture.getBoundingClientRect().bottom,
    };
  });
  const shown = { reachable: true, below: true };
  assert.deepEqual(await page.evaluate(look), [shown, shown, { extra: 0 }]);

  await page.evaluate(() => { document.getElementById('gone').setAttribute('src', '/cat.svg'); });
  await page.waitFor(() => document.getElementById('gone').piece);
  assert.deepEqual((await page.evaluate(look))[0], { reachable: false, below: true });
  await page.close();
});

test('pull() uncovers the content and knit() covers it again', options, async () => {
  const page = await visit('fixture.html', 'knit-img');
  await page.evaluate(() => document.querySelector('knit-img').pull(1));
  await page.waitFor(() => document.querySelector('knit-img').open);
  const open = await page.evaluate(state);
  assert.deepEqual([open.progress, open.inert, open.visibility, open.reachable, open.button], [1, false, 'visible', true, 'Knit it again']);
  assert.equal(await page.evaluate(painted), 0, 'no fabric is left');

  await page.evaluate(() => document.querySelector('knit-img').knit());
  const closed = await page.evaluate(state);
  assert.deepEqual([closed.open, closed.progress, closed.inert, closed.reachable], [false, 0, true, false]);
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('the loose yarn can be pulled with the mouse', options, async () => {
  const page = await visit('fixture.html', 'knit-img');
  const end = await page.evaluate(() => {
    const { piece } = document.querySelector('knit-img');
    return { x: piece.px[0] - scrollX, y: piece.py[0] - scrollY };
  });
  await page.drag(end, { x: end.x + 500, y: end.y + 200 });
  await page.waitFor(() => document.querySelector('knit-img').progress > 0);
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('the keyboard reaches the button and opens the piece', options, async () => {
  const page = await visit('fixture.html', 'knit-img', { reducedMotion: true });
  await page.press('Tab');
  await page.waitFor(() => document.querySelector('knit-img').shadowRoot.activeElement?.tagName === 'BUTTON');
  await page.press('Enter');
  await page.waitFor(() => document.querySelector('knit-img').open);
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('with reduced motion, pull() and knit() jump straight to the end', options, async () => {
  const page = await visit('fixture.html', 'knit-img', { reducedMotion: true });
  const ends = await page.evaluate(async () => {
    const el = document.querySelector('knit-img');
    const start = performance.now();
    await el.pull(60);
    const pulled = el.open;
    await el.knit();
    return { pulled, knitted: el.progress === 0, seconds: (performance.now() - start) / 1000 };
  });
  assert.deepEqual([ends.pulled, ends.knitted], [true, true]);
  assert.ok(ends.seconds < 20, `took ${ends.seconds} s`);
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('a gift link with words shows its message', options, async () => {
  const page = await visit('#say=Hi+there&yarn=teal&under=%3Cb%3EDinner%3C%2Fb%3E', '#gift-piece');
  const gift = await page.evaluate(() => ({
    gift: !document.getElementById('gift').hidden,
    home: document.getElementById('home').hidden,
    text: document.getElementById('gift-piece').getAttribute('text'),
    palette: document.getElementById('gift-piece').getAttribute('palette'),
    under: document.getElementById('gift-under').textContent,
    markup: document.getElementById('gift-under').childElementCount,
  }));
  assert.deepEqual(gift, { gift: true, home: true, text: 'Hi there', palette: '#1d4e57,#f4e6cb,#d9603b', under: '<b>Dinner</b>', markup: 0 });
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('a gift link with a GitHub name still delivers its message when GitHub does not answer', options, async () => {
  // The test browser cannot reach other hosts, so the picture fails to load.
  const page = await visit('#gh=octocat&n=40&k=4&under=Hello', '#gift-piece');
  assert.equal(await page.evaluate(() => document.getElementById('gift-piece').getAttribute('text')), 'Pull me');
  assert.equal(await page.evaluate(() => document.getElementById('gift-under').textContent), 'Hello');
  await page.close();
});

for (const [width, height] of [[390, 844], [1440, 900]]) {
  test(`the demo fits a ${width} px window`, options, async () => {
    const page = await visit('', '#cat', { width, height });
    await page.waitFor(() => [...document.querySelectorAll('knit-img')].every((el) => !el.clientWidth || el.piece));
    // body hides sideways overflow, so look for things that stick out instead.
    const wide = await page.evaluate(() => [...document.querySelectorAll('h1, h2, p, .btn, knit-img, pre, input, .tabs, .yarns')]
      .filter((el) => el.clientWidth && (el.getBoundingClientRect().right > innerWidth + 1 || el.getBoundingClientRect().left < -1))
      .map((el) => `${el.tagName} ${el.id} ${el.className}`));
    assert.deepEqual(wide, []);
    assert.deepEqual(page.errors, []);
    await page.close();
  });
}
