/* Phase 2 (same v5.2): device detection + per-device install options,
   voice privacy notice, desktop listening choice + wake-word loop. */
const { chromium } = require('playwright-core');
const http = require('http');
const fs = require('fs');
const path = require('path');

const SITE = path.join(__dirname, '..', 'site');
const MIME = { '.html':'text/html', '.js':'text/javascript', '.json':'application/json',
  '.svg':'image/svg+xml', '.png':'image/png', '.webmanifest':'application/manifest+json' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/') p = '/index.html';
  fs.readFile(path.join(SITE, p), (err, data) => {
    if (err) { res.writeHead(404); return res.end('nf'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(p)] || 'application/octet-stream' });
    res.end(data);
  });
});

let pass = 0, fail = 0;
function check(name, ok, detail='') {
  console.log((ok ? '  PASS ' : '  FAIL ') + name + (ok ? '' : ' :: ' + detail));
  ok ? pass++ : fail++;
}
const UA = {
  phone: 'Mozilla/5.0 (Linux; Android 14; moto g play) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36',
  tablet: 'Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
  tv: 'Mozilla/5.0 (Linux; Android TV 12; BRAVIA 4K VH2) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
  windows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
  linux: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
  ipad: 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
};
const PRIVACY = 'Atlas does not save or share your voice data. Audio is only used to interpret your request. Your device/browser speech-recognition service processes the audio to turn it into text; Atlas itself stores nothing.';

/* Fake recognition/synthesis (+ optional AtlasDesktop bridge) pre-load. */
const voiceStub = (withDesktop) => `(() => {
  window.__recs = []; window.__spoken = []; window.__bridgeCalls = [];
  class FakeRec {
    constructor() { window.__recs.push(this); }
    start() { this.started = true; }
    stop() { this.stopped = true; setTimeout(() => this.onend && this.onend(), 0); }
    emitFinal(text) {
      const r = [{ transcript: text }]; r.isFinal = true;
      this.onresult({ resultIndex: 0, results: [r] });
    }
  }
  window.SpeechRecognition = FakeRec;
  window.webkitSpeechRecognition = FakeRec;
  class FakeUtterance { constructor(text) { this.text = text; } }
  window.SpeechSynthesisUtterance = FakeUtterance;
  Object.defineProperty(window, 'speechSynthesis', { value: {
    getVoices: () => [{ name: 'Google US English', lang: 'en-US', localService: false }],
    speak(u) { window.__spoken.push(u.text);
      setTimeout(() => u.onend && u.onend(), 15); },
    cancel() {}, addEventListener() {}
  }});
  ${withDesktop ? `window.AtlasDesktop = {
    setAlwaysListening(v) { window.__bridgeCalls.push(v); } };` : ''}
})()`;

