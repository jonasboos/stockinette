/*
 * A small driver for headless Chrome over the DevTools protocol, for tests and
 * screenshots. Needs Node 22 (for the built-in WebSocket) and an installed
 * Chrome or Chromium; set CHROME_PATH if it is somewhere unusual. No packages.
 *
 *   node tools/browser.mjs shot.png [path] [width] [height]
 */
import { spawn } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { delimiter, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));

const NAMES = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'];
const MAC = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

export function findChrome() {
  const paths = (process.env.PATH || '').split(delimiter).flatMap((dir) => NAMES.map((name) => join(dir, name)));
  for (const path of [process.env.CHROME_PATH, ...paths, MAC]) {
    try {
      accessSync(path, constants.X_OK);
      return path;
    } catch { /* try the next one */ }
  }
  return null;
}

/** Why a browser cannot be driven here, or null if it can. */
export function unavailable() {
  if (!globalThis.WebSocket) return 'this Node has no built-in WebSocket (Node 22 or newer has)';
  if (!findChrome()) return 'no Chrome or Chromium found (set CHROME_PATH)';
  return null;
}

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.json': 'application/json',
};

/** Serve a folder on a free local port. `pages` adds made-up paths, as {'/x.html': body}. */
export async function serve(root = ROOT, pages = {}) {
  const base = resolve(root);
  const server = createServer(async (request, response) => {
    try {
      let path = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
      if (path.endsWith('/')) path += 'index.html';
      let body = pages[path];
      if (body === undefined) {
        const file = join(base, path);
        if (!file.startsWith(base + sep)) throw new Error('outside the folder');
        body = await readFile(file);
      }
      response.writeHead(200, { 'content-type': TYPES[extname(path)] || 'application/octet-stream' });
      response.end(body);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  return {
    url: `http://127.0.0.1:${server.address().port}/`,
    close: () => new Promise((ok) => { server.close(ok); server.closeAllConnections(); }),
  };
}

/** Start Chrome. It can reach this machine only, so nothing depends on the network. */
export async function launch() {
  const profile = await mkdtemp(join(tmpdir(), 'stockinette-'));
  const args = [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--mute-audio',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
    '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    // Root and many CI machines cannot use the sandbox. Only local pages are opened.
    ...(process.getuid?.() === 0 || process.env.CI ? ['--no-sandbox'] : []),
    'about:blank',
  ];
  const child = spawn(findChrome(), args, { stdio: ['ignore', 'ignore', 'pipe'] });
  const exited = new Promise((ok) => child.once('close', ok));
  const stop = async () => {
    child.kill('SIGKILL');
    await exited;
    await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  };

  let socket;
  try {
    const address = await new Promise((ok, no) => {
      let log = '';
      const timer = setTimeout(() => no(new Error(`Chrome did not start:\n${log}`)), 30000);
      child.once('error', no);
      child.once('exit', (code) => no(new Error(`Chrome exited with ${code}:\n${log}`)));
      child.stderr.on('data', (data) => {
        log = (log + data).slice(-4000);
        const found = /DevTools listening on (ws:\S+)/.exec(log);
        if (found) { clearTimeout(timer); ok(found[1]); }
      });
    });
    socket = new WebSocket(address);
    await new Promise((ok, no) => {
      socket.addEventListener('open', ok, { once: true });
      socket.addEventListener('error', () => no(new Error('Cannot connect to Chrome')), { once: true });
    });
  } catch (error) {
    await stop();
    throw error;
  }

  let id = 0;
  const waiting = new Map(), sessions = new Map();
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    if (message.id === undefined) return sessions.get(message.sessionId)?.(message);
    const call = waiting.get(message.id);
    waiting.delete(message.id);
    if (message.error) call?.no(new Error(message.error.message));
    else call?.ok(message.result);
  });
  socket.addEventListener('close', () => {
    for (const call of waiting.values()) call.no(new Error('Chrome closed the connection'));
    waiting.clear();
  });
  const send = (method, params = {}, sessionId) => new Promise((ok, no) => {
    waiting.set(++id, { ok, no });
    socket.send(JSON.stringify({ id, method, params, sessionId }));
  });

  return {
    /** Open a tab. Errors and console errors are collected in `page.errors`. */
    async page({ width = 1280, height = 800, reducedMotion = false } = {}) {
      const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
      const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
      const call = (method, params) => send(method, params, sessionId);
      const errors = [];
      sessions.set(sessionId, ({ method, params }) => {
        if (method === 'Runtime.exceptionThrown') errors.push(params.exceptionDetails.exception?.description || params.exceptionDetails.text);
        if (method === 'Runtime.consoleAPICalled' && params.type === 'error') errors.push(params.args.map((a) => a.value ?? a.description).join(' '));
        if (method === 'Log.entryAdded' && params.entry.level === 'error') errors.push(`${params.entry.text} ${params.entry.url || ''}`);
      });
      await call('Runtime.enable');
      await call('Log.enable');
      await call('Page.enable');
      await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: reducedMotion ? 'reduce' : 'no-preference' }] });

      /** Run a function in the page and return what it returns, awaiting promises. */
      async function evaluate(fn, ...args) {
        const { result, exceptionDetails } = await call('Runtime.evaluate', {
          expression: `(${fn})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true,
        });
        if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
        return result.value;
      }

      /** Wait until a function in the page returns something truthy. */
      async function waitFor(fn, ...args) {
        const end = Date.now() + 30000;
        let last;
        while (Date.now() < end) {
          try {
            const value = await evaluate(fn, ...args);
            if (value) return value;
          } catch (error) { last = error; } // the page may still be loading
          await new Promise((ok) => setTimeout(ok, 50));
        }
        throw new Error(`Gave up waiting for ${fn}${last ? `: ${last.message}` : ''}\n${errors.join('\n')}`);
      }

      const mouse = (type, x, y, buttons) => call('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons, clickCount: 1 });

      return {
        errors, evaluate, waitFor,
        async goto(url) {
          // Leave first, so that a change of nothing but the #part loads anew.
          await call('Page.navigate', { url: 'about:blank' });
          await waitFor(() => location.href === 'about:blank');
          const { errorText } = await call('Page.navigate', { url });
          if (errorText) throw new Error(`${url}: ${errorText}`);
          await waitFor(() => location.href !== 'about:blank' && document.readyState === 'complete');
        },
        /** Press the mouse at `from`, move to `to` in small steps and let go. */
        async drag(from, to, steps = 20) {
          await mouse('mousePressed', from.x, from.y, 1);
          for (let i = 1; i <= steps; i++) {
            await mouse('mouseMoved', from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps, 1);
          }
          await mouse('mouseReleased', to.x, to.y, 0);
        },
        /** Press and release a key, such as 'Tab' or 'Enter'. */
        async press(key) {
          const code = { Tab: 9, Enter: 13 }[key];
          const event = { key, code: key, windowsVirtualKeyCode: code, ...(key === 'Enter' && { text: '\r' }) };
          await call('Input.dispatchKeyEvent', { type: 'keyDown', ...event });
          await call('Input.dispatchKeyEvent', { type: 'keyUp', ...event });
        },
        /** The window as a PNG, also written to `file` if one is given. */
        async screenshot(file) {
          const { data } = await call('Page.captureScreenshot', { format: 'png' });
          const png = Buffer.from(data, 'base64');
          if (file) await writeFile(file, png);
          return png;
        },
        async close() {
          sessions.delete(sessionId);
          await send('Target.closeTarget', { targetId });
        },
      };
    },
    async close() {
      socket.close();
      await stop();
    },
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const [file, path = '', width = 1440, height = 900] = process.argv.slice(2);
  const why = unavailable();
  if (!file || why) {
    console.error(why || 'Usage: node tools/browser.mjs shot.png [path] [width] [height]');
    process.exit(1);
  }
  const server = await serve(), browser = await launch();
  try {
    const page = await browser.page({ width: Number(width), height: Number(height) });
    await page.goto(new URL(path, server.url).href);
    await page.waitFor(() => [...document.querySelectorAll('knit-img')].every((el) => !el.clientWidth || el.piece));
    await page.screenshot(file);
    for (const error of page.errors) console.error(error);
  } finally {
    await browser.close();
    await server.close();
  }
}
