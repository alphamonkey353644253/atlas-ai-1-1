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
const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 14; moto g play) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const DESKTOP_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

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
      userAgent: opts.ua || ANDROID_UA,
      serviceWorkers: 'block',
    });
    const page = await ctx.newPage();
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', e => errors.push(String(e)));
    if (opts.init) await page.addInitScript(opts.init);
    await page.goto(BASE + (opts.hash || ''), { waitUntil: 'load' });
    await page.waitForTimeout(400);
    return { ctx, page };
  }
  const pillState = page => page.evaluate(() => {
    const p = document.querySelector('#installPill');
    const r = p.getBoundingClientRect();
    return { show: p.classList.contains('show'), visible: r.width > 0 && r.height > 0,
      cx: r.left + r.width / 2, top: r.top, bottom: r.bottom,
      bg: getComputedStyle(p).backgroundColor, text: p.textContent.trim(),
      bannerGone: !document.querySelector('#installBanner'),
      overflow: document.documentElement.scrollWidth > window.innerWidth };
  });
  const reminderCount = page => page.evaluate(() =>
    document.querySelectorAll('.msg.install-reminder').length);
  const chooserState = page => page.evaluate(() => {
    const c = document.querySelector('#installChooser');
    const sheet = c.querySelector('.chooser-sheet').getBoundingClientRect();
    const apk = document.querySelector('#chooserApkLink');
    return { hidden: c.hidden, text: c.textContent.replace(/\s+/g, ' '),
      apkHref: apk ? apk.getAttribute('href') : null,
      webBtn: !!document.querySelector('#chooserWebBtn'),
      sheetInView: sheet.left >= 0 && sheet.right <= window.innerWidth,
      overflow: document.documentElement.scrollWidth > window.innerWidth };
  });
  const openSettings = async page => {
    await page.evaluate(() => document.querySelector('#navSettings').click());
    await page.waitForTimeout(200);
    return page.evaluate(() => {
      const apk = document.querySelector('#setInstallFullApp');
      return { text: document.querySelector('#settingsBody').textContent.replace(/\s+/g, ' '),
        apkHref: apk ? apk.getAttribute('href') : null,
        apkText: apk ? apk.textContent.trim() : null,
        siri: !!document.querySelector('#setSiriSteps'),
        overflow: document.documentElement.scrollWidth > window.innerWidth };
    });
  };
  const stubPrompt = (page, outcome) => page.evaluate((outcome) => {
    window.__promptCalls = 0;
    const e = new Event('beforeinstallprompt');
    e.prompt = () => { window.__promptCalls++; };
    e.userChoice = Promise.resolve({ outcome });
    window.dispatchEvent(e);
  }, outcome);

  /* 1. Phone, not installed: blue pill top-center, clean layout */
  {
    const { ctx, page } = await newPage({ touch: true });
    const s = await pillState(page);
    check('phone: install pill shows when not installed', s.show && s.visible, JSON.stringify(s));
    check('phone: pill is top-center', Math.abs(s.cx - 195) <= 2 && s.top >= 0 && s.top <= 16,
      JSON.stringify(s));
    check('phone: pill is blue with Install label + icon',
      s.bg === 'rgb(37, 99, 235)' && /Install/.test(s.text), JSON.stringify(s));
    check('phone: old banner removed, no horizontal overflow', s.bannerGone && !s.overflow,
      JSON.stringify(s));
    const geom = await page.evaluate(() => {
      const pill = document.querySelector('#installPill').getBoundingClientRect();
      const live = document.querySelector('#liveBtn').getBoundingClientRect();
      const comp = document.querySelector('#composer').getBoundingClientRect();
      return { pillBottom: pill.bottom, liveTop: live.top, composerTop: comp.top };
    });
    check('phone: pill does not cover top bar or composer',
      geom.pillBottom <= geom.liveTop + 1 && geom.pillBottom < geom.composerTop,
      JSON.stringify(geom));
    await page.screenshot({ path: path.join(__dirname, 'atlas-v5-2-mobile.png') });

    /* Android pill tap: install chooser (web app vs full app APK) */
    check('chooser hidden before pill tap', (await chooserState(page)).hidden);
    await page.click('#installPill');
    await page.waitForTimeout(150);
    let ch = await chooserState(page);
    check('Android: pill tap opens chooser with both options',
      !ch.hidden && ch.webBtn && /Install web app/.test(ch.text) &&
      /Install full app/.test(ch.text), JSON.stringify(ch));
    check('Android chooser lists the differences',
      /Same features as Atlas in your browser/.test(ch.text) &&
      /instantly/.test(ch.text) && /Updates automatically/.test(ch.text) &&
      /default assistant/.test(ch.text) && /Hey Atlas/.test(ch.text) &&
      /screen locked/.test(ch.text) && /Open apps by voice/.test(ch.text) &&
      /Message features coming/.test(ch.text), JSON.stringify(ch));
    check('Android chooser full-app option links atlas.apk (relative)',
      ch.apkHref === 'atlas.apk', JSON.stringify(ch));
    check('Android chooser fits 390px, no overflow',
      ch.sheetInView && !ch.overflow, JSON.stringify(ch));
    await page.screenshot({ path: path.join(__dirname, 'atlas-v5-2-chooser.png') });

    /* dismissible: close button, then backdrop, then Escape */
    await page.click('#chooserClose');
    await page.waitForTimeout(100);
    check('chooser dismisses via close button', (await chooserState(page)).hidden);
    await page.click('#installPill'); await page.waitForTimeout(100);
    await page.mouse.click(195, 60); /* backdrop above the sheet */
    await page.waitForTimeout(100);
    check('chooser dismisses via backdrop tap', (await chooserState(page)).hidden);
    await page.click('#installPill'); await page.waitForTimeout(100);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);
    check('chooser dismisses via Escape', (await chooserState(page)).hidden);

    /* web-app option with no native prompt: manual steps, pill stays */
    await page.click('#installPill'); await page.waitForTimeout(100);
    await page.click('#chooserWebBtn');
    await page.waitForTimeout(150);
    const steps = await page.evaluate(() => {
      const el = document.querySelector('#installSteps');
      return { hidden: el.hidden, text: el.textContent };
    });
    check('chooser web-app option (no prompt) shows Android manual steps',
      !steps.hidden && /Install app/.test(steps.text) &&
      (await chooserState(page)).hidden, JSON.stringify(steps));
    check('pill stays after showing steps', (await pillState(page)).show);
    await ctx.close();
  }

  /* 2. Captured prompt: pill tap triggers it; accept hides pill */
  {
    const { ctx, page } = await newPage({ touch: true });
    await stubPrompt(page, 'accepted');
    await page.click('#installPill');
    await page.waitForTimeout(120);
    check('Android: pill tap shows chooser, prompt not fired yet',
      !(await chooserState(page)).hidden &&
      (await page.evaluate(() => window.__promptCalls)) === 0);
    await page.click('#chooserWebBtn');
    await page.waitForTimeout(200);
    const calls = await page.evaluate(() => window.__promptCalls);
    check('chooser web-app option triggers captured beforeinstallprompt', calls === 1, 'calls=' + calls);
    check('accepted install hides pill', !(await pillState(page)).show);
    await ctx.close();
  }

  /* 3. Declined prompt: steps appear, pill stays */
  {
    const { ctx, page } = await newPage({ touch: true });
    await stubPrompt(page, 'dismissed');
    await page.click('#installPill');
    await page.waitForTimeout(120);
    await page.click('#chooserWebBtn');
    await page.waitForTimeout(200);
    const steps = await page.evaluate(() => {
      const el = document.querySelector('#installSteps');
      return { hidden: el.hidden, text: el.textContent };
    });
    check('declined prompt shows manual steps', !steps.hidden && /Install app/.test(steps.text),
      JSON.stringify(steps));
    check('pill stays after declining (keeps asking)', (await pillState(page)).show);
    await ctx.close();
  }

  /* 4. iPhone: pill + Share instructions */
  {
    const { ctx, page } = await newPage({ touch: true, ua: IPHONE_UA });
    check('iPhone: pill shows', (await pillState(page)).show);
    await page.click('#installPill');
    await page.waitForTimeout(150);
    const steps = await page.evaluate(() => {
      const el = document.querySelector('#installSteps');
      return { hidden: el.hidden, text: el.textContent };
    });
    check('iPhone: pill shows Share -> Add to Home Screen steps',
      !steps.hidden && /Share/.test(steps.text) && /Add to Home Screen/.test(steps.text),
      JSON.stringify(steps));
    check('iPhone: no Android chooser (existing flow unchanged)',
      (await chooserState(page)).hidden);
    await ctx.close();
  }

  /* 5. Chat reminders every 2 user messages (2, 4, 6), persisted,
        excluded from export + model context */
  {
    const { ctx, page } = await newPage({ touch: true });
    await page.evaluate(() => window.__atlas.setModel('atlas'));
    const qs = ['What is 2 + 2?', 'What is 3 + 3?', 'What is 4 + 4?',
                'What is 5 + 5?', 'What is 6 + 6?', 'What is 7 + 7?'];
    const counts = [];
    for (const q of qs) {
      await page.evaluate(t => window.__atlas.send(t), q);
      await page.waitForTimeout(80);
      counts.push(await reminderCount(page));
    }
    check('reminders appear after messages 2, 4, 6 (counts 0,1,1,2,2,3)',
      JSON.stringify(counts) === JSON.stringify([0, 1, 1, 2, 2, 3]),
      JSON.stringify(counts));
    const meta = await page.evaluate(() => ({
      counter: window.__atlas.installMsgCount(),
      stored: window.__atlas.chats().chats[0].messages
        .filter(m => m.kind === 'install-reminder').length,
      exportHasReminder: JSON.stringify(window.__atlas.exportData())
        .includes('install-reminder'),
      btn: !!document.querySelector('.msg.install-reminder .msg-actions button'),
      btnText: (document.querySelector('.msg.install-reminder .msg-actions button') || {}).textContent || ''
    }));
    check('global counter persisted at 6', meta.counter === 6, JSON.stringify(meta));
    check('reminders stored in chat history (visible across reloads)', meta.stored === 3,
      JSON.stringify(meta));
    check('reminders excluded from export', !meta.exportHasReminder, JSON.stringify(meta));
    check('reminder has an Install button', meta.btn && /Install/.test(meta.btnText),
      JSON.stringify(meta));

    /* reminder Install button on Android opens the chooser;
       its web-app option runs the install flow (steps here) */
    await page.click('.msg.install-reminder .msg-actions button');
    await page.waitForTimeout(150);
    check('Android: reminder Install button opens chooser',
      !(await chooserState(page)).hidden);
    await page.click('#chooserWebBtn');
    await page.waitForTimeout(150);
    const stepsShown = await page.evaluate(() =>
      !document.querySelector('#installSteps').hidden);
    check('reminder chooser web-app option shows install steps', stepsShown);

    /* model context: free-model request must not contain reminders */
    let reqBody = '';
    await page.route('https://text.pollinations.ai/**', async route => {
      reqBody = route.request().postData() || '';
      await route.fulfill({ status: 200, contentType: 'application/json',
        body: JSON.stringify({ choices: [{ message: { content: 'Stub reply.' } }] }) });
    });
    await page.evaluate(() => window.__atlas.setModel('luna'));
    await page.evaluate(() => window.__atlas.send('What is 8 + 8?'));
    await page.waitForTimeout(150);
    check('free-model context excludes install reminders',
      reqBody.length > 0 && !reqBody.includes('Quick reminder') &&
      !reqBody.includes('install-reminder'), reqBody.slice(0, 300));
    check('message 7 (odd) adds no new reminder', (await reminderCount(page)) === 3);

    /* reload: reminders + pill persist; message 8 -> 4th reminder */
    await page.reload({ waitUntil: 'load' });
    await page.waitForTimeout(450);
    check('after reload: pill back + 3 reminders still in chat',
      (await pillState(page)).show && (await reminderCount(page)) === 3);
    await page.evaluate(() => window.__atlas.setModel('atlas'));
    await page.evaluate(() => window.__atlas.send('What is 9 + 9?'));
    await page.waitForTimeout(100);
    check('message 8 after reload -> 4th reminder (counter persisted)',
      (await reminderCount(page)) === 4);
    await ctx.close();
  }

  /* 6. Desktop: no pill, no chat reminders */
  {
    const { ctx, page } = await newPage({ viewport: { width: 1280, height: 800 }, ua: DESKTOP_UA });
    check('desktop: no install pill', !(await pillState(page)).show);
    await stubPrompt(page, 'dismissed');
    await page.waitForTimeout(120);
    check('desktop: still no pill after beforeinstallprompt', !(await pillState(page)).show);
    const side = await page.evaluate(() =>
      getComputedStyle(document.querySelector('#installBtn')).display);
    check('desktop: sidebar Install app button still offered', side !== 'none', side);
    await page.click('#installBtn');
    await page.waitForTimeout(200);
    const dch = await chooserState(page);
    check('desktop: sidebar Install opens desktop chooser (web vs desktop coming soon)',
      !dch.hidden && /Install web app/.test(dch.text) &&
      /Desktop app/.test(dch.text) && /coming soon/i.test(dch.text) &&
      dch.apkHref === null &&
      /does not save or share your voice data/.test(dch.text),
      JSON.stringify(dch));
    check('desktop chooser: desktop option disabled, no dead download link',
      await page.evaluate(() => {
        const el = document.querySelector('#chooserDesktopLink');
        return !!el && el.disabled === true && !el.getAttribute('href') &&
          document.querySelectorAll('a[href*="atlas-desktop"]').length === 0;
      }));
    await page.click('#chooserClose');
    await page.waitForTimeout(120);
    await page.evaluate(() => window.__atlas.setModel('atlas'));
    await page.evaluate(() => window.__atlas.send('What is 2 + 2?'));
    await page.evaluate(() => window.__atlas.send('What is 3 + 3?'));
    await page.waitForTimeout(100);
    const meta = await page.evaluate(() => ({
      reminders: document.querySelectorAll('.msg.install-reminder').length,
      counter: window.__atlas.installMsgCount()
    }));
    check('desktop: no chat reminders, counter untouched',
      meta.reminders === 0 && meta.counter === 0, JSON.stringify(meta));
    await ctx.close();
  }

  /* 7. Installed (standalone): no pill, no reminders ever */
  {
    const { ctx, page } = await newPage({ touch: true, init: () => {
      const orig = window.matchMedia.bind(window);
      window.matchMedia = q => q.includes('display-mode: standalone')
        ? { matches: true, media: q, addEventListener() {}, removeEventListener() {} }
        : orig(q);
    }});
    check('standalone (installed): pill never shows', !(await pillState(page)).show);
    await page.evaluate(() => window.__atlas.setModel('atlas'));
    await page.evaluate(() => window.__atlas.send('What is 2 + 2?'));
    await page.evaluate(() => window.__atlas.send('What is 3 + 3?'));
    await page.waitForTimeout(100);
    check('standalone: no chat reminders', (await reminderCount(page)) === 0);
    await ctx.close();
  }

  /* 8. appinstalled: pill + reminders stop, permanently in browser */
  {
    const { ctx, page } = await newPage({ touch: true });
    check('pre-install pill visible', (await pillState(page)).show);
    await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
    await page.waitForTimeout(120);
    check('appinstalled hides pill', !(await pillState(page)).show);
    await page.evaluate(() => window.__atlas.setModel('atlas'));
    await page.evaluate(() => window.__atlas.send('What is 2 + 2?'));
    await page.evaluate(() => window.__atlas.send('What is 3 + 3?'));
    await page.waitForTimeout(100);
    check('after appinstalled: no chat reminders', (await reminderCount(page)) === 0);
    await page.reload({ waitUntil: 'load' });
    await page.waitForTimeout(450);
    check('after appinstalled, later visits stay pill-free', !(await pillState(page)).show);
    await ctx.close();
  }

  /* 9. Model picker regression (2026-12-11 bug: #topbar>div overflow:hidden
        clipped the dropdown — menu opened invisibly, taps hit the chat) */
  {
    const { ctx, page } = await newPage({ touch: true });
    check('picker: install pill visible during test', (await pillState(page)).show);
    const bb = await page.locator('#modelBtn').boundingBox();
    await page.touchscreen.tap(bb.x + bb.width / 2, bb.y + bb.height / 2);
    await page.waitForTimeout(250);
    const hit = await page.evaluate(() => {
      const item = document.querySelector('.model-item[data-model-id="atlas"]');
      const r = item.getBoundingClientRect();
      const el = document.elementFromPoint(r.left + r.width / 2, r.top + 20);
      return { open: document.querySelector('#modelMenu').classList.contains('open'),
        hitItem: !!(el && el.closest && el.closest('.model-item')),
        x: r.left + r.width / 2, y: r.top + 20 };
    });
    check('picker: dropdown opens and is actually tappable (not clipped)',
      hit.open && hit.hitItem, JSON.stringify(hit));
    await page.touchscreen.tap(hit.x, hit.y);
    await page.waitForTimeout(250);
    check('picker: tapping Atlas item switches model',
      (await page.evaluate(() => document.querySelector('#modelBtnLabel').textContent)) === 'Atlas (built-in)');
    await page.reload({ waitUntil: 'load' });
    await page.waitForTimeout(450);
    check('picker: switched model persists after reload',
      (await page.evaluate(() => document.querySelector('#modelBtnLabel').textContent)) === 'Atlas (built-in)');
    await ctx.close();
  }


  /* 11. Composer/topbar UI (Charlie 2026-12-11): slim textbox, Live in
        bottom bar, mic conjoined with input, Main chat far top-left */
  {
    const { ctx, page } = await newPage({ touch: true });
    await page.evaluate(() => window.__atlas.setModel('atlas'));
    const g = await page.evaluate(() => {
      const R = sel => document.querySelector(sel).getBoundingClientRect();
      const wrap = R('#inputWrap'), input = R('#input'), mic = R('#micBtn'),
        live = R('#liveBtn'), comp = R('#composer'), main = R('#mainChatBtn'),
        menu = R('#menuBtn'), model = R('#modelBtn'), top = R('#topbar');
      return {
        composerH: comp.height, wrapH: wrap.height, inputH: input.height,
        micInWrap: document.querySelector('#inputWrap').contains(document.querySelector('#micBtn')),
        micInside: mic.left >= wrap.left && mic.right <= wrap.right && mic.top >= wrap.top && mic.bottom <= wrap.bottom,
        micBorder: getComputedStyle(document.querySelector('#micBtn')).borderTopWidth,
        liveInComposer: document.querySelector('#composer').contains(document.querySelector('#liveBtn')),
        liveInBar: live.top >= comp.top - 1 && live.bottom <= comp.bottom + 1,
        mainFirst: document.querySelector('#topbar').firstElementChild.id === 'mainChatBtn',
        mainLeft: main.left, menuLeft: menu.left, topLeft: top.left,
        mainText: document.querySelector('#mainChatBtn').textContent.trim(),
        overflow: document.documentElement.scrollWidth > window.innerWidth,
        modelRight: model.right, vw: window.innerWidth
      };
    });
    check('ui mobile: composer slim (wrap <=48px, was ~54+)', g.wrapH <= 48 && g.inputH <= 42, JSON.stringify(g));
    check('ui mobile: mic conjoined inside input pill, no own border',
      g.micInWrap && g.micInside && g.micBorder === '0px', JSON.stringify(g));
    check('ui mobile: Live button in bottom bar', g.liveInComposer && g.liveInBar, JSON.stringify(g));
    check('ui mobile: Main chat button far top-left, before hamburger',
      g.mainFirst && g.mainLeft <= g.topLeft + 12 && g.mainLeft < g.menuLeft && /Main/.test(g.mainText),
      JSON.stringify(g));
    check('ui mobile: no horizontal overflow, model btn on screen',
      !g.overflow && g.modelRight <= g.vw, JSON.stringify(g));
    fs.mkdirSync(path.join(__dirname, '..', 'shots-ui'), { recursive: true });
    await page.screenshot({ path: path.join(__dirname, '..', 'shots-ui', 'mobile.png') });

    /* Main chat button switches back from a side chat */
    await page.evaluate(() => window.__atlas.newSideChat());
    await page.waitForTimeout(150);
    check('ui: side chat active before Main tap',
      await page.evaluate(() => window.__atlas.chats().activeId !== 'main'));
    await page.click('#mainChatBtn');
    await page.waitForTimeout(200);
    check('ui: Main chat button switches to main chat',
      await page.evaluate(() => window.__atlas.chats().activeId === 'main'
        && document.querySelector('#viewTitle').textContent === 'Main chat'
        && document.querySelector('#mainChatBtn').classList.contains('active')));

    /* hamburger still opens sidebar drawer */
    await page.click('#menuBtn');
    await page.waitForTimeout(300);
    check('ui mobile: hamburger still opens sidebar',
      await page.evaluate(() => document.body.classList.contains('side-open')));
    await page.mouse.click(370, 400); // scrim, right of the drawer
    await page.waitForTimeout(250);

    /* send a message to built-in model through the slim composer */
    await page.fill('#input', 'What is 2 + 2?');
    await page.click('#sendBtn');
    await page.waitForTimeout(600);
    check('ui: sending via composer works (built-in reply)',
      await page.evaluate(() => /4/.test(document.querySelector('#chat').textContent)));

    /* bottom-bar Live opens the Live overlay (mic may error headless) */
    await page.click('#liveBtn');
    await page.waitForTimeout(400);
    check('ui: bottom-bar Live opens Live overlay',
      await page.evaluate(() => document.querySelector('#liveOverlay').classList.contains('open')));
    await page.click('#liveEnd');
    await page.waitForTimeout(200);
    check('ui: Live End closes overlay',
      await page.evaluate(() => !document.querySelector('#liveOverlay').classList.contains('open')));
    await ctx.close();
  }
  {
    const { ctx, page } = await newPage({ viewport: { width: 1280, height: 800 }, ua: DESKTOP_UA });
    const g = await page.evaluate(() => {
      const R = sel => document.querySelector(sel).getBoundingClientRect();
      const wrap = R('#inputWrap'), main = R('#mainChatBtn'), top = R('#topbar'),
        live = R('#liveBtn'), comp = R('#composer');
      return { wrapH: wrap.height, mainFirst: document.querySelector('#topbar').firstElementChild.id === 'mainChatBtn',
        mainLeft: main.left, topLeft: top.left,
        mainLabel: document.querySelector('#mainChatBtn .mc-full').offsetParent !== null,
        liveInBar: live.top >= comp.top - 1 && live.bottom <= comp.bottom + 1,
        micInWrap: document.querySelector('#inputWrap').contains(document.querySelector('#micBtn')),
        overflow: document.documentElement.scrollWidth > window.innerWidth };
    });
    check('ui desktop: slim composer + mic conjoined + Live in bottom bar',
      g.wrapH <= 48 && g.micInWrap && g.liveInBar, JSON.stringify(g));
    check('ui desktop: Main chat far top-left with full label, no overflow',
      g.mainFirst && g.mainLeft <= g.topLeft + 18 && g.mainLabel && !g.overflow, JSON.stringify(g));
    await page.screenshot({ path: path.join(__dirname, '..', 'shots-ui', 'desktop.png') });
    await ctx.close();
  }

  /* 9b. Voice replies OFF by default (Charlie 2026-12-11, reverted); saved on respected */
  {
    const voiceState = page => page.evaluate(() => {
      document.querySelector('#navSettings').click();
      const btns = [...document.querySelectorAll('#settingsView button, #view-settings button, button')]
        .map(b => b.textContent.trim());
      return { toggle: document.querySelector('#voiceToggle').textContent.trim(),
               settingsBtn: btns.includes('Turn off') ? 'Turn off'
                          : btns.includes('Turn on') ? 'Turn on' : 'none' };
    });
    const { ctx, page } = await newPage({});
    let v = await voiceState(page);
    check('voice default: fresh profile voice replies OFF (sidebar + Settings)',
      v.toggle === 'Voice replies: off' && v.settingsBtn === 'Turn on', JSON.stringify(v));
    /* toggle on in Settings -> persists after reload */
    await page.evaluate(() => [...document.querySelectorAll('button')]
      .find(b => b.textContent.trim() === 'Turn on').click());
    await page.waitForTimeout(200);
    v = await voiceState(page);
    check('voice default: Settings toggle on reflected immediately',
      v.toggle === 'Voice replies: on' && v.settingsBtn === 'Turn off', JSON.stringify(v));
    await page.reload({ waitUntil: 'load' }); await page.waitForTimeout(400);
    v = await voiceState(page);
    check('voice default: explicit on persists after reload (not forced back off)',
      v.toggle === 'Voice replies: on' && v.settingsBtn === 'Turn off', JSON.stringify(v));
    /* toggle back off via sidebar -> persists */
    await page.evaluate(() => document.querySelector('#voiceToggle').click());
    await page.reload({ waitUntil: 'load' }); await page.waitForTimeout(400);
    v = await voiceState(page);
    check('voice default: toggled back off persists after reload',
      v.toggle === 'Voice replies: off' && v.settingsBtn === 'Turn on', JSON.stringify(v));
    await ctx.close();
  }
  {
    /* pre-existing saved profile with explicit voice:true stays on;
       saved profile with no voice field gets the default off */
    const off = await newPage({ init: () => localStorage.setItem('atlasAIProfileV1',
      JSON.stringify({ name: 'Sam', voice: true })) });
    check('voice default: legacy saved voice:true respected',
      await off.page.evaluate(() =>
        document.querySelector('#voiceToggle').textContent.trim()) === 'Voice replies: on');
    await off.ctx.close();
    const none = await newPage({ init: () => localStorage.setItem('atlasAIProfileV1',
      JSON.stringify({ name: 'Sam' })) });
    check('voice default: saved profile without voice field defaults OFF',
      await none.page.evaluate(() =>
        document.querySelector('#voiceToggle').textContent.trim()) === 'Voice replies: off');
    await none.ctx.close();
  }

  /* 12. Settings install sections per platform + AtlasNative + #live */
  {
    const { ctx, page } = await newPage({ touch: true }); /* Android */
    const s = await openSettings(page);
    check('Android Settings: Install full app button links atlas.apk',
      s.apkHref === 'atlas.apk' && /Install full app/.test(s.apkText || ''),
      JSON.stringify(s));
    check('Android Settings: brief differences + no Siri steps, no overflow',
      /default assistant/.test(s.text) && /Hey Atlas/.test(s.text) &&
      /screen locked/.test(s.text) && !s.siri && !s.overflow, JSON.stringify(s));
    await ctx.close();
  }
  {
    const { ctx, page } = await newPage({ touch: true, ua: IPHONE_UA });
    const s = await openSettings(page);
    check('iPhone Settings: Siri Shortcut steps present',
      s.siri && /Shortcuts/.test(s.text) && /Open URLs/.test(s.text) &&
      s.text.includes('https://atlas-ai-1-1.pages.dev/') &&
      /Hey Siri, Atlas/.test(s.text), JSON.stringify(s));
    check('iPhone Settings: no APK / full-app button',
      s.apkHref === null && !/Install full app/.test(s.text), JSON.stringify(s));
    await ctx.close();
  }
  {
    const { ctx, page } = await newPage({ viewport: { width: 1280, height: 800 }, ua: DESKTOP_UA });
    const s = await openSettings(page);
    check('desktop Settings: neither APK button nor Siri steps',
      s.apkHref === null && !s.siri && !/Install full app/.test(s.text),
      JSON.stringify(s));
    await ctx.close();
  }
  {
    /* Native app shell injects window.AtlasNative before load */
    const { ctx, page } = await newPage({ touch: true,
      init: () => { window.AtlasNative = { version: 1 }; } });
    check('AtlasNative: no install pill', !(await pillState(page)).show);
    check('AtlasNative: counts as installed',
      await page.evaluate(() => window.__atlas.atlasInstalled() &&
        window.__atlas.isNativeApp()));
    await page.evaluate(() => window.__atlas.setModel('atlas'));
    await page.evaluate(() => window.__atlas.send('What is 2 + 2?'));
    await page.evaluate(() => window.__atlas.send('What is 3 + 3?'));
    await page.waitForTimeout(100);
    check('AtlasNative: no chat install reminders',
      (await reminderCount(page)) === 0);
    const s = await openSettings(page);
    check('AtlasNative: Settings has no install section',
      s.apkHref === null && !s.siri, JSON.stringify(s));
    await ctx.close();
  }
  {
    /* #live on load auto-opens Live overlay, once (APK assistant) */
    const { ctx, page } = await newPage({ touch: true, hash: '#live' });
    await page.waitForTimeout(300);
    check('#live: Live overlay auto-opens on load',
      await page.evaluate(() =>
        document.querySelector('#liveOverlay').classList.contains('open')));
    await page.click('#liveEnd');
    await page.waitForTimeout(150);
    const again = await page.evaluate(() => window.__atlas.maybeOpenLiveFromHash());
    check('#live: auto-open is guarded to once only',
      again === false && await page.evaluate(() =>
        !document.querySelector('#liveOverlay').classList.contains('open')));
    await ctx.close();
    const plain = await newPage({ touch: true });
    check('no #live: Live overlay stays closed on load',
      await plain.page.evaluate(() =>
        !document.querySelector('#liveOverlay').classList.contains('open')));
    await plain.ctx.close();
  }

  /* 10. Service worker cache bump */
  {
    const sw = await (await fetch(BASE + 'sw.js')).text();
    check('service worker cache bumped to atlas-ai-v5-2', sw.includes('atlas-ai-v5-2'));
  }

  check('zero console/page errors', errors.length === 0, errors.join(' | ').slice(0, 400));
  await browser.close();
  server.close();
  console.log(`\n${pass}/${pass + fail} checks passed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
