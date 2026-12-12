/* On-device commands: open apps, settings screens, notes, and texts
   with mandatory confirmation (never auto-send). */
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

(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const BASE = `http://127.0.0.1:${server.address().port}/`;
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
      viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true,
      userAgent: ANDROID_UA, serviceWorkers: 'block',
    });
    const page = await ctx.newPage();
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', e => errors.push(String(e)));
    if (opts.init) await page.addInitScript(opts.init);
    await page.goto(BASE, { waitUntil: 'load' });
    await page.waitForTimeout(400);
    await page.evaluate(() => window.__atlas.setModel('atlas'));
    return { ctx, page };
  }
  const send = (page, text) => page.evaluate(t => window.__atlas.send(t), text);
  const lastBot = page => page.evaluate(() => {
    const msgs = window.__atlas.chats().chats[0].messages;
    const bots = msgs.filter(m => m.role === 'bot');
    return bots[bots.length - 1];
  });

  /* 1. Browser: honest fallbacks + notes + confirmation card, no send path */
  {
    const { ctx, page } = await newPage();
    await send(page, 'open YouTube');
    check('browser open app: needs full app', /needs the full Atlas app/.test((await lastBot(page)).text));
    await send(page, 'open wifi settings');
    check('browser wifi settings: needs full app', /needs the full Atlas app/.test((await lastBot(page)).text));
    await send(page, 'turn up the volume');
    check('browser volume: needs full app', /needs the full Atlas app/.test((await lastBot(page)).text));

    await send(page, 'take a note buy batteries for the Wii remote');
    check('note saved', /Noted \(#1\): buy batteries/.test((await lastBot(page)).text));
    await send(page, 'remember to water the plants');
    await send(page, 'read my notes');
    const list = (await lastBot(page)).text;
    check('notes list numbered', /1\. buy batteries/.test(list) && /2\. water the plants/.test(list), list);
    check('notes persist in localStorage', await page.evaluate(() =>
      JSON.parse(localStorage.getItem('atlasNotesV1')).length === 2));
    check('notes in export', await page.evaluate(() =>
      window.__atlas.exportData().notes.length === 2));
    await send(page, 'delete note 1');
    check('delete note by number', /Deleted note: buy batteries/.test((await lastBot(page)).text));
    await send(page, 'delete note about plants');
    check('delete note by text', /Deleted note: water the plants/.test((await lastBot(page)).text));
    await send(page, 'read my notes');
    check('notes empty state', /don't have any notes/.test((await lastBot(page)).text));

    await send(page, 'text Mom saying im gonna be late dont wait up');
    const bot = await lastBot(page);
    check('sms: confirmation, nothing sent', /Nothing has been sent/.test(bot.text) &&
      bot.kind === 'sms-confirm' && bot.smsState === 'pending', JSON.stringify(bot));
    check('sms: autocorrected exact message shown',
      bot.sms.body === "I'm going to be late don't wait up." &&
      bot.text.includes(bot.sms.body), bot.sms.body);
    const card = await page.evaluate(() => {
      const c = document.querySelector('.sms-confirm');
      if (!c) return null;
      const btns = [...c.querySelectorAll('button')];
      return { to: c.querySelector('.sms-to').value,
        body: c.querySelector('.sms-body').value,
        openDisabled: btns[0].disabled, openLabel: btns[0].textContent,
        labels: btns.map(b => b.textContent) };
    });
    check('sms card: recipient + editable exact body', !!card &&
      card.to === 'Mom' && card.body === "I'm going to be late don't wait up.",
      JSON.stringify(card));
    check('sms card browser: open disabled, cancel offered', !!card &&
      card.openDisabled && card.labels.includes('Cancel'), JSON.stringify(card));
    await page.screenshot({ path: path.join(__dirname, 'atlas-commands-sms.png') });
    await page.evaluate(() => [...document.querySelectorAll('.sms-confirm button')]
      .find(b => b.textContent === 'Cancel').click());
    await page.waitForTimeout(200);
    check('sms cancel: state + card gone', await page.evaluate(() => {
      const msgs = window.__atlas.chats().chats[0].messages;
      const m = msgs.filter(x => x.kind === 'sms-confirm').pop();
      return m.smsState === 'cancelled' && !document.querySelector('.sms-confirm');
    }));

    await send(page, 'What is 2 + 2?');
    check('normal chat not hijacked', /4/.test((await lastBot(page)).text));
    await ctx.close();
  }

  /* 2. Native bridge mock: real calls, compose only after explicit tap */
  {
    const { ctx, page } = await newPage({ init: () => {
      window.__calls = [];
      window.AtlasNative = {
        isNativeApp: () => true,
        openApp: n => { window.__calls.push(['openApp', n]); return n !== 'Nope'; },
        openSettingsScreen: n => { window.__calls.push(['openSettingsScreen', n]); return true; },
        adjustVolume: d => { window.__calls.push(['adjustVolume', d]); return 60; },
        adjustBrightness: d => { window.__calls.push(['adjustBrightness', d]); return 0; },
        hasContactsPermission: () => false,
        requestContactsPermission: () => { window.__calls.push(['requestContactsPermission']); },
        lookupContact: n => { window.__calls.push(['lookupContact', n]);
          return n === 'Mom' ? JSON.stringify({ name: 'Mom', number: '616-555-0100' }) : ''; },
        defaultSmsApp: () => 'Messages',
        composeSms: (num, body) => { window.__calls.push(['composeSms', num, body]); return true; },
      };
    }});
    const calls = () => page.evaluate(() => window.__calls);

    await send(page, 'open YouTube');
    await send(page, 'launch Spotify');
    await send(page, 'open Nope');
    check('native openApp calls + not-found honesty', JSON.stringify(await calls()) ===
      JSON.stringify([['openApp','YouTube'],['openApp','Spotify'],['openApp','Nope']]) &&
      /couldn't find an app/.test((await lastBot(page)).text), JSON.stringify(await calls()));

    await send(page, 'open wifi settings');
    await send(page, 'open bluetooth settings');
    await send(page, 'turn off wifi');
    const c1 = await calls();
    check('settings screens + wifi panel for toggle', c1.some(c => c[0] === 'openSettingsScreen' && c[1] === 'wifi') &&
      c1.some(c => c[1] === 'bluetooth') && c1.some(c => c[1] === 'wifi-panel') &&
      /doesn't let apps turn/.test((await lastBot(page)).text), JSON.stringify(c1));

    await send(page, 'turn up the volume');
    check('volume up direct + percent', /Volume up — now about 60%/.test((await lastBot(page)).text));
    await send(page, 'set volume to 40 percent');
    check('volume set percent', (await calls()).some(c => c[0] === 'adjustVolume' && c[1] === '40'));
    await send(page, 'brightness down');
    check('brightness: honest permission + settings opened',
      /special permission/.test((await lastBot(page)).text));

    /* Text with resolvable contact: NO compose until the tap */
    await send(page, 'text Mom saying im on my way');
    let bot = await lastBot(page);
    check('sms native: resolved number shown', bot.sms.number === '616-555-0100' &&
      bot.text.includes('Mom (616-555-0100)'), JSON.stringify(bot.sms));
    check('sms native: compose NOT called before confirmation',
      !(await calls()).some(c => c[0] === 'composeSms'));
    /* user edits the exact message, then taps */
    await page.evaluate(() => {
      const body = document.querySelector('.sms-body');
      body.value = 'On my way, see you at 6.';
      body.dispatchEvent(new Event('input', { bubbles: true }));
      [...document.querySelectorAll('.sms-confirm button')]
        .find(b => b.textContent.startsWith('Open in')).click();
    });
    await page.waitForTimeout(250);
    const compose = (await calls()).filter(c => c[0] === 'composeSms');
    check('sms native: compose once, exact edited text + number',
      compose.length === 1 && compose[0][1] === '616-555-0100' &&
      compose[0][2] === 'On my way, see you at 6.', JSON.stringify(compose));
    bot = await lastBot(page);
    check('sms native: opened state, Atlas did not send',
      bot.smsState === 'opened' && /Atlas didn't send anything/.test(bot.text));

    /* Unknown contact: lookup permission path, then cancel — still no compose */
    await send(page, 'send a text to Zachary saying hi there');
    bot = await lastBot(page);
    check('sms unknown contact: honest unresolved', !bot.sms.number &&
      /couldn't match that name/.test(bot.text), bot.text);
    await page.evaluate(() => [...document.querySelectorAll('.sms-confirm button')]
      .find(b => b.textContent === 'Look up contact').click());
    await page.waitForTimeout(100);
    check('sms unknown: contacts permission requested on tap',
      (await calls()).some(c => c[0] === 'requestContactsPermission'));
    await page.evaluate(() => [...document.querySelectorAll('.sms-confirm button')]
      .find(b => b.textContent === 'Cancel').click());
    await page.waitForTimeout(200);
    check('sms unknown cancelled: compose still only once',
      (await calls()).filter(c => c[0] === 'composeSms').length === 1);

    /* Two-step voice flow: recipient first, body next */
    await send(page, 'text Dad');
    check('sms two-step: asks for body', /What should the text to Dad say/.test((await lastBot(page)).text));
    await send(page, 'can you pick me up at five');
    bot = await lastBot(page);
    check('sms two-step: confirmation card from body',
      bot.kind === 'sms-confirm' && bot.sms.recipient === 'Dad' &&
      bot.sms.body === 'Can you pick me up at five.', JSON.stringify(bot.sms));
    check('sms two-step: still no compose before tap',
      (await calls()).filter(c => c[0] === 'composeSms').length === 1);
    await ctx.close();
  }

  check('zero console/page errors', errors.length === 0, errors.join(' | ').slice(0, 400));
  await browser.close();
  server.close();
  console.log(`\n${pass}/${pass + fail} checks passed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
