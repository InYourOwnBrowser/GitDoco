// Shared machinery for the tutorial videos (see scripts/record-tutorials.mjs).
// Adapted from webGrainy's tutorial recorder (github.com/LukeAFullard/webGrainy).
//
// Videos are 1280x720: the DevTools screencast always captures at the window's CSS size,
// whatever the device scale factor, so the viewport size IS the video size.
//
// A tutorial drives the BUILT site (dist/) in headless Chromium. Frames come from the Chrome
// DevTools screencast (much sharper than Playwright's recordVideo), each stamped with its
// capture time, then ffmpeg joins them into an H.264 MP4. A headless browser shows no mouse,
// so an overlay draws a cursor, click ripples, captions, highlight rings and title cards on
// top of the page. Long waits can be played faster (the caption then says "sped up").
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { createNetwork } from './net.mjs';

export const ROOT = resolve(import.meta.dirname, '..', '..');
const DIST = join(ROOT, 'dist');
export const CACHE = join(ROOT, '.cache');
export const OUT = join(ROOT, 'tutorials', 'out');

/** Playwright: a local install if there is one, else a global one (NODE_PATH). */
async function loadPlaywright() {
  try {
    return await import('playwright');
  } catch {
    return createRequire(import.meta.url)('playwright');
  }
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.txt': 'text/plain; charset=utf-8',
};

