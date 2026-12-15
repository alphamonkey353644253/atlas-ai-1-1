/* AtlasPanels — visual panels wiring Waves 1-6 modules into the app
   (Library, playable Arcade, Everyday, Studio: voice/whisper/offline/VR/
   models/plugins/stats/tools). Browser: window.AtlasPanels.
   Node: module.exports (pure helpers only; DOM code guarded).
   All state local (localStorage atlasPanelsV1). No network, no accounts. */
(function (root) {
  'use strict';
  var KEY = 'atlasPanelsV1';
  function defaultState() {
    return { tasks: [], pantry: null, budget: null, library: [], knows: [],
      voicePresetId: 'voice-1', customVoices: [], whisper: false,
      arcadeLevel: 0, arcadeBest: 0, offlineTier: 'most', offlineMode: 'normal', offlineChoice: null,
      plugins: [], installedModels: [], focusOn: false, hyperspeed: false,
      homework: [], vrPlace: 'home-room' };
  }
  function mergeState(raw) {
    var s = defaultState();
    if (raw && typeof raw === 'object') for (var k in s) if (k in raw) s[k] = raw[k];
    return s;
  }
  /* ---- store-only ZIP writer (real .zip, no compression) ---- */
  var CRC_TABLE = null;
  function crc32(bytes) {
    if (!CRC_TABLE) { CRC_TABLE = []; for (var n = 0; n < 256; n++) { var c = n;
      for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      CRC_TABLE[n] = c >>> 0; } }
    var crc = 0xFFFFFFFF;
    for (var i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }
  function makeZip(files) { // files: [{name, text}] -> Uint8Array
    var enc = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
    var toBytes = function (s) { return enc ? enc.encode(s) :
      Uint8Array.from(unescape(encodeURIComponent(s)), function (ch) { return ch.charCodeAt(0); }); };
    var chunks = [], central = [], offset = 0;
    files.forEach(function (f) {
      var name = toBytes(f.name), data = toBytes(String(f.text || '')), crc = crc32(data);
      var head = new DataView(new ArrayBuffer(30));
      head.setUint32(0, 0x04034b50, true); head.setUint16(4, 20, true);
      head.setUint16(6, 0x0800, true); head.setUint32(14, crc, true);
      head.setUint32(18, data.length, true); head.setUint32(22, data.length, true);
      head.setUint16(26, name.length, true);
      chunks.push(new Uint8Array(head.buffer), name, data);
      var cen = new DataView(new ArrayBuffer(46));
      cen.setUint32(0, 0x02014b50, true); cen.setUint16(4, 20, true); cen.setUint16(6, 20, true);
      cen.setUint16(8, 0x0800, true); cen.setUint32(16, crc, true);
      cen.setUint32(20, data.length, true); cen.setUint32(24, data.length, true);
      cen.setUint16(28, name.length, true); cen.setUint32(42, offset, true);
      central.push(new Uint8Array(cen.buffer), name);
      offset += 30 + name.length + data.length;
    });
    var cenSize = central.reduce(function (a, c) { return a + c.length; }, 0);
    var end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true);
    end.setUint16(10, files.length, true); end.setUint32(12, cenSize, true);
    end.setUint32(16, offset, true);
    var all = chunks.concat(central, [new Uint8Array(end.buffer)]);
    var total = all.reduce(function (a, c) { return a + c.length; }, 0);
    var out = new Uint8Array(total), pos = 0;
    all.forEach(function (c) { out.set(c, pos); pos += c.length; });
    return out;
  }
  /* ---- Arcade pure game logic (canvas renders this) ---- */
  function swingInit(level) {
    var p = (level && level.params) || {};
    return { x: 40, y: 120, vx: 2.2, vy: 0, grabbing: false, anchorX: 160,
      anchorY: 30, rope: 90 + (p.ropeLength || 5) * 6, gravity: 0.28,
      score: 0, dots: [], dead: false, won: false, dist: 0,
      goal: 900 + (level ? level.index * 120 : 0), wind: (p.wind || 0) * 0.02 };
  }
  function swingStep(s, input) {
    if (s.dead || s.won) return s;
    input = input || {};
    if (input.grab && !s.grabbing) { s.grabbing = true;
      s.anchorX = s.x + 110; s.anchorY = 26; }
    if (!input.grab) s.grabbing = false;
    s.vy += s.gravity; s.vx += s.wind;
    if (s.grabbing) { // pendulum constraint toward rope length
      var dx = s.x - s.anchorX, dy = s.y - s.anchorY;
      var d = Math.hypot(dx, dy) || 1, ux = dx / d, uy = dy / d;
      var radial = s.vx * ux + s.vy * uy;
      s.vx -= radial * ux; s.vy -= radial * uy;
      s.x = s.anchorX + ux * s.rope; s.y = s.anchorY + uy * s.rope;
      s.vx += 0.06; // pump forward while swinging
    }
    s.x += s.vx; s.y += s.vy; s.dist = Math.max(s.dist, s.x);
    s.score = Math.floor(s.dist / 10);
    if (s.y > 320) s.dead = true;
    if (s.x >= s.goal) s.won = true;
    return s;
  }
  function tapInit(seed) { return { score: 0, misses: 0, round: 0,
    x: 0.5, y: 0.5, seed: seed || 7, over: false }; }
  function tapNext(s) { s.seed = (s.seed * 1103515245 + 12345) % 2147483648;
    s.x = 0.08 + (s.seed % 840) / 1000; s.seed = (s.seed * 1103515245 + 12345) % 2147483648;
    s.y = 0.1 + (s.seed % 780) / 1000; s.round++; if (s.round > 20) s.over = true; return s; }
  function tapHit(s, x, y) { var hit = Math.hypot(x - s.x, y - s.y) < 0.09;
    if (hit) s.score++; else s.misses++; return hit; }
  function puzzleInit(n) { var tiles = []; for (var i = 1; i < (n || 9); i++) tiles.push(i);
    tiles.push(0); return { tiles: tiles, moves: 0, size: Math.sqrt(n || 9) }; }
  function puzzleShuffle(s, seed) { var sd = seed || 42;
    for (var i = 0; i < 60; i++) { sd = (sd * 1103515245 + 12345) % 2147483648;
      var blank = s.tiles.indexOf(0), opts = [];
      [blank - 1, blank + 1, blank - s.size, blank + s.size].forEach(function (j) {
        if (j >= 0 && j < s.tiles.length &&
          Math.abs((j % s.size) - (blank % s.size)) + Math.abs(Math.floor(j / s.size) - Math.floor(blank / s.size)) === 1) opts.push(j); });
      var pick = opts[sd % opts.length];
      s.tiles[blank] = s.tiles[pick]; s.tiles[pick] = 0; }
    s.moves = 0; return s; }
  function puzzleMove(s, idx) { var blank = s.tiles.indexOf(0);
    var ok = Math.abs((idx % s.size) - (blank % s.size)) +
      Math.abs(Math.floor(idx / s.size) - Math.floor(blank / s.size)) === 1;
    if (ok) { s.tiles[blank] = s.tiles[idx]; s.tiles[idx] = 0; s.moves++; } return ok; }
  function puzzleSolved(s) { return s.tiles.every(function (t, i) {
    return t === (i + 1) % s.tiles.length; }); }

  var OFFLINE_OPTIONS = [
    { id: 'normal', label: 'Normal offline', blurb: 'Multi-file: Atlas caches itself in this browser (service worker). Open the website/app offline, no file to keep track of.' },
    { id: 'single-file', label: 'Single-file HTML', blurb: 'Downloads one atlas-single-file.html file to your Downloads folder. Open that file anywhere, even with no internet and no website.' }
  ];
  function downloadSingleFile() {
    return fetch('atlas-single-file.html').then(function (r) {
      if (!r.ok) throw new Error('single-file download failed: ' + r.status);
      return r.blob();
    }).then(function (blob) {
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url; a.download = 'atlas-single-file.html';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
      return { ok: true, filename: 'atlas-single-file.html', bytes: blob.size };
    });
  }
  function enableNormalOffline() {
    var assets = ['./','index.html','app.js','kb.json','dictionary.json','manifest.webmanifest','icon.svg',
      'modules/atlas-logic.js','modules/atlas-everyday.js','modules/atlas-library.js',
      'modules/atlas-voice-arcade.js','modules/atlas-offline-scaffold.js','modules/atlas-panels.js'];
    var sw = ('serviceWorker' in navigator)
      ? navigator.serviceWorker.register('sw.js').then(function(){return true;}).catch(function(){return false;})
      : Promise.resolve(false);
    return sw.then(function (registered) {
      if (!('caches' in window)) return { ok: registered, cached: 0, serviceWorker: registered };
      return caches.open('atlas-ai-v5-3').then(function (c) {
        return Promise.all(assets.map(function (u) {
          return c.add(u).then(function(){return 1;}).catch(function(){return 0;});
        })).then(function (r) {
          var n = r.reduce(function(a,b){return a+b;},0);
          return { ok: n > 0, cached: n, total: assets.length, serviceWorker: registered };
        });
      });
    });
  }
  var api = { KEY: KEY, OFFLINE_OPTIONS: OFFLINE_OPTIONS,
    downloadSingleFile: downloadSingleFile, enableNormalOffline: enableNormalOffline, defaultState: defaultState, mergeState: mergeState,
    crc32: crc32, makeZip: makeZip, swingInit: swingInit, swingStep: swingStep,
    tapInit: tapInit, tapNext: tapNext, tapHit: tapHit, puzzleInit: puzzleInit,
    puzzleShuffle: puzzleShuffle, puzzleMove: puzzleMove, puzzleSolved: puzzleSolved };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (!root || !root.document) return;
  root.AtlasPanels = api;
  /* ================= DOM panels (browser only) ================= */
  var E = root.AtlasEveryday, Lib = root.AtlasLibrary, V = root.AtlasVoiceArcade,
      O = root.AtlasOfflineScaffold, G = root.AtlasLogic;
  var state = mergeState(null);
  try { state = mergeState(JSON.parse(root.localStorage.getItem(KEY) || 'null')); } catch (e) {}
  if (!state.pantry && E) state.pantry = E.createPantry();
  if (!state.budget && E) state.budget = E.createBudget();
  function save() { try { root.localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {} }
  api.getState = function () { return state; }; api.save = save;
  function el(tag, cls, text) { var n = document.createElement(tag);
    if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function card(parent, title) { var c = el('div', 'card');
    c.appendChild(el('h3', null, title)); parent.appendChild(c); return c; }
  function btn(label, fn, cls) { var b = el('button', cls || 'set-btn', label);
    b.type = 'button'; b.addEventListener('click', fn); return b; }
  function input(ph, type) { var i = el('input', 'panel-input');
    i.type = type || 'text'; i.placeholder = ph; i.setAttribute('aria-label', ph); return i; }
  function row(parent) { var r = el('div', 'panel-row'); parent.appendChild(r); return r; }
  function note(parent, text) { parent.appendChild(el('p', 'panel-note', text)); }
  function download(name, blob) { var a = el('a'); a.href = URL.createObjectURL(blob);
    a.download = name; document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 400); }
  function speakPreview(text, preset) {
    if (!root.speechSynthesis) return;
    root.speechSynthesis.cancel();
    var u = new SpeechSynthesisUtterance(
      V ? V.stripEmojiForSpeech(text).text || text : text);
    var p = preset || {};
    u.pitch = Math.min(2, Math.max(0, p.pitch || 1));
    u.rate = Math.min(2, Math.max(0.5, (p.rate || 1) * (state.whisper ? 0.85 : 1)));
    u.volume = state.whisper ? 0.15 : (p.volume == null ? 1 : p.volume);
    root.speechSynthesis.speak(u);
  }
  api.speakPreview = speakPreview;
  /* ---------- Library panel ---------- */
  api.renderLibrary = function (body) {
    body.innerHTML = '';
    var add = card(body, 'Add to My Library');
    note(add, 'Documents auto-folder by subject; sketches stay sketches. ' +
      'Files named line* are never auto-deleted. Stored only on this device.');
    var r = row(add), title = input('Title (e.g. History homework)'),
        text = input('Text / notes (optional)');
    r.append(title, text, btn('Add', function () {
      if (!title.value.trim()) return;
      var item = Lib.createLibraryItem({ title: title.value.trim(), text: text.value });
      state.library.push(item); save(); api.renderLibrary(body);
    }));
    var fr = row(add), fileIn = input('', 'file'); fileIn.multiple = true;
    fileIn.setAttribute('aria-label', 'Upload files to library');
    fr.append(fileIn, btn('Upload', function () {
      Array.prototype.forEach.call(fileIn.files || [], function (f) {
        var item = Lib.createLibraryItem({ title: f.name, text: '' });
        item.sizeBytes = f.size; state.library.push(item);
      }); save(); api.renderLibrary(body);
    }));
    var tools = card(body, 'Library tools');
    var sr = row(tools), q = input('Search library'), results = el('div');
    sr.append(q, btn('Search', function () {
      var hits = Lib.searchLibrary(state.library, q.value);
      results.innerHTML = '';
      note(results, hits.length ? hits.map(function (h) {
        return h.title + ' — ' + h.folder; }).join('\n') : 'No matches.');
    }));
    tools.appendChild(results);
    var zr = row(tools);
    zr.append(btn('Download library zip backup', function () {
      var files = state.library.map(function (it) {
        return { name: it.folder + '/' + it.title.replace(/[\\/:*?"<>|]/g, '_') + '.txt',
                 text: it.text || it.title }; });
      files.push({ name: 'AI Files/knows-about-you.json',
        text: JSON.stringify({ entries: state.knows }, null, 2) });
      files.push({ name: 'AI Files/README.txt',
        text: 'Atlas AI Files: soul/brain descriptors live in the app; ' +
              'this backup holds your library text + knows-about-you.' });
      download('atlas-library.zip',
        new Blob([makeZip(files)], { type: 'application/zip' }));
    }), btn('Clear library (keeps line*)', function () {
      state.library = state.library.filter(function (it) {
        return !Lib.canDeleteFile({path: it.title}).allowed; });
      save(); api.renderLibrary(body);
    }, 'set-btn danger'));
    var groups = Lib.groupByFolder(state.library);
    Object.keys(groups).sort().forEach(function (folder) {
      var c = card(body, folder);
      groups[folder].forEach(function (it) {
        var rr = row(c);
        rr.append(el('span', 'panel-grow', it.title + ' · ' + it.kind +
          (Lib.isProtectedLineFile({path: it.title}) ? ' · protected line file' : '')));
        rr.append(btn('Download', function () {
          download(it.title.replace(/[\\/:*?"<>|]/g, '_') + '.txt',
            new Blob([it.text || it.title], { type: 'text/plain' })); }));
        rr.append(btn('Delete', function () {
          if (Lib.isProtectedLineFile({path: it.title}) &&
              !root.confirm('This is a protected line file. Delete anyway?')) return;
          state.library = state.library.filter(function (x) { return x.id !== it.id; });
          save(); api.renderLibrary(body);
        }, 'set-btn danger'));
      });
    });
    if (!state.library.length) note(body, 'Library is empty — add your first document or sketch above.');
    var knows = card(body, 'AI Files — what Atlas knows about you');
    note(knows, 'You can add or remove anything here. Atlas uses only this list plus your chats.');
    state.knows.forEach(function (k, i) {
      var rr = row(knows); rr.append(el('span', 'panel-grow', k));
      rr.append(btn('Remove', function () { state.knows.splice(i, 1); save();
        api.renderLibrary(body); }, 'set-btn danger'));
    });
    var kr = row(knows), kin = input('Add something Atlas should know');
    kr.append(kin, btn('Add', function () { if (kin.value.trim()) {
      state.knows.push(kin.value.trim()); save(); api.renderLibrary(body); } }));
    var rate = card(body, 'Ratings & photo tools');
    note(rate, 'Desk/drawing rating and photo/audio edit plans run on-device. ' +
      'People in photos: Atlas asks who it is — it never identifies strangers by face.');
    var drr = row(rate), deskIn = input('Desk tidiness 0-10 (your estimate)', 'number');
    var deskOut = el('div');
    drr.append(deskIn, btn('Rate desk', function () {
      var v = Math.max(0, Math.min(10, Number(deskIn.value) || 0));
      var res = Lib.rateDesk({ tidiness: v, clutter: 10 - v, lighting: 7 });
      deskOut.innerHTML = ''; note(deskOut, 'Score ' + res.score + '/100. ' +
        (res.tips || []).join(' '));
    }));
    rate.appendChild(deskOut);
  };
  /* ---------- Everyday panel ---------- */
  api.renderEveryday = function (body) {
    body.innerHTML = '';
    var brief = card(body, 'Morning summary & wind-down');
    var m = E.morningSummary({ tasks: state.tasks, now: Date.now() });
    note(brief, m.text);
    note(brief, E.windDownRoutine({}).text);
    var tasks = card(body, 'Tasks & homework');
    var tr = row(tasks), tin = input('New task (e.g. Math homework)');
    tr.append(tin, btn('Add task', function () { if (tin.value.trim()) {
      state.tasks.push(E.createTask(tin.value.trim())); save();
      api.renderEveryday(body); } }));
    state.tasks.forEach(function (t) {
      var rr = row(tasks);
      rr.append(el('span', 'panel-grow',
        (t.status === 'done' ? '✓ ' : '○ ') + t.title));
      if (t.status !== 'done') rr.append(btn('Done', function () {
        Object.assign(t, E.completeTask(t)); save(); api.renderEveryday(body); }));
      rr.append(btn('Delete', function () {
        state.tasks = state.tasks.filter(function (x) { return x.id !== t.id; });
        save(); api.renderEveryday(body); }, 'set-btn danger'));
    });
    var hr = row(tasks), hin = input('Homework lines, one per line (paste)');
    var hwOut = el('div');
    hr.append(hin, btn('Make checklist', function () {
      state.homework = E.homeworkChecklist(hin.value.replace(/; /g, '\n')).items;
      save(); api.renderEveryday(body); }));
    tasks.appendChild(hwOut);
    (state.homework || []).forEach(function (h, i) {
      var rr = row(tasks);
      rr.append(el('span', 'panel-grow', (h.done ? '✓ ' : '○ ') + h.text));
      rr.append(btn(h.done ? 'Undo' : 'Check', function () {
        state.homework[i].done = !h.done; save(); api.renderEveryday(body); }));
    });
    var timer = card(body, 'Timer');
    var tmr = row(timer), mins = input('Minutes', 'number'), tOut = el('span', 'panel-grow', '');
    var timerId = null;
    tmr.append(mins, btn('Start timer', function () {
      var end = Date.now() + Math.max(1, Number(mins.value) || 1) * 60000;
      clearInterval(timerId);
      timerId = setInterval(function () {
        var left = Math.max(0, end - Date.now());
        tOut.textContent = Math.floor(left / 60000) + ':' +
          String(Math.floor(left / 1000) % 60).padStart(2, '0') + ' left';
        if (!left) { clearInterval(timerId); tOut.textContent = '⏰ Time up!'; }
      }, 250);
    }), tOut);
    var pantry = card(body, 'Pantry, recipes & shopping');
    var pr = row(pantry), pin = input('Food (e.g. milk)'), pqty = input('Qty', 'number');
    pr.append(pin, pqty, btn('Add', function () { if (pin.value.trim()) {
      state.pantry = E.addToPantry(state.pantry, pin.value.trim(),
        Number(pqty.value) || 1); save(); api.renderEveryday(body); } }),
      btn('Use 1', function () { if (pin.value.trim()) {
        state.pantry = E.subtractFromPantry(state.pantry, pin.value.trim(), 1);
        save(); api.renderEveryday(body); } }));
    var items = E.pantryList(state.pantry);
    note(pantry, items.length ? items.map(function (i) {
      return i.name + ' ×' + i.qty; }).join(', ') : 'Pantry is empty.');
    var names = items.map(function (i) { return i.name; });
    var recs = E.recipesFromIngredients(names).filter(function (r) { return r.matched.length; });
    if (recs.length) note(pantry, 'You could make: ' + recs.slice(0, 3).map(function (r) {
      return r.name + (r.missing.length ? ' (needs ' + r.missing.join(', ') + ')' : ' ✓');
    }).join(' · '));
    var shop = E.shoppingList(state.pantry);
    if (shop.length) note(pantry, 'Shopping list: ' + shop.map(function (s) {
      return s.name || s; }).join(', '));
    var study = card(body, 'Quiz & flashcards');
    note(study, 'Paste notes like "Capital of Japan: Tokyo" one per line, then quiz yourself.');
    var qr = row(study), qin = input('Notes (term: definition; separate with ; )');
    var qOut = el('div');
    qr.append(qin, btn('Make quiz', function () {
      var cards = E.flashcardsFromText(qin.value.replace(/; /g, '\n'));
      var quiz = E.makeQuiz(cards); qOut.innerHTML = '';
      if (!quiz.length) { note(qOut, 'No cards found — use "term: definition".'); return; }
      quiz.forEach(function (q, i) {
        var rr = row(qOut); rr.append(el('span', 'panel-grow', (i + 1) + '. ' + q.question));
        rr.append(btn('Show answer', function () {
          rr.append(el('span', 'panel-grow', '→ ' + q.answer)); }));
      });
    }));
    study.appendChild(qOut);
    var money = card(body, 'Budget');
    var totals = E.budgetTotals(state.budget);
    note(money, 'Balance $' + totals.balance.toFixed(2) + ' · in $' +
      totals.income.toFixed(2) + ' · out $' + totals.expense.toFixed(2));
    var br = row(money), blabel = input('What'), bamt = input('Amount (+in / -out)', 'number');
    br.append(blabel, bamt, btn('Add entry', function () {
      state.budget = E.addBudgetEntry(state.budget,
        { label: blabel.value || 'entry', amount: Number(bamt.value) || 0 });
      save(); api.renderEveryday(body); }));
    var focus = card(body, 'Focus guard & story co-writer');
    var fr2 = row(focus);
    fr2.append(el('span', 'panel-grow', 'Focus guard: ' + (state.focusOn ? 'ON' : 'off')),
      btn(state.focusOn ? 'Turn off' : 'Turn on', function () {
        state.focusOn = !state.focusOn; save(); api.renderEveryday(body); }));
    var frr = row(focus), fin = input('Site/app to check (e.g. youtube)'), fOut = el('div');
    frr.append(fin, btn('Check', function () {
      var d = E.focusGuardDecision({ target: fin.value, focusOn: state.focusOn });
      fOut.innerHTML = ''; note(fOut, d.action.toUpperCase() + ' — ' + d.reason);
    }));
    focus.appendChild(fOut);
    note(focus, 'Honest ceiling: in the web app this is advice + checklists; ' +
      'blocking other apps needs the full Android app / device settings.');
    var srr = row(focus), sin = input('Story opening…'), sOut = el('div');
    srr.append(sin, btn('Continue story', function () {
      var s = E.storyContinue(sin.value); sOut.innerHTML = '';
      note(sOut, s.starter + '…\n' + s.prompts.join('\n'));
    }));
    focus.appendChild(sOut);
  };
  /* ---------- Arcade panel (playable) ---------- */
  var arcadeCleanup = null;
  api.renderArcade = function (body) {
    if (arcadeCleanup) { arcadeCleanup(); arcadeCleanup = null; }
    body.innerHTML = '';
    var engine = V.createLevelEngine('atlas');
    engine.ensureAhead(state.arcadeLevel);
    var level = engine.get(state.arcadeLevel);
    var head = card(body, 'Atlas Arcade — Level ' + level.number + ' (' + level.type + ')');
    note(head, 'First 10 levels generated; more generate when you are 2 from the end ' +
      '(currently ' + engine.count() + ' ready). Best score: ' + state.arcadeBest + '.');
    var tabs = row(head);
    var stage = el('div', 'arcade-stage'); body.appendChild(stage);
    function showSwing() {
      stage.innerHTML = '';
      var c = card(stage, 'Stickman Swing — hold SPACE / press-and-hold to grab, release to fly');
      var canvas = el('canvas', 'arcade-canvas'); canvas.width = 720; canvas.height = 340;
      canvas.setAttribute('aria-label', 'Stickman swing game canvas');
      c.appendChild(canvas);
      var status = el('p', 'panel-note', 'Reach the flag. Falling ends the run.');
      c.appendChild(status);
      var s = swingInit(level), grab = false, raf = 0, alive = true, started = false;
      var ctx = canvas.getContext('2d');
      function draw() {
        ctx.fillStyle = '#0d1526'; ctx.fillRect(0, 0, 720, 340);
        var cam = Math.max(0, s.x - 180);
        ctx.fillStyle = '#1d3a2a'; ctx.fillRect(0, 320, 720, 20);
        ctx.strokeStyle = '#ffd166'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(s.goal - cam, 320); ctx.lineTo(s.goal - cam, 240); ctx.stroke();
        ctx.fillStyle = '#ffd166'; ctx.fillRect(s.goal - cam, 240, 34, 20);
        if (s.grabbing) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
          ctx.beginPath(); ctx.moveTo(s.anchorX - cam, s.anchorY);
          ctx.lineTo(s.x - cam, s.y); ctx.stroke(); }
        ctx.fillStyle = '#fff'; ctx.beginPath();
        ctx.arc(s.x - cam, s.y - 14, 9, 0, 7); ctx.fill();
        ctx.strokeStyle = '#fff'; ctx.lineWidth = 4; ctx.beginPath();
        ctx.moveTo(s.x - cam, s.y - 5); ctx.lineTo(s.x - cam, s.y + 16);
        ctx.moveTo(s.x - cam, s.y + 16); ctx.lineTo(s.x - cam - 11, s.y + 32);
        ctx.moveTo(s.x - cam, s.y + 16); ctx.lineTo(s.x - cam + 11, s.y + 32);
        ctx.moveTo(s.x - cam, s.y + 2); ctx.lineTo(s.x - cam + (s.grabbing ? 14 : -12), s.y - 10);
        ctx.stroke();
        ctx.fillStyle = '#fff'; ctx.font = '16px system-ui';
        ctx.fillText('Score ' + s.score + ' · Level ' + level.number, 14, 24);
      }
      function frame() {
        if (!alive) return;
        if (grab) started = true;
        if (started) swingStep(s, { grab: grab });
        draw();
        if (!started) { ctx.fillStyle = '#fff'; ctx.font = 'bold 22px system-ui';
          ctx.fillText('Hold SPACE / press-and-hold to start swinging', 90, 170); }
        if (s.won || s.dead) {
          state.arcadeBest = Math.max(state.arcadeBest, s.score);
          if (s.won) { state.arcadeLevel++; engine.ensureAhead(state.arcadeLevel); }
          save();
          status.textContent = s.won ? '🎉 Level complete! Score ' + s.score +
            '. Tap Next level.' : '💥 You fell. Score ' + s.score + '. Try again!';
          return;
        }
        raf = requestAnimationFrame(frame);
      }
      var down = function (e) { if (e.code === 'Space') { grab = true; e.preventDefault(); } };
      var up = function (e) { if (e.code === 'Space') grab = false; };
      document.addEventListener('keydown', down);
      document.addEventListener('keyup', up);
      canvas.addEventListener('pointerdown', function () { grab = true; });
      root.addEventListener('pointerup', function () { grab = false; });
      arcadeCleanup = function () { alive = false; cancelAnimationFrame(raf);
        document.removeEventListener('keydown', down);
        document.removeEventListener('keyup', up); };
      var ctl = row(c);
      ctl.append(btn('Restart level', function () { api.renderArcade(body); }),
        btn('Next level', function () { api.renderArcade(body); }));
      frame();
    }
    function showTap() {
      stage.innerHTML = '';
      var c = card(stage, 'Red Dot Tap — tap the red dot 20 times');
      var area = el('div', 'tap-area'); area.setAttribute('role', 'button');
      area.setAttribute('aria-label', 'Red dot tap game area');
      var dot = el('div', 'tap-dot'); area.appendChild(dot); c.appendChild(area);
      var status = el('p', 'panel-note', 'Tap the dot!'); c.appendChild(status);
      var s = tapNext(tapInit(Date.now() % 100000));
      function place() { dot.style.left = (s.x * 100) + '%'; dot.style.top = (s.y * 100) + '%'; }
      place();
      area.addEventListener('pointerdown', function (e) {
        var r = area.getBoundingClientRect();
        var hit = tapHit(s, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
        status.textContent = (hit ? 'Hit! ' : 'Miss. ') + 'Score ' + s.score +
          '/' + s.round + ' · misses ' + s.misses;
        if (s.round >= 20) { status.textContent += ' — Game over!';
          state.arcadeBest = Math.max(state.arcadeBest, s.score * 5); save(); return; }
        tapNext(s); place();
      });
    }
    function showPuzzle() {
      stage.innerHTML = '';
      var c = card(stage, 'Sliding Puzzle — tap a tile next to the blank');
      var grid = el('div', 'puzzle-grid'); c.appendChild(grid);
      var status = el('p', 'panel-note', ''); c.appendChild(status);
      var s = puzzleShuffle(puzzleInit(9), Date.now() % 100000);
      function paint() {
        grid.innerHTML = '';
        s.tiles.forEach(function (t, i) {
          var b = btn(t ? String(t) : '', function () {
            if (puzzleMove(s, i)) paint();
          }, 'puzzle-tile' + (t ? '' : ' blank'));
          grid.appendChild(b);
        });
        status.textContent = puzzleSolved(s) ? '🎉 Solved in ' + s.moves + ' moves!'
          : 'Moves: ' + s.moves;
      }
      paint();
      row(c).append(btn('Shuffle', function () {
        s = puzzleShuffle(puzzleInit(9), Date.now() % 100000); paint(); }));
    }
    tabs.append(btn('🕸 Stickman Swing', showSwing), btn('🔴 Red Dot Tap', showTap),
      btn('🧩 Puzzle', showPuzzle));
    note(head, 'Phone: press-and-hold / tap. Computer: SPACE + mouse. ' +
      'Installed-app launcher needs the full Android app (web cannot list your apps).');
    showSwing();
  };
  /* ---------- Studio: voice, offline, VR, models, plugins, tools ---------- */
  api.renderStudio = function (body) {
    body.innerHTML = '';
    var voice = card(body, 'Voices & whisper mode (' + V.VOICE_PRESETS.length + ' voices)');
    var vr = row(voice);
    vr.append(el('span', 'panel-grow', 'Whisper mode: ' + (state.whisper ? 'ON' : 'off') +
      ' (Atlas whispers back, quieter + slower)'),
      btn(state.whisper ? 'Stop whispering' : 'Whisper to me', function () {
        state.whisper = !state.whisper; save(); api.renderStudio(body);
        speakPreview(state.whisper ? 'Okay, whispering now.' : 'Normal voice back on.',
          V.getVoicePreset(state.voicePresetId));
      }));
    var grid = el('div', 'voice-grid'); voice.appendChild(grid);
    V.VOICE_PRESETS.concat(state.customVoices).forEach(function (p) {
      var b = btn((state.voicePresetId === p.id ? '✓ ' : '') + p.name, function () {
        state.voicePresetId = p.id; save(); api.renderStudio(body);
        speakPreview('Hi, I am Atlas. This is my ' + p.name + ' voice.', p);
      }, 'voice-chip');
      grid.appendChild(b);
    });
    note(voice, 'Offline uses one simple voice to stay small. ' +
      'Emojis are never pronounced — they only set the mood.');
    var designer = card(body, 'Voice designer');
    var sliders = {};
    ['pitch', 'pace', 'warmth'].forEach(function (k) {
      var rr = row(designer); rr.append(el('span', 'panel-grow', k));
      var sl = input(k, 'range'); sl.min = 0; sl.max = 100; sl.value = 50;
      sliders[k] = sl; rr.append(sl);
    });
    var dr = row(designer), dname = input('Custom voice name');
    dr.append(dname, btn('Preview & save custom voice', function () {
      var v = V.designVoiceFromSliders({ pitch: sliders.pitch.value / 100,
        pace: sliders.pace.value / 100, warmth: sliders.warmth.value / 100 });
      v.id = 'custom-' + Date.now(); v.name = dname.value.trim() || 'My Voice';
      state.customVoices.push(v); state.voicePresetId = v.id; save();
      speakPreview('This is my custom voice. How does it sound?', v);
      api.renderStudio(body);
    }));
    var offline = card(body, 'Offline mode');
    Object.keys(O.OFFLINE_TIERS).forEach(function (id) {
      var t = O.OFFLINE_TIERS[id], rr = row(offline);
      rr.append(el('span', 'panel-grow', (state.offlineTier === id ? '✓ ' : '') +
        t.label + ' — ' + t.blurb + ' (' + t.sizesMB[state.offlineMode] + ' MB, ' +
        state.offlineMode + ')'));
      rr.append(btn('Choose', function () { state.offlineTier = id; save();
        api.renderStudio(body); }));
    });
    var mr = row(offline);
    ['fast', 'normal', 'deep'].forEach(function (mode) {
      mr.append(btn((state.offlineMode === mode ? '✓ ' : '') + mode, function () {
        state.offlineMode = mode; save(); api.renderStudio(body); }));
    });
    note(offline, 'Pick ONE of two ways to use Atlas offline:');
    var status = el('div', 'panel-note', state.offlineChoice ?
      'Chosen: ' + state.offlineChoice : 'Not set up yet.');
    OFFLINE_OPTIONS.forEach(function (opt) {
      var rr = row(offline);
      rr.append(el('span', 'panel-grow', (state.offlineChoice === opt.id ? '✓ ' : '') +
        opt.label + ' — ' + opt.blurb));
      rr.append(btn(opt.id === 'single-file' ? 'Download single-file HTML' : 'Turn on normal offline',
        function () {
          status.textContent = 'Working…';
          var job = opt.id === 'single-file' ? downloadSingleFile() : enableNormalOffline();
          job.then(function (r) {
            state.offlineChoice = opt.id; save();
            status.textContent = opt.id === 'single-file'
              ? 'Downloaded atlas-single-file.html (' + Math.round(r.bytes/1024) + ' KB) — check your Downloads folder, then open that file offline.'
              : 'Normal offline on: cached ' + r.cached + '/' + r.total + ' files in this browser. Open Atlas offline from the same website/app.';
          }).catch(function (e) { status.textContent = 'Failed: ' + e.message; });
        }));
    });
    offline.append(status);
    note(offline, 'Trip flow: tell Atlas trip length + storage in chat ("offline mode") for a recommendation.');
    var vrCard = card(body, 'VR goggle view');
    note(vrCard, 'Split-screen stereo for phone-in-goggles. Camera passthrough is ' +
      'ask-first and only while VR is on; without a camera you get a virtual place. ' +
      'No gyroscope needed — camera tracking is the plan (unproven on Moto G Play). ' +
      'Steam/Quest VR was dropped.');
    var placeRow = row(vrCard);
    O.VR_PLACES.concat([{ id: 'moon', label: '🌕 Moon' }]).forEach(function (p) {
      placeRow.append(btn((state.vrPlace === p.id ? '✓ ' : '') + p.label, function () {
        state.vrPlace = p.id; save(); api.renderStudio(body); }));
    });
    row(vrCard).append(btn('Enter VR goggle view', function () { enterVR(state.vrPlace); }));
    var models = card(body, 'Models (Auto)');
    var picker = O.modelPickerState(state.installedModels);
    note(models, picker.visible ? 'Installed: ' + state.installedModels.join(', ')
      : 'Auto model is on. The picker stays hidden until you install a model.');
    O.MODEL_FAMILIES.forEach(function (m) {
      var rr = row(models);
      rr.append(el('span', 'panel-grow', m.label + ' · ' + m.license + ' · ' +
        (m.sizeMB ? m.sizeMB + ' MB' : 'built-in')));
      if (!m.installed && state.installedModels.indexOf(m.id) < 0)
        rr.append(btn('Mark installed (desktop/full app)', function () {
          state.installedModels.push(m.id); save(); api.renderStudio(body); }));
    });
    note(models, 'Honest ceiling: big models run in the desktop/full install ' +
      '(Ollama on your computer), not inside this web page.');
    var plugins = card(body, 'Plugin store (data-only, permission-checked)');
    var catalog = [
      { id: 'homework-helper', name: 'Homework Helper', version: '1.0',
        description: 'Checklists + tutor prompts', permissions: ['tasks'] },
      { id: 'pantry-plus', name: 'Pantry Plus', version: '1.0',
        description: 'Recipe ideas from your pantry', permissions: ['pantry'] },
      { id: 'arcade-pack', name: 'Arcade Pack', version: '1.0',
        description: 'Extra level themes', permissions: ['arcade'] }];
    catalog.forEach(function (p) {
      var rr = row(plugins), installed = state.plugins.some(function (x) { return x.id === p.id; });
      rr.append(el('span', 'panel-grow', p.name + ' — ' + p.description +
        ' (permissions: ' + p.permissions.join(', ') + ')'));
      rr.append(btn(installed ? 'Uninstall' : 'Install', function () {
        if (installed) state.plugins = state.plugins.filter(function (x) { return x.id !== p.id; });
        else { var res = E.installPlugin(E.createPluginStore(state.plugins), p);
          if (res.ok) state.plugins = res.store.installed; }
        save(); api.renderStudio(body);
      }));
    });
    var tools = card(body, 'Writing tools, stats & settings extras');
    var sr = row(tools), sin = input('Paste text to summarize / fix grammar'), sOut = el('div');
    sr.append(sin, btn('Summarize', function () { sOut.innerHTML = '';
        note(sOut, G.summarize(sin.value, 3) || 'Nothing to summarize.'); }),
      btn('Fix grammar', function () { var r = G.grammarFix(sin.value);
        sOut.innerHTML = ''; note(sOut, r.text + (r.changes.length ?
          '\n(' + r.changes.length + ' fixes)' : '\n(No fixes needed.)')); }));
    tools.appendChild(sOut);
    var stats = G.hiddenStats({ memories: state.knows.concat(state.library), habits: [] });
    note(tools, 'Hidden stats: ' + stats.thingsKnown + ' things known · ' +
      stats.habitPoints + ' habit points · level ' + stats.level + '.');
    var hr = row(tools);
    hr.append(el('span', 'panel-grow', 'Hyperspeed (fast testing answers): ' +
      (state.hyperspeed ? 'ON' : 'off')),
      btn(state.hyperspeed ? 'Turn off' : 'Turn on', function () {
        state.hyperspeed = !state.hyperspeed; save(); api.renderStudio(body); }));
    note(tools, 'Device settings, notification manager, Atlas email (Gmail sign-in), ' +
      'and app launching need the full Android app — the web page cannot change ' +
      'phone settings or read your mail. Nothing here fakes those.');
  };
  function enterVR(place) {
    var overlay = el('div', 'vr-overlay'); overlay.id = 'vrOverlay';
    var label = place === 'moon' ? '🌕 Moon' : place;
    [0, 1].forEach(function () {
      var eye = el('div', 'vr-eye');
      eye.append(el('div', 'vr-place', label),
        el('div', 'vr-hud', 'Atlas HUD · ' + new Date().toLocaleTimeString() +
          ' · say "Hey Atlas" · tap ✕ to exit'));
      overlay.appendChild(eye);
    });
    var exit = btn('✕ Exit VR', function () { overlay.remove(); }, 'vr-exit');
    overlay.appendChild(exit);
    var camBtn = btn('📷 Camera passthrough (ask-first)', function () {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        camBtn.textContent = 'Camera not available in this browser'; return; }
      navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
        .then(function (stream) {
          overlay.querySelectorAll('.vr-eye').forEach(function (eye) {
            var v = document.createElement('video');
            v.autoplay = true; v.playsInline = true; v.muted = true;
            v.srcObject = stream; v.className = 'vr-cam';
            eye.insertBefore(v, eye.firstChild);
          });
          camBtn.textContent = 'Camera on (this session only)';
          exit.addEventListener('click', function () {
            stream.getTracks().forEach(function (t) { t.stop(); }); });
        })
        .catch(function () { camBtn.textContent = 'Camera permission denied — virtual place stays'; });
    }, 'vr-cam-btn');
    overlay.appendChild(camBtn);
    document.body.appendChild(overlay);
  }
  api.enterVR = enterVR;
})(typeof window !== 'undefined' ? window : null);
