/* Atlas Voice (Wave 4) + Arcade (Wave 5). Pure logic, no deps/secrets.
   Browser: window.AtlasVoiceArcade   Node: module.exports */
(function (root) {
  'use strict';
  var clamp = function (v, lo, hi) { v = Number(v); if (!isFinite(v)) v = lo; return Math.min(hi, Math.max(lo, v)); };
  var round2 = function (v) { return Math.round(v * 100) / 100; };

  /* ---------- Voice presets: 36 (>=30) ---------- */
  // pitch 0.5-2 (1=normal), rate 0.5-2, warmth 0-1, robotic 0-1 (optional)
  var RAW = [
    ['Atlas Classic',0.85,0.98,0.8,'neutral',0.1],['Atlas Deep',0.65,0.92,0.85,'neutral',0.05],
    ['Warm British',0.8,0.95,0.9,'british',0],['Crisp British',0.95,1.02,0.5,'british',0],
    ['American Friendly',1.0,1.0,0.8,'american',0],['American News',0.9,1.05,0.4,'american',0],
    ['Calm Guide',0.9,0.88,0.9,'neutral',0],['Cheerful Spark',1.2,1.08,0.85,'american',0],
    ['Storyteller',0.82,0.9,0.95,'neutral',0],['Bedtime Soft',0.95,0.82,1.0,'neutral',0],
    ['Whisper',1.05,0.85,0.7,'neutral',0],['Robot Buddy',0.7,0.95,0.2,'neutral',0.9],
    ['Retro Computer',0.6,0.9,0.1,'neutral',1.0],['Gentle Robot',0.9,0.95,0.6,'neutral',0.5],
    ['Heroic',0.7,0.97,0.7,'american',0.1],['Villain Low',0.5,0.88,0.3,'british',0.2],
    ['Young Explorer',1.25,1.05,0.8,'american',0],['Wise Elder',0.68,0.85,0.9,'neutral',0],
    ['Teacher Clear',1.0,0.94,0.7,'neutral',0],['Coach Energy',0.95,1.12,0.65,'american',0],
    ['Australian Mate',0.95,1.0,0.85,'australian',0],['Irish Lilt',1.0,0.98,0.85,'irish',0],
    ['Scottish Warm',0.85,0.95,0.85,'scottish',0],['Canadian Calm',0.95,0.97,0.8,'canadian',0],
    ['Southern Drawl',0.85,0.88,0.9,'american-south',0],['New York Quick',1.0,1.15,0.55,'american-ny',0],
    ['Sci-Fi Ship',0.75,0.96,0.45,'neutral',0.65],['Alien Echo',1.3,0.92,0.3,'neutral',0.7],
    ['Pirate Captain',0.65,0.95,0.6,'pirate',0],['Wizard',0.72,0.9,0.8,'british',0.15],
    ['Detective Noir',0.68,0.9,0.5,'american',0.05],['Radio DJ',0.9,1.1,0.75,'american',0],
    ['Meditation',0.9,0.78,1.0,'neutral',0],['Fast Reader',1.0,1.35,0.5,'neutral',0],
    ['Slow and Clear',0.95,0.75,0.8,'neutral',0],['Atlas Mini',1.35,1.05,0.9,'neutral',0.2]
  ];
  var VOICE_PRESETS = RAW.map(function (r, i) {
    return { id: 'voice-' + (i + 1), name: r[0], pitch: r[1], rate: r[2], warmth: r[3], accent: r[4], robotic: r[5] };
  });
  function getVoicePreset(nameOrId) {
    var q = String(nameOrId || '').toLowerCase();
    for (var i = 0; i < VOICE_PRESETS.length; i++)
      if (VOICE_PRESETS[i].id === q || VOICE_PRESETS[i].name.toLowerCase() === q) return Object.assign({}, VOICE_PRESETS[i]);
    return null;
  }
  function listVoicePresets(filter) {
    filter = filter || {};
    return VOICE_PRESETS.filter(function (v) {
      if (filter.accent && v.accent !== filter.accent) return false;
      if (filter.maxRobotic != null && v.robotic > filter.maxRobotic) return false;
      if (filter.minWarmth != null && v.warmth < filter.minWarmth) return false;
      return true;
    }).map(function (v) { return Object.assign({}, v); });
  }

  /* ---------- Voice designer: sliders + describe ---------- */
  function designVoiceFromSliders(s) {
    s = s || {};
    // sliders are 0-100; unspecified = neutral 50
    var g = function (k) { return s[k] == null ? 50 : clamp(s[k], 0, 100); };
    return {
      name: s.name || 'Custom Voice',
      pitch: round2(0.5 + (g('pitch') / 100) * 1.5),       // 0.5..2.0
      rate: round2(0.5 + (g('speed') / 100) * 1.5),
      warmth: round2(g('warmth') / 100),
      robotic: round2(g('robotic') / 100),
      energy: round2(g('energy') / 100),
      accent: s.accent || 'neutral',
      volume: round2(0.2 + (g('volume') / 100) * 0.8)
    };
  }
  function designVoiceFromDescription(text) {
    var t = ' ' + String(text || '').toLowerCase() + ' ';
    var v = { name: 'Described Voice', pitch: 1, rate: 1, warmth: 0.6, robotic: 0, energy: 0.5, accent: 'neutral', volume: 1, matched: [] };
    var rules = [
      [/\b(deep|low|bass)\b/, function () { v.pitch = 0.65; }], [/\b(high|squeaky|chipmunk)\b/, function () { v.pitch = 1.45; }],
      [/\b(warm|friendly|kind)\b/, function () { v.warmth = 0.95; }], [/\b(cold|flat|serious)\b/, function () { v.warmth = 0.25; }],
      [/\b(robot|robotic|computer|synthetic)\b/, function () { v.robotic = 0.9; }],
      [/\b(british|english)\b/, function () { v.accent = 'british'; }], [/\b(american)\b/, function () { v.accent = 'american'; }],
      [/\b(australian)\b/, function () { v.accent = 'australian'; }], [/\b(irish)\b/, function () { v.accent = 'irish'; }],
      [/\b(fast|quick|energetic|excited)\b/, function () { v.rate = 1.18; v.energy = 0.9; }],
      [/\b(slow|calm|relaxed|gentle)\b/, function () { v.rate = 0.85; v.energy = 0.3; }],
      [/\b(whisper|quiet|soft)\b/, function () { v.volume = 0.2; v.rate = Math.min(v.rate, 0.88); }],
      [/\b(loud|booming)\b/, function () { v.volume = 1; v.pitch = Math.min(v.pitch, 0.8); }],
      [/\b(young|kid|child)\b/, function () { v.pitch = Math.max(v.pitch, 1.3); }],
      [/\b(old|elder|wise)\b/, function () { v.pitch = Math.min(v.pitch, 0.72); v.rate = Math.min(v.rate, 0.9); }],
      [/\b(cheerful|happy|bright)\b/, function () { v.warmth = Math.max(v.warmth, 0.9); v.energy = 0.85; v.pitch = Math.max(v.pitch, 1.1); }],
      [/\b(slightly|a bit|ever-so-slight)\b/, function () { v.pitch = round2(1 + (v.pitch - 1) * 0.5); }]
    ];
    rules.forEach(function (r) { if (r[0].test(t)) { r[1](); v.matched.push(String(r[0])); } });
    v.pitch = round2(clamp(v.pitch, 0.5, 2)); v.rate = round2(clamp(v.rate, 0.5, 2));
    return v;
  }
  function validateVoice(v) {
    var errs = [];
    if (!v || !v.name) errs.push('name required');
    if (v && (v.pitch < 0.5 || v.pitch > 2)) errs.push('pitch out of 0.5-2');
    if (v && (v.rate < 0.5 || v.rate > 2)) errs.push('rate out of 0.5-2');
    if (v && (v.warmth < 0 || v.warmth > 1)) errs.push('warmth out of 0-1');
    return { ok: errs.length === 0, errors: errs };
  }

  /* ---------- Whisper mode ---------- */
  function detectWhisper(input) {
    input = input || {};
    var text = String(input.transcript || '').toLowerCase();
    var told = !!input.toldToWhisper || /\b(whisper( to me| back)?|talk quietly|be quiet|shh+)\b/.test(text);
    var stop = /\b(stop whispering|talk normally|normal voice|speak up)\b/.test(text);
    // rms 0..1 or volumeDb (negative); whisper is quiet but present
    var quiet = false;
    if (input.rms != null) quiet = input.rms > 0.001 && input.rms < 0.06;
    else if (input.volumeDb != null) quiet = input.volumeDb < -38 && input.volumeDb > -70;
    else if (input.volume != null) quiet = input.volume > 0 && input.volume < 0.25;
    return { whisperedIn: quiet, toldToWhisper: told, stopWhispering: stop, isWhisper: !stop && (quiet || told) };
  }
  function decideWhisper(input, state) {
    var d = detectWhisper(input);
    var was = !!(state && state.whisperMode);
    var on = d.stopWhispering ? false : (d.isWhisper || was && !(input && input.normalVolume));
    // explicit normal-volume speech ends whisper-in echo, told mode persists until stop
    if (was && state && state.reason === 'whispered-in' && input && input.normalVolume) on = false;
    return {
      whisperMode: on,
      reason: d.stopWhispering ? 'stopped' : d.toldToWhisper ? 'told' : d.whisperedIn ? 'whispered-in' : on ? (state && state.reason) || 'kept' : 'normal',
      output: on ? { volume: 0.15, rate: 0.85, pitchShift: 0.05, style: 'whisper' }
                 : { volume: 1, rate: 1, pitchShift: 0, style: 'normal' }
    };
  }

  /* ---------- Emoji strip for speech ---------- */
  var EMOJI_MOOD = { '😀':'happy','😄':'happy','😂':'laughing','🤣':'laughing','😊':'pleased','😍':'loving','😎':'cool',
    '😢':'sad','😭':'crying','😡':'angry','😱':'shocked','😴':'sleepy','🤔':'thinking','👍':'thumbs up','👎':'thumbs down',
    '❤️':'love','❤':'love','🔥':'fire','⭐':'star','🎉':'celebration','👋':'hello','🙏':'please','💡':'idea','✅':'done','❌':'no' };
  function stripEmojiForSpeech(text, opts) {
    opts = opts || {}; var mode = opts.mode || 'mood'; // 'mood' | 'skip'
    var out = String(text == null ? '' : text);
    Object.keys(EMOJI_MOOD).sort(function (a, b) { return b.length - a.length; }).forEach(function (e) {
      out = out.split(e).join(mode === 'mood' ? ' (' + EMOJI_MOOD[e] + ') ' : ' ');
    });
    // strip any remaining pictographs / symbols / variation selectors / ZWJ sequences
    out = out.replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\uFE0F\u200D]/gu, mode === 'mood' ? ' ' : ' ');
    return out.replace(/\s+/g, ' ').replace(/\s+([,.!?;:])/g, '$1').trim();
  }

  /* ---------- Live fallback on free-model limit ---------- */
  function decideLiveFallback(input) {
    input = input || {};
    var now = input.now != null ? input.now : Date.now();
    var resetAt = input.resetAt != null ? input.resetAt : null;
    var limited = input.limitReached === true || input.remaining === 0 ||
      input.status === 429 || /rate.?limit|quota|limit reached/i.test(String(input.error || ''));
    if (!limited) return { useLive: true, fallback: null, countdownMs: 0, countdownText: '', message: 'Live model available.' };
    var ms = resetAt != null ? Math.max(0, resetAt - now) : (input.retryAfterMs || 0);
    var secs = Math.ceil(ms / 1000);
    var text = secs >= 3600 ? Math.floor(secs / 3600) + 'h ' + Math.floor((secs % 3600) / 60) + 'm'
      : secs >= 60 ? Math.floor(secs / 60) + 'm ' + (secs % 60) + 's' : secs + 's';
    return { useLive: false, fallback: 'built-in', countdownMs: ms, countdownText: text, resetAt: resetAt,
      message: 'Free live-model limit reached. Using built-in Atlas' + (ms ? ' — live returns in ' + text + '.' : '.') };
  }

  /* ---------- Main-user setup + enrollment ---------- */
  function createMainUserSetup() {
    return { mainUserId: null, ownerAssumed: false, speakers: [], enrolled: false };
  }
  function registerSpeaker(state, speaker) {
    // First speaker heard is assumed to be the owner/main user.
    var s = Object.assign({}, state); s.speakers = (state.speakers || []).slice();
    var id = speaker && speaker.id;
    if (!id) return { state: s, role: 'unknown', error: 'speaker id required' };
    if (!s.mainUserId) {
      s.mainUserId = id; s.ownerAssumed = true; s.speakers.push(id);
      return { state: s, role: 'main', ownerAssumed: true, note: 'First speaker assumed to be the owner.' };
    }
    if (s.speakers.indexOf(id) < 0) s.speakers.push(id);
    return { state: s, role: id === s.mainUserId ? 'main' : 'guest', ownerAssumed: s.ownerAssumed };
  }
  function transferMainUser(state, newId, opts) {
    if (!(opts && opts.confirmed)) return { ok: false, state: state, error: 'Transfer needs explicit confirmation from current main user.' };
    var s = Object.assign({}, state, { mainUserId: newId, ownerAssumed: false });
    return { ok: true, state: s };
  }
  var ENROLLMENT_PROMPTS = [
    { step: 1, say: 'Hey Atlas', hint: 'Normal voice, normal distance.' },
    { step: 2, say: 'Hey Atlas', hint: 'A little farther from the mic.' },
    { step: 3, say: 'Hey Atlas', hint: 'Slightly quieter, like across the room.' },
    { step: 4, say: 'Hey Atlas', hint: 'Normal voice again, a bit faster.' }
  ];
  function enrollmentPlan() {
    return { wakePhrase: 'hey atlas', repetitions: 4, prompts: ENROLLMENT_PROMPTS.map(function (p) { return Object.assign({}, p); }),
      privacy: 'Enrollment audio stays on this device; wake audio is not uploaded.', micDefault: 'off, opt-in' };
  }
  function validateEnrollment(samples) {
    samples = samples || [];
    var good = samples.filter(function (x) { return x && x.ok !== false && (x.durationMs == null || (x.durationMs >= 300 && x.durationMs <= 4000)); });
    return { complete: good.length >= 4, recorded: good.length, needed: Math.max(0, 4 - good.length),
      nextPrompt: good.length < 4 ? ENROLLMENT_PROMPTS[good.length] : null };
  }
  function offlineVoice() {
    return { id: 'offline-simple', name: 'Atlas Offline', pitch: 0.9, rate: 0.95, warmth: 0.7, accent: 'neutral', robotic: 0.3,
      note: 'One simple built-in voice offline; the full preset/designer set needs the online voice pack.' };
  }

  /* ---------- Arcade: seeded deterministic level generator ---------- */
  function hashSeed(seed) {
    var s = String(seed == null ? 'atlas' : seed), h = 2166136261;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function rngFor(seed, index) { // mulberry32 seeded per-level: batch-independent determinism
    var a = (hashSeed(seed) ^ Math.imul(index + 1, 2654435761)) >>> 0;
    return function () { a = (a + 0x6D2B79F5) >>> 0; var t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  var LEVEL_TYPES = ['stickman-swing', 'tap-target', 'puzzle'];
  function generateLevel(seed, index) {
    index = Math.max(0, Math.floor(index || 0));
    var rnd = rngFor(seed, index);
    var type = LEVEL_TYPES[index % LEVEL_TYPES.length];
    var difficulty = round2(Math.min(10, 1 + index * 0.18 + rnd() * 0.5)); // grows, capped
    var base = { index: index, number: index + 1, type: type, seed: String(seed == null ? 'atlas' : seed),
      difficulty: difficulty, parTimeSec: Math.round(20 + difficulty * 4 + rnd() * 10),
      collectibles: 3 + Math.floor(rnd() * 5), theme: ['meadow','rooftops','cavern','sky','harbor'][Math.floor(rnd() * 5)] };
    if (type === 'stickman-swing') {
      base.params = { gravity: round2(8.5 + rnd() * 2.5), ropeLength: round2(3 + rnd() * 4),
        anchorHeight: round2(6 + rnd() * 5), gapWidth: round2(4 + difficulty * 0.7 + rnd() * 2),
        platforms: 3 + Math.floor(rnd() * 4), wind: round2((rnd() - 0.5) * Math.min(4, difficulty * 0.5)),
        movingAnchors: index >= 6 ? Math.floor(rnd() * 3) : 0, lava: index >= 12 && rnd() > 0.5 };
    } else if (type === 'tap-target') {
      base.params = { targets: 8 + Math.floor(difficulty * 2 + rnd() * 5), targetRadiusPx: Math.round(Math.max(22, 56 - difficulty * 3)),
        spawnIntervalMs: Math.round(Math.max(450, 1200 - difficulty * 70)), decoys: Math.floor(difficulty / 2),
        movingTargets: index >= 5 };
    } else {
      base.params = { gridSize: difficulty < 3 ? 3 : difficulty < 7 ? 4 : 5,
        moves: Math.round(6 + difficulty * 2 + rnd() * 4), mechanic: ['slide','match','sequence','rotate'][Math.floor(rnd() * 4)],
        hints: Math.max(0, 3 - Math.floor(difficulty / 4)) };
    }
    base.controls = controlMapping(type);
    return base;
  }
  function generateLevels(seed, start, count) {
    var out = []; start = Math.max(0, start || 0); count = count == null ? 10 : count;
    for (var i = 0; i < count; i++) out.push(generateLevel(seed, start + i));
    return out;
  }
  function createLevelEngine(seed, opts) {
    opts = opts || {};
    var batchSize = opts.batchSize || 10, lookahead = opts.lookahead != null ? opts.lookahead : 2;
    var levels = generateLevels(seed, 0, batchSize); // first 10 up front
    return {
      seed: String(seed == null ? 'atlas' : seed), batchSize: batchSize, lookahead: lookahead,
      levels: function () { return levels.slice(); },
      count: function () { return levels.length; },
      get: function (i) { return levels[i] || null; },
      // When player is `lookahead` (2) from the end, generate the next batch.
      ensureAhead: function (currentIndex) {
        var generated = 0;
        while (levels.length - 1 - currentIndex <= lookahead) {
          var next = generateLevels(seed, levels.length, batchSize);
          levels = levels.concat(next); generated += next.length;
        }
        return { generated: generated, total: levels.length };
      },
      needsGeneration: function (currentIndex) { return levels.length - 1 - currentIndex <= lookahead; }
    };
  }
  function controlMapping(type) {
    var map = {
      'stickman-swing': { phone: { tapHold: 'grab rope / swing', release: 'let go and fly', swipe: 'aim next anchor' },
        computer: { mouseHold: 'grab rope / swing', mouseRelease: 'let go and fly', space: 'grab / release', arrows: 'aim' } },
      'tap-target': { phone: { tap: 'hit target', avoid: 'decoy targets' },
        computer: { click: 'hit target', avoid: 'decoy targets' } },
      'puzzle': { phone: { tap: 'select tile', swipe: 'slide / rotate tile' },
        computer: { click: 'select tile', arrows: 'slide tile', r: 'rotate tile' } }
    };
    return map[type] || { phone: { tap: 'interact' }, computer: { click: 'interact' } };
  }

  var api = { VOICE_PRESETS: VOICE_PRESETS, getVoicePreset: getVoicePreset, listVoicePresets: listVoicePresets,
    designVoiceFromSliders: designVoiceFromSliders, designVoiceFromDescription: designVoiceFromDescription, validateVoice: validateVoice,
    detectWhisper: detectWhisper, decideWhisper: decideWhisper, stripEmojiForSpeech: stripEmojiForSpeech, EMOJI_MOOD: EMOJI_MOOD,
    decideLiveFallback: decideLiveFallback, createMainUserSetup: createMainUserSetup, registerSpeaker: registerSpeaker,
    transferMainUser: transferMainUser, enrollmentPlan: enrollmentPlan, validateEnrollment: validateEnrollment, offlineVoice: offlineVoice,
    LEVEL_TYPES: LEVEL_TYPES, hashSeed: hashSeed, generateLevel: generateLevel, generateLevels: generateLevels,
    createLevelEngine: createLevelEngine, controlMapping: controlMapping };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.AtlasVoiceArcade = api;
})(typeof window !== 'undefined' ? window : null);
