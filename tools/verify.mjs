import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { fixedHTML } from './history.mjs';
import { offlineHTML } from './offline.mjs';
import { isAllowedPreviewFile } from './preview.mjs';
import { validateDirectoryNames } from './directory-names.mjs';

const req = createRequire(import.meta.url);
const { messages, detectLanguage } = req('../locales.js');
const PulseDSP = req('../dsp.js');
const read = file => readFileSync(file, 'utf8').replaceAll('\r\n', '\n');

test('manual update instructions require a visible update control', () => {
  const page = read('index.html');
  assert.match(page, /id="update"[^>]*hidden[^>]*>[^<]*<\/button>\s*<p data-text="browserUpdates"/);
  assert.match(read('style.css'), /#update\[hidden\]\s*\{\s*display:\s*none/);
  assert.match(page, /id="offline"[\s\S]*?<\/a>\s*<p data-text="downloadHelp"/);
  assert.doesNotMatch(read('offline.html'), /data-text="(?:updates|browserUpdates|downloadHelp)"/);
});

test('18 languages, complete labels and primary language fallback', () => {
  assert.equal(Object.keys(messages).length, 18);
  for (const [lang, t] of Object.entries(messages)) {
    assert.equal(detectLanguage([lang]), lang);
    for (const field of Object.keys(messages.en)) assert.ok(t[field]?.trim(), lang + ' ' + field);
    for (const [, field] of read('index.html').matchAll(/data-text="([^"]+)"/g)) assert.ok(t[field], field);
  }
  assert.equal(detectLanguage(['pl-PL', 'pt-BR']), 'en');
  assert.equal(detectLanguage(['zh-Hant-CN']), 'zh-TW');
  assert.equal(detectLanguage(['zh-Hans-HK']), 'zh-CN');
  assert.equal(detectLanguage([], 'fr-CA'), 'fr');
});

test('one portable file with same version, full license, and only R042 external link', () => {
  const html = read('offline.html');
  assert.equal(html, offlineHTML(), 'Rebuild with node tools/offline.mjs');
  assert.ok(html.includes(read('LICENSE').trimEnd()));
  assert.match(read('version.js').trim(), /^const RELEASE = 'v(?:\d{3}|[1-9]\d{3,})';$/);
  assert.ok(html.includes(read('version.js').trim()));
  const markupOnly = html.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/href="https:\/\/peterkuo\.github\.io\/webApps\/"/g, '');
  assert.doesNotMatch(markupOnly, /\b(?:href|src)\s*=/i);
  assert.doesNotMatch(html, /goatcounter|google-site-verification/i);
  assert.doesNotMatch(read('style.css'), /@import\b|url\(/i);
  assert.match(read('index.html'), /href="\.\/offline\.html" download=/);
  assert.match(html, /by TaiOne/);
});

test('keyboard shortcuts trigger the download link', () => {
  let keydown, calls = 0;
  runInNewContext(read('download.js'), {
    document: {
      addEventListener(type, fn) { if (type === 'keydown') keydown = fn; },
      getElementById(id) { assert.equal(id, 'offline'); return { click() { calls++; } }; }
    }
  });
  for (const [ctrlKey, metaKey] of [[false, true], [true, false], [false, false]]) {
    keydown({ ctrlKey, metaKey, key: 's', cancelable: true, preventDefault() {} });
  }
  assert.equal(calls, 2);
});

test('no duplicate HTML ids and every interactive id is wired in scripts', () => {
  const html = read('index.html');
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
  assert.equal(new Set(ids).size, ids.length, 'Duplicate id detected in index.html');
  const scripts = readdirSync('.').filter(f => f.endsWith('.js') && f !== 'sw.js').map(read).join('\n');
  const dialogFormCloseIds = new Set(
    [...html.matchAll(/<form[^>]*method="dialog"[^>]*>[\s\S]*?<\/form>/gi)]
      .flatMap(m => [...m[0].matchAll(/<button\b[^>]*\bid="([^"]+)"/gi)].map(b => b[1]))
  );
  for (const [, tag, id] of html.matchAll(/<(button|select|input)\b[^>]*\bid="([^"]+)"/gi)) {
    if (dialogFormCloseIds.has(id)) continue;
    const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    assert.ok(new RegExp(`(['"\`#])${escaped}\\b`).test(scripts), `Orphan <${tag} id="${id}">`);
  }
});

test('cache and home screen assets are local and allowed by preview.mjs', () => {
  const files = new Set();
  const self = { registration: { scope: 'https://example.org/pulse-read/' }, addEventListener() {} };
  runInNewContext(read('sw.js') + '\nfor (const f of files) seen.add(f);',
    { self, seen: files, importScripts() {}, RELEASE: 'test' });
  for (const f of files) {
    assert.ok(f.startsWith('./') && existsSync(f), f);
    if (f !== './') assert.ok(isAllowedPreviewFile(f.slice(2)), 'preview.mjs must allow ' + f);
  }
  for (const [, url] of read('index.html').matchAll(/(?:href|src)="(\.\/[^"]+)"/g)) {
    assert.ok(files.has(url), url);
    assert.ok(isAllowedPreviewFile(url.slice(2)), 'preview.mjs must allow ' + url);
  }
  const manifest = JSON.parse(read('manifest.webmanifest'));
  assert.equal(manifest.scope, './');
  assert.equal(manifest.start_url, './');
  for (const icon of manifest.icons) assert.ok(files.has(icon.src), icon.src);
});