/** Serves dist/ on 127.0.0.1, with the same Content-Security-Policy as production. */
async function serve() {
  if (!existsSync(join(DIST, 'code.html'))) throw new Error('dist/ not built; run `npm run build` first.');
  const csp = /Content-Security-Policy: (.+)/.exec(readFileSync(join(DIST, '_headers'), 'utf8'))?.[1];
  const server = createServer((req, res) => {
    const urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    let file = normalize(join(DIST, urlPath));
    if (!file.startsWith(DIST)) return res.writeHead(403).end();
    if (urlPath.endsWith('/')) file = join(file, 'index.html');
    if (!existsSync(file)) file = join(DIST, '404.html');
    res.writeHead(200, { 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream', ...(csp ? { 'Content-Security-Policy': csp } : {}) });
    res.end(readFileSync(file));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { server, base: `http://127.0.0.1:${server.address().port}/` };
}

// ---------------------------------------------------------------------------------------
// Overlay drawn inside the page. It lives on <html>, outside <body>, so app re-renders cannot
// remove it, and it never takes pointer events. It is a manual popover, so it sits in the top
// layer; hiding and re-showing it puts it above any modal <dialog> opened since.
function overlayInit() {
  const install = () => {
    if (window.__tut || !document.documentElement) return;
    const root = document.createElement('div');
    root.id = '__tut';
    root.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;max-width:none;max-height:none;margin:0;padding:0;border:0;background:transparent;overflow:visible;pointer-events:none;z-index:2147483647;font-family:Inter,system-ui,-apple-system,"Segoe UI",sans-serif;color-scheme:normal;';
    root.popover = 'manual';
    root.innerHTML = `
      <style>
        #__tut, #__tut *{pointer-events:none}
        #__tut::backdrop{display:none}
        #__tut .cursor{position:fixed;left:0;top:0;width:26px;height:26px;transform:translate(-100px,-100px);filter:drop-shadow(0 2px 3px rgba(0,0,0,.45))}
        #__tut .ripple{position:fixed;width:44px;height:44px;margin:-22px 0 0 -22px;border-radius:50%;border:3px solid #1d64d8;background:rgba(29,100,216,.18);animation:__tutRipple .55s ease-out forwards}
        @keyframes __tutRipple{from{transform:scale(.3);opacity:1}to{transform:scale(1.4);opacity:0}}
        #__tut .caption{position:fixed;left:50%;bottom:28px;transform:translate(-50%,12px);max-width:min(980px,86vw);padding:14px 22px;border-radius:12px;background:rgba(15,23,42,.92);color:#fff;font-size:21px;line-height:1.4;text-align:center;box-shadow:0 8px 28px rgba(0,0,0,.35);opacity:0;transition:opacity .35s,transform .35s}
        #__tut .caption.on{opacity:1;transform:translate(-50%,0)}
        #__tut .caption.top{bottom:auto;top:24px}
        #__tut .caption b{color:#9cc3ff;font-weight:600}
        #__tut .caption code{font:18px ui-monospace,Menlo,Consolas,monospace;color:#fde68a}
        #__tut .ring{position:fixed;border:3px solid #f59e0b;border-radius:10px;box-shadow:0 0 0 4000px rgba(15,23,42,.28),0 0 18px rgba(245,158,11,.7);opacity:0;transition:opacity .35s,left .45s,top .45s,width .45s,height .45s}
        #__tut .ring.on{opacity:1}
        #__tut .card{position:fixed;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;background:linear-gradient(135deg,#0f172a,#1e3a5f);color:#fff;opacity:0;transition:opacity .5s;text-align:center;padding:40px}
        #__tut .card.on{opacity:1}
        #__tut .card .kicker{font-size:18px;letter-spacing:.14em;text-transform:uppercase;color:#9cc3ff}
        #__tut .card .title{font-size:46px;font-weight:700;max-width:1000px;line-height:1.15}
        #__tut .card .sub{font-size:22px;color:#cbd5e1;max-width:900px;line-height:1.45;white-space:pre-line}
        #__tut .card .sub.mono{font:16px/1.5 ui-monospace,Menlo,Consolas,monospace;text-align:left;white-space:pre;background:rgba(0,0,0,.3);padding:14px 22px;border-radius:10px;max-width:1120px;overflow:hidden}
      </style>
      <svg class="cursor" viewBox="0 0 26 26"><path d="M3 2 L3 21 L8.2 16.4 L11.6 24 L15 22.5 L11.7 15 L18.6 15 Z" fill="#fff" stroke="#111" stroke-width="1.6" stroke-linejoin="round"/></svg>
      <div class="ring"></div>
      <div class="caption"></div>
      <div class="card"><div class="kicker"></div><div class="title"></div><div class="sub"></div></div>`;
    document.documentElement.appendChild(root);
    const front = () => {
      if (!root.isConnected) document.documentElement.appendChild(root);
      try {
        if (root.matches(':popover-open')) root.hidePopover();
        root.showPopover();
      } catch {
        /* not rendered yet */
      }
    };
    front();
    // Keep the overlay above dialogs as they open.
    new MutationObserver(() => {
      if (document.querySelector('dialog[open]')) front();
    }).observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ['open'], childList: true });
    const $ = (s) => root.querySelector(s);
    const cursor = $('.cursor');
    addEventListener('mousemove', (e) => {
      cursor.style.transform = `translate(${e.clientX - 3}px,${e.clientY - 2}px)`;
    }, true);
    addEventListener('mousedown', (e) => {
      const r = document.createElement('div');
      r.className = 'ripple';
      r.style.left = `${e.clientX}px`;
      r.style.top = `${e.clientY}px`;
      root.appendChild(r);
      setTimeout(() => r.remove(), 700);
    }, true);
    window.__tut = {
      front,
      caption(html, pos) {
        front();
        const c = $('.caption');
        if (!html) return c.classList.remove('on');
        c.innerHTML = html;
        c.classList.toggle('top', pos === 'top');
        c.classList.add('on');
      },
      ring(rect, pad = 6) {
        front();
        const r = $('.ring');
        if (!rect) return r.classList.remove('on');
        Object.assign(r.style, {
          left: `${rect.x - pad}px`, top: `${rect.y - pad}px`,
          width: `${rect.width + 2 * pad}px`, height: `${rect.height + 2 * pad}px`,
        });
        r.classList.add('on');
      },
      card(kicker, title, sub, mono) {
        front();
        const c = $('.card');
        if (title == null) return c.classList.remove('on');
        $('.kicker').textContent = kicker ?? '';
        $('.title').textContent = title;
        $('.sub').textContent = sub ?? '';
        $('.sub').classList.toggle('mono', !!mono);
        c.classList.add('on');
      },
    };
  };
  install();
  document.addEventListener('readystatechange', install);
  addEventListener('DOMContentLoaded', install);
}

// ---------------------------------------------------------------------------------------

/**
 * Opens `page` (e.g. 'code.html') in a fresh browser context and starts recording. Returns
 * the tutorial "director": helpers that move the cursor, click, caption and wait, plus
 * finish(), which writes the MP4.
 */
export async function startTutorial(name, { page: startPage = 'index.html', width = 1280, height = 720, prepare, allow = [] } = {}) {
  const { chromium } = await loadPlaywright();
  const { server, base } = await serve();
  const net = createNetwork({ cache: CACHE });
  const browser = await chromium.launch();
  // A fresh context every time: no stored state, so the app behaves as on a first visit.
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, acceptDownloads: true });
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
  await context.addInitScript(overlayInit);
  const problems = [];
  await net.install(context, problems);
  const page = await context.newPage();
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(`console.error: ${m.text()}`);
  });
  await page.goto(base + startPage, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => !!window.__tut);

  let mouse = { x: width * 0.55, y: height * 0.6 };
  await page.mouse.move(mouse.x, mouse.y);
  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
  const locate = (target) => (typeof target === 'string' ? page.locator(target).first() : target);
  /** Retries `fn` a few times: the app re-renders and can replace an element mid-step. */
  const retry = async (fn) => {
    for (let attempt = 0; ; attempt++) {
      try {
        return await fn();
      } catch (e) {
        if (attempt >= 3) throw e;
        await page.waitForTimeout(300);
      }
    }
  };

  const d = {
    page,
    base,
    net,
    /** While true (during prepare), moves and pauses are instant and captions are skipped. */
    instant: false,
    wait: (ms) => page.waitForTimeout(d.instant ? Math.min(ms, 150) : ms),
    /** Reading time for a caption: about 3.3 words a second, at least 2.5 s. */
    readTime: (html) => Math.max(2500, (html.replace(/<[^>]+>/g, ' ').trim().split(/\s+/).length / 3.3) * 1000),
    /** Shows a caption and holds it for its reading time (hold: 0 shows it and moves on). */
    async caption(html, { hold, pos } = {}) {
      if (d.instant) return;
      await page.evaluate(([h, p]) => window.__tut.caption(h, p), [html, pos]);
      if (html && hold !== 0) await page.waitForTimeout(hold ?? d.readTime(html));
    },
    /** A full-screen title card. `mono` shows `sub` as preformatted text (file contents). */
    async card(kicker, title, sub, hold = 3500, { mono = false, keep = false } = {}) {
      if (d.instant) return;
      await page.evaluate(() => window.__tut.caption(null));
      await page.evaluate(([k, t, s, m]) => window.__tut.card(k, t, s, m), [kicker, title, sub, mono]);
      await page.waitForTimeout(hold);
      if (keep) return; // the closing card: the video ends on it
      await page.evaluate(() => window.__tut.card(null, null));
      await page.waitForTimeout(600);
    },
    /** Smoothly scrolls an element into the middle of the view if any of it is off-screen. */
    async reveal(target) {
      const loc = locate(target);
      const moved = await retry(() => loc.evaluate((el, instant) => {
        const r = el.getBoundingClientRect();
        if (r.top >= 50 && r.bottom <= innerHeight - 50) return false;
        el.scrollIntoView({ behavior: instant ? 'instant' : 'smooth', block: 'center' });
        return true;
      }, d.instant));
      if (moved) await d.wait(800);
    },
    /** Rings an element and dims the rest of the page; ring(null) removes it. */
    async ring(target, pad) {
      if (d.instant) return;
      if (!target) return page.evaluate(() => window.__tut.ring(null));
      const loc = locate(target);
      await d.reveal(loc);
      await retry(async () => {
        await loc.scrollIntoViewIfNeeded({ timeout: 5000 });
        const box = await loc.boundingBox({ timeout: 5000 });
        if (!box) throw new Error(`not visible: ${target}`);
        await page.evaluate(([b, p]) => window.__tut.ring(b, p), [box, pad]);
      });
    },
    /** Glides the mouse to (x, y) with an eased motion in ~16 ms steps. */
    async moveTo(x, y, ms = 750) {
      if (d.instant) {
        await page.mouse.move(x, y);
        mouse = { x, y };
        return;
      }
      const from = { ...mouse };
      const steps = Math.max(8, Math.round(ms / 16));
      for (let i = 1; i <= steps; i++) {
        const k = ease(i / steps);
        await page.mouse.move(from.x + (x - from.x) * k, from.y + (y - from.y) * k);
        await page.waitForTimeout(ms / steps);
      }
      mouse = { x, y };
    },
    /** Glides to an element (its centre, or a point given as fractions of its box). */
    async point(target, { fx = 0.5, fy = 0.5, ms } = {}) {
      const loc = locate(target);
      await d.reveal(loc);
      const box = await retry(async () => {
        await loc.scrollIntoViewIfNeeded({ timeout: 5000 });
        const b = await loc.boundingBox({ timeout: 5000 });
        if (!b) throw new Error(`not visible: ${target}`);
        return b;
      });
      const dist = Math.hypot(box.x + box.width * fx - mouse.x, box.y + box.height * fy - mouse.y);
      await d.moveTo(box.x + box.width * fx, box.y + box.height * fy, ms ?? Math.min(1000, 600 + dist / 3));
      return loc;
    },
    /** Glides to an element, pauses, and clicks with mouse down/up so the ripple shows. */
    async click(target, opts = {}) {
      await d.point(target, opts);
      await d.wait(250);
      await page.mouse.down();
      await page.waitForTimeout(90);
      await page.mouse.up();
      await d.wait(opts.after ?? 500);
    },
    /** Clicks something that opens a file picker and answers it with `files`. */
    async chooseFiles(target, files, opts) {
      const chooser = page.waitForEvent('filechooser');
      await d.click(target, opts);
      await (await chooser).setFiles(files);
    },
    /** Clicks a field and types into it a character at a time. */
    async type(target, text, { clear = true, delay = 70 } = {}) {
      const loc = locate(target);
      await d.click(loc, { after: 150 });
      if (clear) await loc.fill('');
      await loc.pressSequentially(text, { delay: d.instant ? 0 : delay });
    },
    /** Picks an option in a <select> (a native dropdown never shows in a recording, so the caption must say what was chosen). */
    async select(target, value, opts = {}) {
      const loc = locate(target);
      await d.click(loc, { after: 200, ...opts });
      await loc.selectOption(value);
      await d.wait(opts.after ?? 600);
    },
    /**
     * Answers the next window.prompt()/confirm() with `value`. The browser's prompt is not drawn
     * in a recording, so the caption must say what was typed.
     */
    answerPrompt(value) {
      page.once('dialog', (dlg) => dlg.accept(value));
    },
    /** Clicks something that downloads a file; returns the saved file's path. */
    async download(target, opts) {
      const dl = page.waitForEvent('download');
      await d.click(target, opts);
      const file = await dl;
      const dir = join(OUT, 'downloads');
      mkdirSync(dir, { recursive: true });
      const path = join(dir, file.suggestedFilename());
      await file.saveAs(path);
      return path;
    },
    /** The text on the clipboard (after a Copy button). */
    clipboard: () => page.evaluate(() => navigator.clipboard.readText()),
    /** Shows the first lines of some text on a monospace card (file contents, clipboard). */
    async showText(kicker, title, text, { lines = 16, cols = 110, hold = 6000 } = {}) {
      const all = text.split('\n');
      const shown = all.slice(0, lines).map((l) => (l.length > cols ? `${l.slice(0, cols - 1)}…` : l));
      if (all.length > lines) shown.push(`… ${all.length - lines} more lines`);
      await d.card(kicker, title, shown.join('\n'), hold, { mono: true });
    },
    /** Scrolls the wheel over the cursor's position, `clicks` notches (negative = up / zoom in). */
    async wheel(clicks, gap = 110) {
      for (let i = 0; i < Math.abs(clicks); i++) {
        await page.mouse.wheel(0, Math.sign(clicks) * 100);
        await page.waitForTimeout(d.instant ? 20 : gap);
      }
    },
    /** Screen position of a point inside an element's box, as fractions (for canvases and SVG maps). */
    async at(target, fx, fy) {
      const box = await locate(target).boundingBox();
      if (!box) throw new Error(`not visible: ${target}`);
      return { x: box.x + box.width * fx, y: box.y + box.height * fy };
    },
    /** Drags from one point to another (pan a canvas, drag a node). */
    async drag(from, to, ms = 900) {
      await d.moveTo(from.x, from.y);
      await d.wait(150);
      await page.mouse.down();
      await d.moveTo(to.x, to.y, ms);
      await page.mouse.up();
      await d.wait(300);
    },
    /** Playback speed for frames captured from now on (e.g. 6 during a long fetch). */
    speed(x) {
      speed = x;
    },
    problems,
    async finish({ fps = 30, tail = 1500 } = {}) {
      await page.waitForTimeout(tail);
      await cdp.send('Page.stopScreencast').catch(() => {});
      await browser.close();
      server.close();
      if (frames.length < 2) throw new Error('no frames captured');
      // ffmpeg concat list: each frame lasts until the next one (divided by its speed).
      const lines = [];
      let seconds = 0;
      for (let i = 0; i < frames.length; i++) {
        const next = i + 1 < frames.length ? frames[i + 1].t : frames[i].t + tail / 1000;
        const dur = Math.max(0.001, (next - frames[i].t) / frames[i].speed);
        seconds += dur;
        lines.push(`file '${frames[i].file}'`, `duration ${dur.toFixed(4)}`);
      }
      lines.push(`file '${frames.at(-1).file}'`);
      const list = join(frameDir, 'list.txt');
      writeFileSync(list, `${lines.join('\n')}\n`);
      const mp4 = join(OUT, `${name}.mp4`);
      execFileSync('ffmpeg', [
        '-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list,
        '-vf', `fps=${fps},scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p`,
        '-c:v', 'libx264', '-preset', 'slow', '-crf', '20', '-movflags', '+faststart', mp4,
      ]);
      if (!process.env.KEEP_FRAMES) rmSync(frameDir, { recursive: true, force: true });
      return { mp4, seconds };
    },
    /** Problems not matched by the tutorial's `allow` list (console errors it expects). */
    unexpectedProblems: () => problems.filter((p) => !allow.some((re) => re.test(p))),
  };

  if (prepare) {
    d.instant = true;
    await prepare(d);
    d.instant = false;
  }
  // Screencast frames, each with its capture time and the playback speed at that moment.
  const frameDir = join(OUT, `${name}.frames`);
  rmSync(frameDir, { recursive: true, force: true });
  mkdirSync(frameDir, { recursive: true });
  const frames = [];
  let speed = 1;
  const cdp = await context.newCDPSession(page);
  cdp.on('Page.screencastFrame', async ({ data, metadata, sessionId }) => {
    const file = join(frameDir, `f${String(frames.length).padStart(6, '0')}.jpg`);
    writeFileSync(file, Buffer.from(data, 'base64'));
    frames.push({ file, t: metadata.timestamp ?? Date.now() / 1000, speed });
    await cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: width, maxHeight: height, everyNthFrame: 1 });
  await page.waitForTimeout(300);
  return d;
}

/** Dismisses the TimeDoco promo strip, as a returning visitor would have. */
export async function closePromo(d) {
  const close = d.page.locator('.promo-close');
  if (await close.count()) await close.click();
}

/** Accepts the one-time "Before you load a repository" notice (shown in tutorial 1). */
export async function acceptFirstUse(d) {
  const dlg = d.page.locator('dialog[open]');
  await dlg.locator('input[type=checkbox]').check();
  await dlg.getByRole('button', { name: 'Continue' }).click();
}