(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const BASE = `http://127.0.0.1:${port}/`;
  const exe = process.env.CHROME_PATH || process.env.HOME + '/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell';
  const proxyUrl = (process.env.https_proxy||process.env.HTTPS_PROXY) ? new URL(process.env.https_proxy||process.env.HTTPS_PROXY) : null;
  const browser = await chromium.launch({ executablePath: exe, ...(proxyUrl?{proxy: {
    server: proxyUrl.protocol + '//' + proxyUrl.host,
    username: decodeURIComponent(proxyUrl.username),
    password: decodeURIComponent(proxyUrl.password),
    bypass: '127.0.0.1,localhost'
  }}:{}) });
  const errors = [];
  async function newPage(opts = {}) {
    const ctx = await browser.newContext({
      viewport: opts.viewport || { width: 390, height: 780 },
      hasTouch: !!opts.touch, isMobile: !!opts.touch,
      userAgent: opts.ua || UA.phone,
      serviceWorkers: 'block',
    });
    const page = await ctx.newPage();
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', e => errors.push(String(e)));
    if (opts.init) await page.addInitScript(opts.init);
    await page.goto(BASE, { waitUntil: 'load' });
    await page.waitForTimeout(400);
    return { ctx, page };
  }
  const chooser = page => page.evaluate(() => {
    const c = document.querySelector('#installChooser');
    const opts = [...c.querySelectorAll('.chooser-option')];
    const sheet = c.querySelector('.chooser-sheet').getBoundingClientRect();
    return { hidden: c.hidden,
      text: c.textContent.replace(/\s+/g, ' '),
      ids: opts.map(o => o.id),
      hrefs: opts.map(o => o.getAttribute('href')),
      dim: opts.map(o => o.classList.contains('dim')),
      disabled: opts.map(o => !!o.disabled),
      deadLinks: [...document.querySelectorAll('a[href]')]
        .filter(a => /atlas-desktop/.test(a.getAttribute('href'))).length,
      privacy: document.querySelector('#chooserPrivacy').textContent,
      sheetInView: sheet.left >= 0 && sheet.right <= window.innerWidth,
      overflow: document.documentElement.scrollWidth > window.innerWidth,
      device: window.__atlas.detectDevice().kind };
  });
  const settings = async page => {
    await page.evaluate(() => document.querySelector('#navSettings').click());
    await page.waitForTimeout(200);
    return page.evaluate(() => {
      const g = id => document.querySelector(id);
      return { text: document.querySelector('#settingsBody').textContent.replace(/\s+/g, ' '),
        apk: g('#setInstallFullApp')?.getAttribute('href') || null,
        desktop: g('#setInstallDesktopApp')?.getAttribute('href') || null,
        desktopDisabled: !!g('#setInstallDesktopApp')?.disabled,
        deadLinks: [...document.querySelectorAll('a[href]')]
          .filter(a => /atlas-desktop/.test(a.getAttribute('href'))).length,
        siri: !!g('#setSiriSteps'),
        listen: g('#setListeningMode')?.value || null,
        listenOptions: g('#setListeningMode')
          ? [...g('#setListeningMode').options].map(o => o.textContent) : [],
        overflow: document.documentElement.scrollWidth > window.innerWidth };
    });
  };

  /* 1. detectDevice UA matrix (pure, incl. tie-break heuristics) */
  {
    const { ctx, page } = await newPage({ viewport: { width: 1280, height: 800 }, ua: UA.windows });
    const kinds = await page.evaluate((UA) => {
      const d = window.__atlas.detectDevice;
      return {
        phone: d(UA.phone, { maxTouchPoints: 5 }).kind,
        tablet: d(UA.tablet, { maxTouchPoints: 5 }).kind,
        tv: d(UA.tv, { maxTouchPoints: 0 }).kind,
        fireTv: d('Mozilla/5.0 (Linux; Android 11; AFTKA) AppleWebKit/537.36 Chrome/131.0 Safari/537.36',
          { maxTouchPoints: 0 }).kind,
        smartTv: d('Mozilla/5.0 (SMART-TV; Linux; Tizen 6.5) AppleWebKit/537.36',
          { maxTouchPoints: 0 }).kind,
        androidNoMobileBigNoTouch: d('Mozilla/5.0 (Linux; Android 13; XYZ) Chrome/131.0 Safari/537.36',
          { maxTouchPoints: 0, screenWidth: 1920, screenHeight: 1080 }).kind,
        androidNoMobileSmallTouch: d('Mozilla/5.0 (Linux; Android 13; XYZ) Chrome/131.0 Safari/537.36',
          { maxTouchPoints: 5, screenWidth: 360, screenHeight: 740 }).kind,
        windows: d(UA.windows, { maxTouchPoints: 0 }).kind,
        mac: d(UA.mac, { maxTouchPoints: 0, platform: 'MacIntel' }).kind,
        ipadPosingAsMac: d(UA.mac, { maxTouchPoints: 5, platform: 'MacIntel' }).kind,
        linux: d(UA.linux, { maxTouchPoints: 0 }).kind,
        iphone: d(UA.iphone, { maxTouchPoints: 5 }).kind,
        ipad: d(UA.ipad, { maxTouchPoints: 5 }).kind,
      };
    }, UA);
    check('UA matrix: phone/tablet/TV/FireTV/SmartTV heuristics',
      kinds.phone === 'android-phone' && kinds.tablet === 'android-tablet' &&
      kinds.tv === 'android-tv' && kinds.fireTv === 'android-tv' &&
      kinds.androidNoMobileBigNoTouch === 'android-tv' &&
      kinds.androidNoMobileSmallTouch === 'android-phone',
      JSON.stringify(kinds));
    check('UA matrix: Windows/Mac/Linux/iPhone/iPad (+iPad-as-Mac)',
      kinds.windows === 'windows' && kinds.mac === 'mac' &&
      kinds.linux === 'linux' && kinds.iphone === 'iphone' &&
      kinds.ipad === 'ipad' && kinds.ipadPosingAsMac === 'ipad',
      JSON.stringify(kinds));
    await ctx.close();
  }

  /* 2. Android phone + tablet chooser/Settings */
  for (const [name, ua, vp] of [
      ['phone', UA.phone, { width: 390, height: 780 }],
      ['tablet', UA.tablet, { width: 1024, height: 768 }]]) {
    const { ctx, page } = await newPage({ touch: true, ua, viewport: vp });
    await page.evaluate(() => window.__atlas.runInstallFlow());
    await page.waitForTimeout(150);
    const ch = await chooser(page);
    check(`Android ${name}: chooser web vs full APK + privacy, fits`,
      !ch.hidden && ch.ids.join() === 'chooserWebBtn,chooserApkLink' &&
      ch.hrefs[1] === 'atlas.apk' && ch.privacy === PRIVACY &&
      ch.sheetInView && !ch.overflow, JSON.stringify(ch));
    await page.click('#chooserClose');
    const s = await settings(page);
    check(`Android ${name}: Settings APK + web option + privacy + listening choice`,
      s.apk === 'atlas.apk' && /Install web app/.test(s.text) &&
      s.text.includes(PRIVACY) && s.listen === 'open-only' && !s.overflow,
      JSON.stringify(s).slice(0, 400));
    await ctx.close();
  }

  /* 3. Android TV: full app first/emphasized, web dimmed, sideload */
  {
    const { ctx, page } = await newPage({ ua: UA.tv, viewport: { width: 1920, height: 1080 } });
    await page.click('#installBtn');
    await page.waitForTimeout(150);
    const ch = await chooser(page);
    check('Android TV: full APK first, web de-emphasized, sideload note',
      ch.device === 'android-tv' && !ch.hidden &&
      ch.ids.join() === 'chooserApkLink,chooserWebBtn' &&
      ch.dim.join() === 'false,true' && /Recommended for TV/.test(ch.text) &&
      /sideload/i.test(ch.text) && /cannot install web apps/.test(ch.text) &&
      ch.privacy === PRIVACY && !ch.overflow, JSON.stringify(ch));
    await page.screenshot({ path: path.join(__dirname, 'atlas-phase2-tv.png') });
    await page.click('#chooserClose');
    const s = await settings(page);
    check('Android TV: Settings full-app/sideload + privacy',
      s.apk === 'atlas.apk' && /sideload/i.test(s.text) &&
      s.text.includes(PRIVACY), JSON.stringify(s).slice(0, 400));
    await ctx.close();
  }

  /* 4. Windows/Mac/Linux chooser + Settings: desktop app is coming
     soon / in testing — disabled, NO download link (binaries are not
     hosted; dead atlas-desktop-* links must never appear) */
  for (const [name, ua] of [
      ['windows', UA.windows], ['mac', UA.mac], ['linux', UA.linux]]) {
    const { ctx, page } = await newPage({ ua, viewport: { width: 1280, height: 800 } });
    await page.click('#installBtn');
    await page.waitForTimeout(150);
    const ch = await chooser(page);
    check(`${name}: chooser web vs desktop coming-soon (disabled, no dead link) + differences + privacy`,
      !ch.hidden && ch.ids.join() === 'chooserWebBtn,chooserDesktopLink' &&
      ch.hrefs[1] === null && ch.disabled.join() === 'false,true' &&
      ch.deadLinks === 0 && /coming soon/i.test(ch.text) &&
      /in testing/i.test(ch.text) && /always listening/i.test(ch.text) &&
      /tray/.test(ch.text) && ch.privacy === PRIVACY &&
      ch.sheetInView && !ch.overflow,
      JSON.stringify(ch));
    if (name === 'windows')
      await page.screenshot({ path: path.join(__dirname, 'atlas-phase2-desktop.png') });
    await page.click('#chooserClose');
    const s = await settings(page);
    check(`${name}: Settings web + desktop coming-soon disabled, no dead link/APK/Siri`,
      s.desktop === null && s.desktopDisabled && s.deadLinks === 0 &&
      s.apk === null && !s.siri && /coming soon/i.test(s.text) &&
      /in testing/i.test(s.text) &&
      /Install web app/.test(s.text) && s.text.includes(PRIVACY),
      JSON.stringify(s).slice(0, 400));
    await ctx.close();
  }

  /* 5. iPhone/iPad: Siri steps + privacy, no chooser */
  for (const [name, ua, vp] of [
      ['iphone', UA.iphone, { width: 390, height: 780 }],
      ['ipad', UA.ipad, { width: 1024, height: 768 }]]) {
    const { ctx, page } = await newPage({ touch: true, ua, viewport: vp });
    await page.evaluate(() => window.__atlas.runInstallFlow());
    await page.waitForTimeout(150);
    const ch = await chooser(page);
    const s = await settings(page);
    check(`${name}: no chooser; Settings Siri steps + privacy`,
      ch.hidden && s.siri && /Hey Siri, Atlas/.test(s.text) &&
      s.text.includes(PRIVACY) && s.apk === null && s.desktop === null,
      JSON.stringify({ ch: ch.hidden, s: s.text.slice(0, 300) }));
    await ctx.close();
  }

  /* 6. Plain browser: no dialog, no mic until Settings choice;
        wake word opens Live; 3s silence after reply -> wake-only */
  {
    const { ctx, page } = await newPage({ ua: UA.windows,
      viewport: { width: 1280, height: 800 }, init: voiceStub(false) });
    const before = await page.evaluate(() => ({
      dialog: !document.querySelector('#listenChoice').hidden,
      recs: window.__recs.length,
      mode: window.__atlas.listeningMode(),
      wake: window.__atlas.wakeListeningActive() }));
    check('browser: no listening dialog, no mic before a choice',
      !before.dialog && before.recs === 0 && before.mode === null && !before.wake,
      JSON.stringify(before));
    await page.evaluate(() => window.__atlas.setModel('atlas'));
    const s = await settings(page);
    check('browser Settings: both listening options offered',
      s.listenOptions.join('|') ===
        'Only listen when app is open|Always listening for “Hey Atlas”',
      JSON.stringify(s.listenOptions));
    await page.selectOption('#setListeningMode', 'always');
    await page.waitForTimeout(250);
    const after = await page.evaluate(() => ({
      mode: window.__atlas.listeningMode(),
      saved: localStorage.getItem('atlasListeningModeV1'),
      recs: window.__recs.length,
      wakeStarted: !!(window.__recs[0] && window.__recs[0].started),
      wake: window.__atlas.wakeListeningActive() }));
    check('browser: choosing always saves choice + starts wake listening',
      after.mode === 'always' && after.saved === 'always' &&
      after.recs >= 1 && after.wakeStarted && after.wake,
      JSON.stringify(after));
    /* wake phrase -> Live opens (wake session stops, Live session starts) */
    await page.evaluate(() => window.__recs[window.__recs.length - 1].emitFinal('Hey Atlas'));
    await page.waitForTimeout(250);
    const liveOpen = await page.evaluate(() =>
      document.querySelector('#liveOverlay').classList.contains('open'));
    check('wake word "Hey Atlas" opens Live', liveOpen);
    /* ask something in Live; reply spoken; 3s silence -> back to wake */
    await page.evaluate(() =>
      window.__recs[window.__recs.length - 1].emitFinal('What is 2 + 2?'));
    await page.waitForTimeout(600);
    const replied = await page.evaluate(() => ({
      open: document.querySelector('#liveOverlay').classList.contains('open'),
      spoken: window.__spoken.length }));
    check('Live answers the wake-opened question', replied.open && replied.spoken >= 1,
      JSON.stringify(replied));
    await page.waitForTimeout(3400);
    const back = await page.evaluate(() => ({
      open: document.querySelector('#liveOverlay').classList.contains('open'),
      wake: window.__atlas.wakeListeningActive(),
      lastStarted: !!window.__recs[window.__recs.length - 1].started }));
    check('3s silence after reply: Live closes, wake-only resumes',
      !back.open && back.wake && back.lastStarted, JSON.stringify(back));
    /* saved choice persists across reload, still no dialog */
    await page.reload({ waitUntil: 'load' });
    await page.waitForTimeout(500);
    const re = await page.evaluate(() => ({
      dialog: !document.querySelector('#listenChoice').hidden,
      mode: window.__atlas.listeningMode(),
      wake: window.__atlas.wakeListeningActive() }));
    check('browser: saved listening choice persists, no dialog on reload',
      !re.dialog && re.mode === 'always' && re.wake, JSON.stringify(re));
    await ctx.close();
  }

  /* 7. Desktop shell: first-open dialog, bridge, persistence, Settings */
  {
    const { ctx, page } = await newPage({ ua: UA.windows,
      viewport: { width: 1280, height: 800 }, init: voiceStub(true) });
    const before = await page.evaluate(() => ({
      dialog: !document.querySelector('#listenChoice').hidden,
      text: document.querySelector('#listenChoice').textContent.replace(/\s+/g, ' '),
      recs: window.__recs.length,
      bridge: window.__bridgeCalls }));
    check('desktop shell: first-open dialog with both options + privacy, no mic yet',
      before.dialog && /Always listening for/.test(before.text) &&
      /Only listen when app is open/.test(before.text) &&
      before.text.includes(PRIVACY) && before.recs === 0 &&
      before.bridge.length === 0, JSON.stringify(before).slice(0, 400));
    await page.screenshot({ path: path.join(__dirname, 'atlas-phase2-listen.png') });
    await page.click('#listenAlwaysBtn');
    await page.waitForTimeout(250);
    const after = await page.evaluate(() => ({
      dialog: !document.querySelector('#listenChoice').hidden,
      mode: window.__atlas.listeningMode(),
      bridge: window.__bridgeCalls,
      wake: window.__atlas.wakeListeningActive() }));
    check('desktop shell: Always choice saved, bridge setAlwaysListening(true), wake on',
      !after.dialog && after.mode === 'always' &&
      JSON.stringify(after.bridge) === '[true]' && after.wake,
      JSON.stringify(after));
    await page.reload({ waitUntil: 'load' });
    await page.waitForTimeout(500);
    const re = await page.evaluate(() => ({
      dialog: !document.querySelector('#listenChoice').hidden,
      mode: window.__atlas.listeningMode(),
      bridge: window.__bridgeCalls,
      wake: window.__atlas.wakeListeningActive() }));
    check('desktop shell: choice persists, no dialog again, bridge re-applied',
      !re.dialog && re.mode === 'always' &&
      JSON.stringify(re.bridge) === '[true]' && re.wake, JSON.stringify(re));
    const s = await settings(page);
    check('desktop shell Settings: listening select shows always; desktop-app note',
      s.listen === 'always' && /using the Atlas desktop app/.test(s.text) &&
      s.desktop === null, JSON.stringify(s).slice(0, 400));
    await page.selectOption('#setListeningMode', 'open-only');
    await page.waitForTimeout(250);
    const changed = await page.evaluate(() => ({
      mode: window.__atlas.listeningMode(),
      bridge: window.__bridgeCalls }));
    check('desktop shell: Settings change to open-only calls bridge(false)',
      changed.mode === 'open-only' &&
      JSON.stringify(changed.bridge) === '[true,false]',
      JSON.stringify(changed));
    await ctx.close();
  }
  {
    const { ctx, page } = await newPage({ ua: UA.mac,
      viewport: { width: 390, height: 780 }, init: voiceStub(true) });
    await page.click('#listenOpenOnlyBtn');
    await page.waitForTimeout(250);
    const st = await page.evaluate(() => ({
      dialog: !document.querySelector('#listenChoice').hidden,
      mode: window.__atlas.listeningMode(),
      bridge: window.__bridgeCalls,
      overflow: document.documentElement.scrollWidth > window.innerWidth }));
    check('desktop shell: Only-when-open choice saved, bridge(false), 390px fits',
      !st.dialog && st.mode === 'open-only' &&
      JSON.stringify(st.bridge) === '[false]' && !st.overflow,
      JSON.stringify(st));
    await ctx.close();
  }

  check('zero console/page errors', errors.length === 0, errors.join(' | ').slice(0, 400));
  await browser.close();
  server.close();
  console.log(`\n${pass}/${pass + fail} checks passed`);
  process.exit(fail ? 1 : 0);
})();