test('Help distinguishes browser and installed updates from fixed offline files', () => {
  const page = read('index.html');
  const file = read('offline.html');
  assert.match(page, /id="update".*data-text="checkUpdate"/);
  assert.match(page, /id="update"[\s\S]*?data-text="browserUpdates"[\s\S]*?id="offline"[\s\S]*?data-text="downloadHelp"/);
  assert.match(file, /data-text="fixedVersion"/);
  assert.doesNotMatch(file, /data-text="updates"|serviceWorker|location\.reload|id="offline"|id="update"|\bfetch\(/);
  for (const t of Object.values(messages)) {
    for (const key of ['checking', 'latest', 'updated', 'updateFailed', 'checkUpdate']) assert.ok(t[key]?.trim());
    assert.ok(t.updates.includes(t.checkUpdate) && t.downloadHelp.includes('HTML'));
    assert.ok(t.updates && t.browserUpdates && t.updates !== t.browserUpdates && t.fixedVersion.includes('HTML'));
  }
  assert.equal(messages['zh-TW'].checkUpdate, '檢查更新並安裝');
  assert.match(messages['zh-TW'].fixedVersion, /即使連網也不會自動更新/);
});

test('reserve extra space below top inset', () => {
  assert.match(read('index.html'), /viewport-fit=cover/);
  const css = read('style.css');
  assert.match(css, /calc\(env\(safe-area-inset-top,\s*0px\) \+ var\(--top-gap\)\)/);
  assert.match(css, /--top-gap:\s*[1-9]\d*px/);
});

test('localized public directory names pass strict validation', () => {
  const names = JSON.parse(read('tools/directory-names.json'));
  assert.deepEqual(Object.keys(names).sort(), Object.keys(messages).sort());
  validateDirectoryNames(names, 'pulse-read');
});

test('browser launches advance independently from installed windows, including from=webApps', async () => {
  const scope = 'https://example.org/pulse-read/';
  const events = {}, state = { manual: 1, browser: 1 };
  let online = 2, checks = 0;
  const version = n => new Response("const RELEASE = 'v00" + n + "';");
  const mode = key => key.split(':').at(-1);
  const caches = {
    open: async key => ({
      match: async () => version(state[mode(key)]),
      addAll: async () => { state[mode(key)] = online; }
    }),
    match: async (file, { cacheName }) => new Response('<head></head><script src="./app.js"></script>' + state[mode(cacheName)])
  };
  const self = { registration: { scope }, addEventListener(k, fn) { events[k] = fn; } };
  runInNewContext(read('sw.js'), {
    self, caches, Request: class {}, Response, URL, setTimeout, clearTimeout,
    fetch: async () => { checks++; return version(online); }
  });
  async function open(search) {
    let result;
    events.fetch({ request: { url: scope + search, mode: 'navigate', method: 'GET' }, respondWith(p) { result = p; } });
    return (await result).text();
  }
  assert.match(await open('?from=webApps'), /__assets=browser.*2$/);
  assert.equal(checks, 1);
  assert.match(await open('?__launch=installed'), /__assets=installed.*1$/);
  assert.equal(checks, 1);
});

test('one public GoatCounter visit, isolated from private URLs and offline use', () => {
  const entry = 'https://peterkuo.github.io/pulse-read/';
  const code = read('site.js').split('// Count public page visits only.')[1].split('// End page count.')[0];
  function simulate(url, online = true, frame = false) {
    const hits = [], handlers = new Set();
    const document = {
      visibilityState: 'hidden', title: 'private',
      addEventListener: (_, fn) => handlers.add(fn),
      removeEventListener: (_, fn) => handlers.delete(fn)
    };
    const self = {};
    runInNewContext(code.slice(code.indexOf('\n')), {
      location: new URL(url), navigator: { onLine: online }, window: { self, top: frame ? {} : self },
      document, fetch: (u, options) => { hits.push([new URL(u), options]); return Promise.reject(Error('blocked')); }
    });
    assert.equal(hits.length, 0);
    document.visibilityState = 'visible';
    for (let i = 0; i < 2; i++) for (const fn of handlers) fn();
    return hits;
  }
  for (const suffix of ['?lang=ja&note=private#x', 'index.html']) {
    const hits = simulate(entry + suffix);
    assert.equal(hits.length, 1);
    const [[u, options]] = hits;
    assert.equal(u.origin + u.pathname, 'https://taione.goatcounter.com/count');
    assert.deepEqual([...u.searchParams.keys()], ['p', 't', 'rnd']);
    assert.equal(u.searchParams.get('p'), '/pulse-read/');
    assert.equal(u.searchParams.get('t'), 'pulse-read');
    assert.equal(options.credentials, 'omit');
  }
  for (const addr of ['file:///pulse-read/index.html', 'http://localhost/pulse-read/', entry + 'offline.html']) {
    assert.equal(simulate(addr).length, 0);
  }
});

test('history index is valid and empty on v001', () => {
  const rows = JSON.parse(read('history/index.json'));
  const blocked = JSON.parse(read('tools/blocked-versions.json'));
  assert.deepEqual(rows, []);
  assert.deepEqual(blocked, []);
  assert.deepEqual(readdirSync('history').sort(), ['index.json']);
  const page = read('index.html');
  assert.match(page, /id="versions"/);
  assert.doesNotMatch(read('offline.html'), /id="versions"|src="\.\/versions\.js"/);
});

test('DSP: 1D projection ZNCC shift alignment + Temporal Max reconstructs split PWM frames', () => {
  const W = 120, H = 60;
  function makeFrame(segments, dx, dy) {
    const data = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < data.length; i += 4) {
      data[i] = 10; data[i + 1] = 15; data[i + 2] = 12; data[i + 3] = 255;
    }
    for (const [x0, y0, x1, y1] of segments) {
      for (let y = y0 + dy; y < y1 + dy; y++) {
        if (y < 0 || y >= H) continue;
        for (let x = x0 + dx; x < x1 + dx; x++) {
          if (x < 0 || x >= W) continue;
          const p = (y * W + x) * 4;
          data[p] = 70; data[p + 1] = 240; data[p + 2] = 165;
        }
      }
    }
    return data;
  }
  // Common anchor frame bar + two alternating PWM strokes
  const base = [20, 14, 100, 20];
  const left = [20, 20, 28, 46];
  const right = [92, 20, 100, 46];
  const f1 = { data: makeFrame([base, left], 0, 0), width: W, height: H, t: 0 };
  const f2 = { data: makeFrame([base, right], 3, 1), width: W, height: H, t: 25 };
  const fused = PulseDSP.fuseRepairFrames([f1, f2], 'bright', 6);
  // Both left and right strokes must be bright in fused result
  const leftPx = fused.fusedRaw[(32 * W + 24) * 4 + 1];
  const rightPx = fused.fusedRaw[(32 * W + 96) * 4 + 1];
  assert.ok(leftPx > 200, 'left stroke missing: ' + leftPx);
  assert.ok(rightPx > 200, 'right stroke missing: ' + rightPx);
  assert.ok(fused.coverageGainPct > 0, 'expected positive coverage gain');
  assert.ok(fused.maxAbsShift >= 1, 'expected shift compensation');
});

