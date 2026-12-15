/* Atlas Offline (Wave 6) + honest scaffolds Waves 7-10. Pure logic/descriptors,
   no deps/secrets, NO fake capabilities: APK-only / sign-in-required is labelled.
   Browser: window.AtlasOfflineScaffold   Node: module.exports */
(function (root) {
  'use strict';
  var clamp = function (v, lo, hi) { v = Number(v); if (!isFinite(v)) v = lo; return Math.min(hi, Math.max(lo, v)); };

  /* ---------- Wave 6: offline tiers + depth modes ---------- */
  // Size estimates are planning estimates (MB), labelled as such to the user.
  var OFFLINE_TIERS = {
    full:    { id: 'full', label: 'Full', blurb: 'Everything Atlas can do offline: brain, voice, arcade, library.',
               sizesMB: { fast: 450, normal: 1200, deep: 3200 } },
    most:    { id: 'most', label: 'Most', blurb: 'Brain + voice + arcade; big library/media left online.',
               sizesMB: { fast: 220, normal: 650, deep: 1600 } },
    limited: { id: 'limited', label: 'Limited', blurb: 'Small brain + one simple voice; essentials only.',
               sizesMB: { fast: 60, normal: 180, deep: 420 } }
  };
  var DEPTH_MODES = {
    fast:   { id: 'fast', label: 'Fast', blurb: 'Quick answers, smallest download, least storage.', speed: 'fastest', quality: 'basic' },
    normal: { id: 'normal', label: 'Normal', blurb: 'Balanced speed, quality and size.', speed: 'medium', quality: 'good' },
    deep:   { id: 'deep', label: 'Deep', blurb: 'Biggest brain, slowest, best offline answers.', speed: 'slowest', quality: 'best' }
  };
  function estimateOfflineSize(tier, mode) {
    var t = OFFLINE_TIERS[tier], m = DEPTH_MODES[mode];
    if (!t || !m) return { ok: false, error: 'Unknown tier or mode. Tiers: full/most/limited. Modes: fast/normal/deep.' };
    var mb = t.sizesMB[mode];
    return { ok: true, tier: tier, mode: mode, sizeMB: mb, sizeGB: Math.round(mb / 1024 * 100) / 100,
      isEstimate: true, note: 'Planning estimate — actual download size is shown before downloading.' };
  }
  function recommendOffline(opts) {
    opts = opts || {};
    var freeMB = opts.freeMB != null ? opts.freeMB : Infinity;
    var days = opts.daysOffline || 1;
    var want = days >= 5 ? ['full', 'deep'] : days >= 2 ? ['most', 'normal'] : ['limited', 'normal'];
    var order = [['full','deep'],['full','normal'],['most','deep'],['most','normal'],['most','fast'],
                 ['limited','deep'],['limited','normal'],['limited','fast']];
    var start = order.findIndex(function (p) { return p[0] === want[0] && p[1] === want[1]; });
    for (var i = start; i < order.length; i++) {
      var est = estimateOfflineSize(order[i][0], order[i][1]);
      if (est.sizeMB <= freeMB * 0.9) return { tier: order[i][0], mode: order[i][1], sizeMB: est.sizeMB,
        fits: true, reason: days >= 5 ? 'Long trip: biggest offline brain that fits.' : days >= 2 ? 'Multi-day: balanced pack.' : 'Short trip: essentials pack.' };
    }
    return { tier: 'limited', mode: 'fast', sizeMB: estimateOfflineSize('limited', 'fast').sizeMB, fits: false,
      reason: 'Even the smallest pack may not fit — free up space first.' };
  }

  /* ---------- Wave 6: trip flow ---------- */
  function tripQuestions() {
    return [
      { id: 'days', question: 'How many days will you be offline?', type: 'number' },
      { id: 'wifi', question: 'Any Wi-Fi at all (hotel, cruise, school)?', type: 'choice', choices: ['none', 'sometimes', 'daily'] },
      { id: 'freeMB', question: 'How much free space does this device have?', type: 'number', unit: 'MB' },
      { id: 'needs', question: 'What do you need most offline?', type: 'multi', choices: ['chat', 'homework', 'games', 'voice', 'library'] }
    ];
  }
  function planTrip(answers) {
    answers = answers || {};
    var days = Math.max(0, Number(answers.days) || 0);
    var kind = days <= 2 ? 'short' : 'long';
    var rec = recommendOffline({ daysOffline: days, freeMB: answers.freeMB });
    var steps = kind === 'short'
      ? ['Download the ' + rec.tier + '/' + rec.mode + ' pack on Wi-Fi before you leave.',
         'Open Atlas once offline (airplane mode) to check it works.',
         'Charge the device; offline voice uses more battery.']
      : ['Download the ' + rec.tier + '/' + rec.mode + ' pack on Wi-Fi — this is the big one, start early.',
         'Also save any library items / homework files you will need.',
         'Test in airplane mode: chat, voice, and one arcade level.',
         'Bring a charger/power bank; plan a top-up download if Wi-Fi appears.',
         'Set whisper mode + notifications so Atlas stays quiet when it should.'];
    if (answers.wifi && answers.wifi !== 'none') steps.push('Wi-Fi is available ' + answers.wifi + ' — Atlas can top up / sync then; no need to over-download.');
    return { kind: kind, days: days, tier: rec.tier, mode: rec.mode, sizeMB: rec.sizeMB, fits: rec.fits,
      reason: rec.reason, steps: steps,
      checklist: ['pack downloaded', 'airplane-mode test passed', 'charger packed', 'needed files saved'] };
  }

  /* ---------- Wave 6: single-file builder helpers ---------- */
  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function escapeScript(s) { // keep inlined JS from closing its own <script> tag
    return String(s == null ? '' : s).replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');
  }
  function escapeStyle(s) { return String(s == null ? '' : s).replace(/<\/style/gi, '<\\/style'); }
  function dataUri(mime, base64) { return 'data:' + (mime || 'application/octet-stream') + ';base64,' + String(base64 || ''); }
  function buildSingleFile(opts) {
    opts = opts || {};
    var assets = opts.assets || {}; // name -> data URI (already encoded by caller)
    var body = String(opts.bodyHtml || '');
    Object.keys(assets).forEach(function (name) { body = body.split(name).join(assets[name]); });
    var html = '<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n' +
      '<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>' + escapeHtml(opts.title || 'Atlas') + '</title>\n' +
      (opts.css ? '<style>\n' + escapeStyle(opts.css) + '\n</style>\n' : '') + '</head>\n<body>\n' + body + '\n' +
      (opts.js ? '<script>\n' + escapeScript(opts.js) + '\n</' + 'script>\n' : '') + '</body>\n</html>\n';
    return { html: html, bytes: html.length, externalRefs: findExternalRefs(html) };
  }
  function findExternalRefs(html) {
    var refs = [], re = /(?:src|href)\s*=\s*["'](https?:\/\/[^"']+|\/\/[^"']+)["']/gi, m;
    while ((m = re.exec(String(html || '')))) refs.push(m[1]);
    return refs;
  }

  /* ---------- Wave 6: brain-shard manifest / stream plan ---------- */
  function brainShardManifest(opts) {
    opts = opts || {};
    var totalMB = opts.totalMB || estimateOfflineSize(opts.tier || 'most', opts.mode || 'normal').sizeMB || 650;
    var shardMB = opts.shardMB || 64;
    var count = Math.max(1, Math.ceil(totalMB / shardMB));
    var shards = [];
    for (var i = 0; i < count; i++) {
      shards.push({ index: i, name: 'brain-shard-' + String(i).padStart(3, '0') + '.zip',
        sizeMB: Math.min(shardMB, totalMB - i * shardMB),
        // descriptors only — caller supplies real URLs/checksums from the release manifest
        url: null, checksum: null, status: 'pending' });
    }
    return { tier: opts.tier || 'most', mode: opts.mode || 'normal', totalMB: totalMB, shardMB: shardMB, shards: shards };
  }
  function streamPlan(manifest, opts) {
    opts = opts || {};
    return {
      steps: ['fetch shard', 'verify checksum', 'unzip in memory', 'load into brain', 'delete shard on exit'],
      concurrency: clamp(opts.concurrency || 2, 1, 4),
      unzipInMemory: true, writeShardsToDisk: false, deleteOnExit: true,
      resumable: true, order: (manifest.shards || []).map(function (s) { return s.index; }),
      note: 'Shards are descriptors here; real URLs/checksums come from the release manifest. Nothing is fetched by this module.'
    };
  }
  /* progress + chime state */
  function createProgress(total) {
    return { total: Math.max(1, total || 1), done: 0, percent: 0, chimedAt: [], complete: false };
  }
  function updateProgress(state, done) {
    var s = { total: state.total, done: clamp(done, 0, state.total), chimedAt: state.chimedAt.slice() };
    s.percent = Math.floor(s.done / s.total * 100);
    s.complete = s.done >= s.total;
    var chime = null;
    [25, 50, 75, 100].forEach(function (mark) {
      if (s.percent >= mark && s.chimedAt.indexOf(mark) < 0) { s.chimedAt.push(mark); chime = mark === 100 ? 'complete' : 'milestone-' + mark; }
    });
    return { state: s, chime: chime };
  }

  /* ---------- Wave 7: native capability registry (honest labels) ---------- */
  // platform: 'web' | 'apk-only' | 'both'. availableInWeb is never faked.
  var NATIVE_CAPABILITIES = [
    { id: 'notification-manager', label: 'Notification manager', platform: 'apk-only', requires: 'Android notification-listener permission', note: 'A web page cannot read other apps\' notifications.' },
    { id: 'launcher-icons', label: 'Launcher / home-screen icons', platform: 'apk-only', requires: 'Android launcher role', note: 'Web can only suggest "Add to Home Screen".' },
    { id: 'device-settings', label: 'Device settings control', platform: 'apk-only', requires: 'Android settings permissions', note: 'Web cannot change system settings.' },
    { id: 'pod', label: 'Atlas Pod (always-on companion)', platform: 'apk-only', requires: 'Foreground service + mic permission', note: 'Browsers stop background mic/listening.' },
    { id: 'dnd', label: 'Do Not Disturb control', platform: 'apk-only', requires: 'Android DND policy access', note: 'Web cannot toggle system DND.' },
    { id: 'adblock', label: 'System-wide ad blocking', platform: 'apk-only', requires: 'VPN/DNS permission (user-approved)', note: 'Web page cannot filter other apps\' traffic.' },
    { id: 'tv-mode', label: 'TV mode', platform: 'both', requires: 'Big-screen layout; APK for TV remote keys', note: 'Web: large-text layout works; remote D-pad needs APK/TV browser.' },
    { id: 'ble', label: 'Bluetooth LE devices', platform: 'both', requires: 'Web Bluetooth (Chrome, user gesture) or APK BLE permission', note: 'Web Bluetooth is limited and prompt-gated.' },
    { id: 'vault', label: 'Secrets vault', platform: 'apk-only', requires: 'Android Keystore', note: 'Never store secrets in web localStorage; web uses sign-in flows only.' },
    { id: 'gmail', label: 'Gmail', platform: 'both', requires: 'Google OAuth sign-in by the user', signInRequired: true, note: 'No access without the user signing in and granting scopes. Never faked.' },
    { id: 'wake-word', label: '"Hey Atlas" wake word', platform: 'apk-only', requires: 'Mic permission, opt-in, on-device detection', note: 'Web cannot listen in the background.' },
    { id: 'offline-pack', label: 'Offline pack', platform: 'both', requires: 'Download on Wi-Fi first', note: 'Web: cached files; APK: full pack.' }
  ];
  function capability(id) {
    for (var i = 0; i < NATIVE_CAPABILITIES.length; i++) if (NATIVE_CAPABILITIES[i].id === id) {
      var c = Object.assign({}, NATIVE_CAPABILITIES[i]);
      c.availableInWeb = c.platform !== 'apk-only';
      return c;
    }
    return null;
  }
  function capabilitiesFor(platform) { // 'web' | 'apk'
    return NATIVE_CAPABILITIES.filter(function (c) {
      return platform === 'apk' ? true : c.platform !== 'apk-only';
    }).map(function (c) { return capability(c.id); });
  }
  function honestCapabilityMessage(id, platform) {
    var c = capability(id);
    if (!c) return 'Unknown capability.';
    if (platform === 'web' && c.platform === 'apk-only')
      return c.label + ' needs the Atlas APK (' + c.requires + '). It cannot work in the web version — ' + c.note;
    if (c.signInRequired) return c.label + ' needs you to sign in first (' + c.requires + '). Atlas has no access until you do.';
    return c.label + ' is available on ' + platform + ' (' + c.requires + ').';
  }

  /* ---------- Wave 8: computer bot / watcher descriptors ---------- */
  var WATCHER = { id: 'atlas-watcher', updatesItself: false, neverUpdates: true,
    role: 'Watches the main Atlas app; restarts it if it crashes; applies updates to the MAIN app only.',
    rationale: 'A watcher that updates itself can corrupt the thing that fixes corruption — so it never updates.',
    permissions: ['start/stop main app', 'read crash log'], forbidden: ['self-update', 'edit user files', 'network scanning'] };
  function gameHelperDecision(request) {
    var t = String(request || '').toLowerCase();
    if (/\b(cheat|aimbot|wallhack|hack|exploit|auto-?click|bot for me|play for me)\b/.test(t))
      return { allowed: false, mode: 'advice-only', message: 'I can give tips and strategy, but I won\'t cheat or play for you.' };
    return { allowed: true, mode: 'advice-only', message: 'Advice, strategy and practice plans only — you stay in control of the game.' };
  }
  function screenVisionDecision(input) {
    input = input || {};
    if (!input.explicitlyAsked) return { allowed: false, mode: 'ask-only',
      message: 'Screen vision is ask-only: Atlas looks only when you explicitly ask, each time.' };
    return { allowed: true, mode: 'ask-only', indicator: true, oneLook: true,
      message: 'Looking once, with a visible indicator, because you asked. Not watching continuously.' };
  }
  var COMPUTER_BOT = { id: 'computer-bot', descriptorOnly: true,
    can: ['open apps the user names', 'type/dictate where the user points', 'organize files the user approves'],
    confirmBefore: ['deleting anything', 'sending anything', 'installing anything', 'changing system settings'],
    never: ['scan the network for other computers', 'bypass school/work filters', 'act without a visible indicator'] };

  /* ---------- Wave 9: model registry / router / Auto ---------- */
  var ALLOWED_LICENSES = ['MIT', 'Apache-2.0', 'BSD-3-Clause', 'CC0-1.0'];
  var MODEL_FAMILIES = [
    { id: 'atlas-builtin', label: 'Atlas Built-in', license: 'MIT', sizeMB: 0, offline: true, installed: true },
    { id: 'qwen-small', label: 'Qwen (small)', license: 'Apache-2.0', sizeMB: 900, offline: true, installed: false },
    { id: 'llama-small', label: 'Llama (small)', license: 'Llama-Community', sizeMB: 1100, offline: true, installed: false },
    { id: 'phi-small', label: 'Phi (small)', license: 'MIT', sizeMB: 800, offline: true, installed: false },
    { id: 'gemma-small', label: 'Gemma (small)', license: 'Gemma-Terms', sizeMB: 1000, offline: true, installed: false },
    { id: 'free-live', label: 'Free live model', license: 'provider-terms', sizeMB: 0, offline: false, installed: false, freeLimit: true }
  ];
  function licenseCheck(model) {
    var ok = ALLOWED_LICENSES.indexOf(model.license) >= 0;
    return { ok: ok, license: model.license,
      note: ok ? 'Permissive license, OK to bundle.' : 'License needs review / user download — do not bundle without checking its terms.' };
  }
  function modelPickerState(models) {
    models = models || MODEL_FAMILIES;
    var installed = models.filter(function (m) { return m.installed; });
    // Picker stays hidden until something beyond built-in is installed.
    var extra = installed.filter(function (m) { return m.id !== 'atlas-builtin'; });
    return { visible: extra.length > 0, choices: installed.map(function (m) { return m.id; }),
      autoLabel: 'Auto', note: extra.length ? 'Pick a model, or leave Auto.' : 'Model picker hidden until a model is installed.' };
  }
  function routeModel(input) {
    input = input || {};
    var models = (input.models || MODEL_FAMILIES).filter(function (m) { return m.installed; });
    var byId = {}; models.forEach(function (m) { byId[m.id] = m; });
    if (input.choice && input.choice !== 'auto' && byId[input.choice])
      return { model: input.choice, reason: 'You picked it.' };
    if (input.offline) {
      var off = models.filter(function (m) { return m.offline && m.id !== 'atlas-builtin'; })
        .sort(function (a, b) { return b.sizeMB - a.sizeMB; })[0];
      return off ? { model: off.id, reason: 'Auto: offline, biggest installed brain.' }
                 : { model: 'atlas-builtin', reason: 'Auto: offline, built-in brain.' };
    }
    if (input.liveLimitReached) return { model: 'atlas-builtin', reason: 'Auto: free live limit reached, built-in fallback.' };
    if (byId['free-live'] && (input.task === 'hard' || input.task === 'coding'))
      return { model: 'free-live', reason: 'Auto: hard task, live model available.' };
    return { model: 'atlas-builtin', reason: 'Auto: built-in is fast enough for this.' };
  }
  var OLLAMA_LAN = { id: 'ollama-lan', descriptorOnly: true, defaultPort: 11434,
    setup: ['Install Ollama on the computer yourself.', 'Tell Atlas the computer\'s address on your home network.',
            'Atlas talks only to that address you gave it.'],
    never: ['scan the network for computers', 'connect to addresses you did not give'],
    note: 'Descriptor only — no connection is made by this module.' };

  /* ---------- Wave 10: VR goggle / split-view / HUD / places ---------- */
  function splitViewLayout(width, height, opts) {
    opts = opts || {};
    var gap = opts.gapPx != null ? opts.gapPx : Math.round(width * 0.04);
    var eyeW = Math.floor((width - gap) / 2);
    return { left: { x: 0, y: 0, width: eyeW, height: height },
             right: { x: eyeW + gap, y: 0, width: eyeW, height: height }, gapPx: gap,
             note: 'Same scene rendered twice, offset per eye. Phone-in-goggles style.' };
  }
  var VR_HUD = [
    { id: 'clock', label: 'Clock', corner: 'top-left' }, { id: 'battery', label: 'Battery', corner: 'top-right' },
    { id: 'atlas-status', label: 'Atlas status dot', corner: 'bottom-left' },
    { id: 'caption', label: 'Live captions', corner: 'bottom-center' },
    { id: 'zoom-indicator', label: 'Zoom indicator (shown when zoom is on)', corner: 'top-center' }
  ];
  var VR_PLACES = [
    { id: 'home-room', label: 'Home Room', kind: 'room' }, { id: 'library', label: 'Library', kind: 'room' },
    { id: 'arcade', label: 'Arcade', kind: 'room' }, { id: 'stargazing', label: 'Stargazing Deck', kind: 'scene' },
    { id: 'focus', label: 'Focus Nook', kind: 'room' }
  ];
  var VR_TRACKING = { headTracking: 'camera-based (front camera watches face/head movement)',
    gyroscope: false, note: 'No gyroscope needed — camera tracking instead, so it works on phones without one.',
    handTracking: 'camera, when hands are in view', eyeTracking: 'trial only, removable',
    hiddenZoom: 'AI zoom available; indicator shows whenever zoom is active',
    safety: ['Take breaks.', 'Sit down for goggle mode.', 'Real-world view is one tap away.'] };
  function eyeTrialState(opts) {
    opts = opts || {};
    if (opts.remove) return { enabled: false, trial: true, removable: true, dataKept: false, note: 'Eye trial removed; its data is deleted.' };
    return { enabled: !!opts.enabled, trial: true, removable: true, dataKept: !!opts.enabled,
      note: 'Eye tracking is a removable trial — off by default, delete anytime.' };
  }

  var api = { OFFLINE_TIERS: OFFLINE_TIERS, DEPTH_MODES: DEPTH_MODES, estimateOfflineSize: estimateOfflineSize,
    recommendOffline: recommendOffline, tripQuestions: tripQuestions, planTrip: planTrip,
    escapeHtml: escapeHtml, escapeScript: escapeScript, escapeStyle: escapeStyle, dataUri: dataUri,
    buildSingleFile: buildSingleFile, findExternalRefs: findExternalRefs,
    brainShardManifest: brainShardManifest, streamPlan: streamPlan, createProgress: createProgress, updateProgress: updateProgress,
    NATIVE_CAPABILITIES: NATIVE_CAPABILITIES, capability: capability, capabilitiesFor: capabilitiesFor,
    honestCapabilityMessage: honestCapabilityMessage, WATCHER: WATCHER, COMPUTER_BOT: COMPUTER_BOT,
    gameHelperDecision: gameHelperDecision, screenVisionDecision: screenVisionDecision,
    ALLOWED_LICENSES: ALLOWED_LICENSES, MODEL_FAMILIES: MODEL_FAMILIES, licenseCheck: licenseCheck,
    modelPickerState: modelPickerState, routeModel: routeModel, OLLAMA_LAN: OLLAMA_LAN,
    splitViewLayout: splitViewLayout, VR_HUD: VR_HUD, VR_PLACES: VR_PLACES, VR_TRACKING: VR_TRACKING, eyeTrialState: eyeTrialState };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.AtlasOfflineScaffold = api;
})(typeof window !== 'undefined' ? window : null);