test('DSP: dual-ring ambient subtraction recovers clean 3-flash burst fault code under heavy flicker', () => {
  const N = 160;
  const dt = 25; // 40 fps over 4s
  const ts = [];
  const diffs = [];
  const ambients = [];
  for (let i = 0; i < N; i++) {
    const t = i * dt;
    ts.push(t);
    const phase = t % 1920;
    const ledOn = (phase < 160) || (phase >= 320 && phase < 480) || (phase >= 640 && phase < 800);
    const flicker = Math.sin(t * 0.019) * 35;
    const amb = 60 + flicker;
    const core = amb + (ledOn ? 140 : 4);
    ambients.push(amb);
    diffs.push(core - amb);
  }
  const m = PulseDSP.analyzePulseChannel(diffs, ts, ambients);
  assert.equal(m.state, 'BLINKING');
  assert.equal(m.patternKey, 'burst');
  assert.equal(m.burstSize, 3);
  assert.ok(m.pulseCount >= 5 && m.pulseCount <= 7, 'pulseCount=' + m.pulseCount);
  assert.ok(m.ambientRms > 10, 'ambientRms=' + m.ambientRms);
});

test('DSP: dual-ring patch measurement rejects uniform ambient flash', () => {
  const size = 32;
  const patch = new Uint8ClampedArray(size * size * 4);
  for (let i = 0; i < patch.length; i += 4) {
    patch[i] = 180; patch[i + 1] = 180; patch[i + 2] = 180; patch[i + 3] = 255;
  }
  const m = PulseDSP.measureDualRingFromPatch(patch, size);
  assert.ok(Math.abs(m.diff) < 1, 'Expected zero differential on uniform field, got ' + m.diff);
});

test('DSP: ZNCC correlation gate rejects wildly shaken outlier frame to prevent ghosting', () => {
  const W = 120, H = 60;
  function makeBar(x0, y0, x1, y1) {
    const data = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < data.length; i += 4) {
      data[i] = 10; data[i + 1] = 15; data[i + 2] = 12; data[i + 3] = 255;
    }
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const p = (y * W + x) * 4;
        data[p] = 70; data[p + 1] = 240; data[p + 2] = 165;
      }
    }
    return data;
  }
  const f1 = { data: makeBar(20, 12, 90, 22), width: W, height: H, t: 0 };
  const f2 = { data: makeBar(22, 13, 92, 23), width: W, height: H, t: 25 };
  // Completely unrelated bright blob in bottom-right corner (simulates sudden hand jerk / glare)
  const outlier = { data: makeBar(95, 42, 118, 56), width: W, height: H, t: 50 };
  const fused = PulseDSP.fuseRepairFrames([f1, f2, outlier], 'bright', 6, 0.35);
  assert.equal(fused.rejectedCount, 1);
  assert.equal(fused.usedFrameCount, 2);
  // Ghost pixel from outlier must NOT be baked into fused output
  const ghostPx = fused.fusedRaw[(48 * W + 106) * 4 + 1];
  assert.ok(ghostPx < 40, 'expected outlier ghost to be rejected, got ' + ghostPx);
});

test('DSP: steady ON and steady OFF LED classification', () => {
  const ts = Array.from({ length: 40 }, (_, i) => i * 100);
  const on = PulseDSP.analyzePulseChannel(ts.map(() => 120), ts, ts.map(() => 40));
  const off = PulseDSP.analyzePulseChannel(ts.map(() => 2), ts, ts.map(() => 40));
  assert.equal(on.state, 'ON');
  assert.equal(on.dutyPct, 100);
  assert.equal(off.state, 'OFF');
  assert.equal(off.dutyPct, 0);
});
