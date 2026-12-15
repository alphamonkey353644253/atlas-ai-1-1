/* AtlasLogic — Wave 1 pure logic. Browser: window.AtlasLogic. Node: module.exports.
   No dependencies, no network, no secrets, no storage. Every function is pure
   (offline queue is a serializable closure) so the integrator owns persistence.
   Grammar bot fixes form only — it never reorders or rewrites meaning. */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.AtlasLogic = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : null), function () {
  'use strict';
  var VERSION = '1.0.0';
  function s(v) { return v == null ? '' : String(v); }
  function norm(v) { return s(v).toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim(); }
  function words(v) { return norm(v).split(' ').filter(Boolean); }
  function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, n)); }
  function toTime(v, fallback) {
    if (v == null) return fallback;
    if (typeof v === 'number') return v;
    var t = Date.parse(v); return isNaN(t) ? fallback : t;
  }
  function sentencesOf(text) {
    var m = s(text).replace(/\s+/g, ' ').trim().match(/[^.!?]+[.!?]+["')\]]*|[^.!?]+$/g);
    return (m || []).map(function (x) { return x.trim(); }).filter(Boolean);
  }

  /* ---------- 1. Intent + slots, confidence, clarifying question ---------- */
  var INTENTS = [
    ['remind', /\b(remind me|reminder|don'?t let me forget)\b/, ['time', 'task']],
    ['timer', /\b(timer|countdown|alarm|wake me)\b/, ['duration']],
    ['weather', /\b(weather|forecast|rain|temperature outside|how (hot|cold) is it)\b/, []],
    ['open_app', /\b(open|launch|start up)\b/, ['app']],
    ['play_media', /\b(play|listen to|watch)\b/, ['query']],
    ['send_message', /\b(text|message|email|send)\b/, ['person', 'message']],
    ['remember', /\b(remember that|remember|note that|save that)\b/, ['fact']],
    ['forget', /\b(forget|delete that memory|erase that)\b/, []],
    ['summarize', /\b(summari[sz]e|summary|tl;?dr|shorten)\b/, []],
    ['calculate', /\b(calculate|compute|how much is|what is \d|convert)\b|^\s*[\d(][\d\s+\-*/().%]*[+\-*/][\d\s+\-*/().%]*\??\s*$/, ['expression']],
    ['search', /\b(search|look up|find|google)\b/, ['query']],
    ['translate', /\b(translate|how do you say)\b/, ['query']],
    ['question', /^(what|why|how|when|where|who|which|is|are|can|could|do|does|did)\b|\?$/, []]
  ];
  function extractSlots(text, intent) {
    var t = s(text), low = t.toLowerCase(), slots = {};
    var time = low.match(/\b(?:at\s+)?(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\b/);
    if (/\b(at|by)\s+\d/.test(low) && time) slots.time = time[1].replace(/\s+/g, '');
    var dur = low.match(/(\d+(?:\.\d+)?)\s*(seconds?|secs?|minutes?|mins?|hours?|hrs?|days?)\b/);
    if (dur) { slots.duration = Number(dur[1]); slots.durationUnit = dur[2].replace(/s$/, ''); }
    var day = low.match(/\b(today|tomorrow|tonight|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/);
    if (day) slots.day = day[1];
    var quoted = t.match(/["“]([^"”]+)["”]/); if (quoted) slots.quoted = quoted[1];
    var person = t.match(/\b(?:text|message|email|tell|ask)\s+([A-Za-z]+)\b/i);
    if (person && /^[A-Z]/.test(person[1])) slots.person = person[1];
    var app = low.match(/\b(?:open|launch|start up)\s+(?:the\s+)?([a-z0-9][a-z0-9 ]*?)(?:\s+app)?\s*[.!?]*$/);
    if (app && intent === 'open_app') slots.app = app[1].trim();
    var play = low.match(/\b(?:play|watch|listen to)\s+(.+?)\s*[.!?]*$/);
    if (play && intent === 'play_media') slots.query = play[1].trim();
    var search = low.match(/\b(?:search(?: for)?|look up|find|google)\s+(.+?)\s*[.!?]*$/);
    if (search && (intent === 'search' || intent === 'question')) slots.query = search[1].trim();
    var fact = t.match(/\bremember(?: that)?\s+(.+?)\s*[.!?]*$/i);
    if (fact && intent === 'remember') slots.fact = fact[1].trim();
    var task = low.match(/\bremind me(?:\s+to)?\s+(.+?)(?:\s+(?:at|by|tomorrow|today|tonight)\b.*)?[.!?]*$/);
    if (task && intent === 'remind') slots.task = task[1].trim();
    var msg = t.match(/\bsay(?:ing)?\s+["“]?(.+?)["”]?\s*[.!?]*$/i);
    if (msg && intent === 'send_message') slots.message = msg[1].trim();
    var nums = low.match(/-?\d+(?:\.\d+)?/g); if (nums) slots.numbers = nums.map(Number);
    if (intent === 'calculate') slots.expression = t.replace(/^(calculate|compute|how much is|what is)\s+/i, '').replace(/\?$/, '').trim();
    return slots;
  }
  function parseIntent(text, opts) {
    opts = opts || {};
    var t = s(text).trim(), low = t.toLowerCase();
    if (!t) return { intent: 'unknown', slots: {}, confidence: 0, clarifyingQuestion: 'What would you like me to do?', alternatives: [] };
    var scored = INTENTS.map(function (row) {
      var hit = row[1].test(low);
      return { intent: row[0], required: row[2], score: hit ? 0.72 : 0 };
    }).filter(function (x) { return x.score > 0; }).sort(function (a, b) { return b.score - a.score; });
    // Specific verbs beat the generic question shape.
    scored.forEach(function (x) { if (x.intent !== 'question') x.score += 0.12; });
    scored.sort(function (a, b) { return b.score - a.score; });
    var top = scored[0] || { intent: 'unknown', required: [], score: 0.2 };
    var slots = extractSlots(t, top.intent);
    var missing = top.required.filter(function (k) { return slots[k] == null || slots[k] === ''; });
    var confidence = top.score + (top.required.length && !missing.length ? 0.1 : 0) - missing.length * 0.18;
    if (words(t).length <= 2 && top.intent !== 'weather') confidence -= 0.15;
    if (scored[1] && scored[1].intent !== 'question' && Math.abs(scored[1].score - top.score) < 0.05) confidence -= 0.12;
    confidence = Math.round(clamp(confidence, 0.05, 0.98) * 100) / 100;
    var threshold = typeof opts.threshold === 'number' ? opts.threshold : 0.55;
    var clarifyingQuestion = null;
    if (confidence < threshold || missing.length) {
      clarifyingQuestion = missing.length
        ? 'I think you want me to ' + top.intent.replace(/_/g, ' ') + ', but I still need: ' + missing.join(', ') + '. What should that be?'
        : 'I am not sure what you mean by "' + t + '". Could you say it another way?';
      if (top.intent === 'unknown') clarifyingQuestion = 'I am not sure what you mean by "' + t + '". Could you say it another way?';
    }
    return { intent: top.intent, slots: slots, confidence: confidence, missingSlots: missing,
      clarifyingQuestion: clarifyingQuestion,
      alternatives: scored.slice(1, 4).map(function (x) { return x.intent; }) };
  }

  /* ---------- 2. Context / pronoun resolution ---------- */
  function entitiesFrom(context) {
    context = context || {};
    var out = [];
    (context.entities || []).forEach(function (e) {
      if (typeof e === 'string') out.push({ name: e, type: 'thing' });
      else if (e && e.name) out.push({ name: e.name, type: e.type || 'thing', aliases: e.aliases || [] });
    });
    [['lastPerson', 'person'], ['lastPlace', 'place'], ['lastThing', 'thing'], ['lastEntity', 'thing']].forEach(function (p) {
      if (context[p[0]]) out.push({ name: s(context[p[0]]), type: p[0] === 'lastEntity' ? (context.lastEntityType || 'thing') : p[1] });
    });
    // History newest-last: scan backwards, harvest capitalized names + tagged entities.
    var hist = context.history || context.messages || [];
    for (var i = hist.length - 1; i >= 0; i--) {
      var h = hist[i];
      if (h && h.entities) entitiesFrom({ entities: h.entities }).forEach(function (e) { out.push(e); });
      var txt = typeof h === 'string' ? h : s(h && (h.text || h.content));
      (txt.match(/\b[A-Z][a-z]{2,}\b/g) || []).forEach(function (n) {
        if (!/^(I|The|It|That|This|What|When|Where|How|Why)$/.test(n)) out.push({ name: n, type: 'person' });
      });
    }
    return out; // most-recent-first for explicit context, then history
  }
  function resolvePronouns(text, context) {
    var ents = entitiesFrom(context);
    var pick = function (types) {
      for (var i = 0; i < ents.length; i++) if (types.indexOf(ents[i].type) >= 0) return ents[i].name;
      return null;
    };
    var map = {
      it: ['thing', 'place'], that: ['thing', 'place'], this: ['thing', 'place'],
      he: ['person'], him: ['person'], his: ['person'], she: ['person'], her: ['person'], hers: ['person'],
      they: ['person', 'thing'], them: ['person', 'thing'], there: ['place']
    };
    var replacements = [], unresolved = [];
    var resolved = s(text).replace(/\b(it|that|this|he|him|his|she|her|hers|they|them|there)\b/gi, function (m, _g, offset, whole) {
      var key = m.toLowerCase();
      // "that" as a conjunction ("I know that...") and existential "there is" are not pronouns here.
      if (key === 'that' && /\b(know|think|said|say|hope|believe)\s+$/i.test(whole.slice(0, offset))) return m;
      if (key === 'there' && /^\s+(is|are|was|were)\b/i.test(whole.slice(offset + m.length))) return m;
      var ref = pick(map[key] || ['thing']);
      if (!ref) { if (unresolved.indexOf(key) < 0) unresolved.push(key); return m; }
      replacements.push({ pronoun: key, referent: ref });
      return /^[A-Z]/.test(m) ? ref.charAt(0).toUpperCase() + ref.slice(1) : ref;
    });
    return { text: resolved, original: s(text), replacements: replacements, unresolved: unresolved,
      confidence: unresolved.length ? 0.4 : (replacements.length ? 0.9 : 1) };
  }

  /* ---------- 3. Multi-step plan: preconditions + verify ---------- */
  function makePlan(goal, steps) {
    var list = steps;
    if (!list || !list.length) {
      list = s(goal).split(/\s*(?:,?\s+then\s+|;\s*|\s+and then\s+)\s*/i).map(function (x) { return x.trim(); }).filter(Boolean);
      if (list.length <= 1) list = [s(goal).trim() || 'Do the task'];
    }
    var planned = list.map(function (step, i) {
      var action = typeof step === 'string' ? step : s(step.action || step.text || step.title);
      var pre = (step && step.preconditions) ? step.preconditions.slice() : [];
      if (i > 0) pre.push('Step ' + i + ' verified complete');
      if (!pre.length) pre.push('Inputs for "' + action + '" are available');
      return { id: i + 1, action: action, preconditions: pre,
        verify: (step && step.verify) || ('Confirm "' + action + '" actually happened before continuing'),
        dependsOn: i > 0 ? [i] : [], status: 'pending' };
    });
    return { goal: s(goal), steps: planned, ok: planned.every(function (p) { return !!p.action; }) };
  }
  function verifyPlan(plan, completedIds) {
    var done = {}; (completedIds || []).forEach(function (id) { done[id] = true; });
    var blocked = (plan.steps || []).filter(function (st) {
      return !done[st.id] && st.dependsOn.some(function (d) { return !done[d]; });
    }).map(function (st) { return st.id; });
    var next = (plan.steps || []).filter(function (st) { return !done[st.id] && blocked.indexOf(st.id) < 0; })[0] || null;
    return { complete: (plan.steps || []).every(function (st) { return done[st.id]; }),
      nextStep: next, blockedStepIds: blocked };
  }

  /* ---------- 4. Conflict check: never assign the same resource twice ---------- */
  function overlaps(a, b) {
    if (a.start == null || b.start == null || a.end == null || b.end == null) return true; // untimed = exclusive
    return toTime(a.start, 0) < toTime(b.end, 0) && toTime(b.start, 0) < toTime(a.end, 0);
  }
  function checkConflicts(assignments) {
    var list = Array.isArray(assignments) ? assignments : Object.keys(assignments || {}).map(function (r) {
      return { resource: r, assignee: assignments[r] };
    });
    var conflicts = [], safe = [];
    list.forEach(function (a) {
      var clash = safe.filter(function (b) { return norm(b.resource) === norm(a.resource) && overlaps(a, b); });
      if (clash.length) conflicts.push({ resource: a.resource, kept: clash[0], rejected: a,
        reason: '"' + a.resource + '" is already assigned; a resource is never assigned twice at once' });
      else safe.push(a);
    });
    return { ok: conflicts.length === 0, conflicts: conflicts, safeAssignments: safe };
  }
  function assignResource(existing, resource, assignee, window_) {
    var candidate = Object.assign({ resource: resource, assignee: assignee }, window_ || {});
    var r = checkConflicts((existing || []).concat([candidate]));
    return { ok: r.ok, assignments: r.safeAssignments, conflict: r.conflicts[0] || null };
  }

  /* ---------- 5. Self-check: contradictions, units, made-up flags ---------- */
  var UNIT_TO_BASE = { // length->m, time->s, mass->kg
    mm: ['length', 0.001], cm: ['length', 0.01], m: ['length', 1], meter: ['length', 1], meters: ['length', 1],
    km: ['length', 1000], inch: ['length', 0.0254], inches: ['length', 0.0254], ft: ['length', 0.3048], feet: ['length', 0.3048],
    mile: ['length', 1609.34], miles: ['length', 1609.34],
    second: ['time', 1], seconds: ['time', 1], minute: ['time', 60], minutes: ['time', 60],
    hour: ['time', 3600], hours: ['time', 3600], day: ['time', 86400], days: ['time', 86400],
    g: ['mass', 0.001], gram: ['mass', 0.001], grams: ['mass', 0.001], kg: ['mass', 1], lb: ['mass', 0.4536], lbs: ['mass', 0.4536]
  };
  function selfCheck(text, opts) {
    opts = opts || {};
    var t = s(text), low = t.toLowerCase(), flags = [];
    var pairs = [['is', 'is not'], ['can', 'cannot'], ['always', 'never'], ['increases', 'decreases'],
      ['hot', 'cold'], ['bigger', 'smaller'], ['before', 'after'], ['yes', 'no']];
    pairs.forEach(function (p) {
      // Only flag when both sides describe the same short claim (one sentence).
      sentencesOf(t).forEach(function (sent) {
        var sl = ' ' + sent.toLowerCase() + ' ';
        if (sl.indexOf(' ' + p[0] + ' ') >= 0 && sl.indexOf(' ' + p[1] + ' ') >= 0 && p[0] !== 'yes')
          flags.push({ type: 'contradiction', detail: '"' + p[0] + '" and "' + p[1] + '" in one claim: ' + sent });
      });
    });
    (opts.knownFacts || []).forEach(function (fact) {
      var fw = words(fact).filter(function (w) { return w.length > 3; });
      var negated = /\b(not|never|no longer)\b/.test(low);
      if (fw.length && fw.every(function (w) { return norm(t).indexOf(w) >= 0; }) && negated && !/\b(not|never)\b/.test(s(fact).toLowerCase()))
        flags.push({ type: 'contradiction', detail: 'Negates known fact: ' + fact });
    });
    var eq = low.match(/(\d+(?:\.\d+)?)\s*([a-z]+)\s*(?:=|equals|is)\s*(\d+(?:\.\d+)?)\s*([a-z]+)/g) || [];
    eq.forEach(function (m) {
      var p = m.match(/(\d+(?:\.\d+)?)\s*([a-z]+)\s*(?:=|equals|is)\s*(\d+(?:\.\d+)?)\s*([a-z]+)/);
      var a = UNIT_TO_BASE[p[2]], b = UNIT_TO_BASE[p[4]];
      if (a && b) {
        if (a[0] !== b[0]) flags.push({ type: 'unit', detail: 'Unit kinds differ: ' + m });
        else {
          var lhs = Number(p[1]) * a[1], rhs = Number(p[3]) * b[1];
          if (Math.abs(lhs - rhs) > Math.max(lhs, rhs) * 0.02 + 1e-9)
            flags.push({ type: 'unit', detail: 'Conversion looks wrong: ' + m });
        }
      }
    });
    if (/\b(temperature|weight|height|distance|speed)\s+is\s+\d+(?:\.\d+)?\s*(kg|meters?|seconds?|liters?)\b/.test(low) &&
        !/\b(height|distance)\s+is\s+\d+(?:\.\d+)?\s*meters?\b/.test(low))
      flags.push({ type: 'unit', detail: 'Quantity paired with a mismatched unit' });
    var hasSource = !!(opts.sources && opts.sources.length) || /\b(source|according to|https?:\/\/)/i.test(t);
    if (!hasSource && /\b(studies show|scientists say|experts say|research proves)\b/.test(low))
      flags.push({ type: 'made-up', detail: 'Appeals to studies/experts with no source named' });
    if (!hasSource && /\b\d{4}\b/.test(t) && /\b\d+(?:\.\d+)?%/.test(t))
      flags.push({ type: 'made-up', detail: 'Precise year + percentage with no source — verify before stating' });
    if (/\b(always|never|guaranteed|100%|everyone|nobody)\b/.test(low))
      flags.push({ type: 'overclaim', detail: 'Absolute wording; soften unless it is literally always true' });
    return { ok: flags.length === 0, flags: flags,
      contradictions: flags.filter(function (f) { return f.type === 'contradiction'; }),
      unitIssues: flags.filter(function (f) { return f.type === 'unit'; }),
      madeUpRisk: flags.some(function (f) { return f.type === 'made-up'; }) ? 'high' : 'low' };
  }

  /* ---------- 6. Honest-unknown routing: lookup / learn / log, never fabricate ---------- */
  function routeUnknown(input) {
    input = input || {};
    var conf = typeof input.confidence === 'number' ? input.confidence : (input.known ? 0.9 : 0);
    if (input.known && conf >= 0.6)
      return { action: 'answer', fabricate: false, confidence: conf, reason: 'Known with enough confidence' };
    if (input.canLookup)
      return { action: 'lookup', fabricate: false, confidence: conf,
        reason: 'Not known well enough; look it up instead of guessing',
        prompt: 'Let me look that up rather than guess.' };
    if (input.userCanTeach !== false && input.teachable !== false)
      return { action: 'learn', fabricate: false, confidence: conf,
        reason: 'No lookup available; ask the user and remember the answer',
        prompt: "I don't know that yet — can you teach me? I'll remember it." };
    return { action: 'log', fabricate: false, confidence: conf,
      reason: 'Cannot look up or learn right now; log it for later',
      prompt: "I don't know that yet, so I've logged it to check later." };
  }

  /* ---------- 7. Quick vs deep think ---------- */
  function classifyThink(text) {
    var t = s(text), low = t.toLowerCase(), reasons = [], score = 0;
    [['plan|design|build|strategy', 2, 'planning/design'], ['compare|versus|vs\\.?|trade-?off|pros and cons', 2, 'comparison'],
     ['why|explain|prove|debug|fix|optimi[sz]e', 1, 'reasoning'], ['step by step|multi-?step|and then', 2, 'multi-step'],
     ['if .+ then|unless|constraint|budget|deadline', 1, 'constraints'], ['research|investigate|analy[sz]e', 2, 'research']
    ].forEach(function (r) { if (new RegExp('\\b(' + r[0] + ')\\b').test(low)) { score += r[1]; reasons.push(r[2]); } });
    if (words(t).length > 25) { score += 1; reasons.push('long request'); }
    if ((t.match(/\?/g) || []).length > 1) { score += 1; reasons.push('multiple questions'); }
    if (/^(hi|hello|hey|thanks|thank you|ok|okay|yes|no)\b/.test(low) && words(t).length <= 4) { score -= 2; reasons.push('small talk'); }
    if (/\b(what time|what day|weather)\b/.test(low)) { score -= 1; reasons.push('simple lookup'); }
    var deep = score >= 2;
    return { mode: deep ? 'deep' : 'quick', score: score, reasons: reasons,
      estimatedSteps: deep ? clamp(3 + score, 3, 10) : 1 };
  }

  /* ---------- 8. Memory hygiene: dedupe / expire / source+date ---------- */
  function memoryHygiene(memories, now, opts) {
    opts = opts || {}; now = toTime(now, Date.now());
    var ttlMs = (opts.ttlDays || 365) * 86400000, kept = [], removed = [], seen = {};
    var sorted = (memories || []).slice().sort(function (a, b) {
      return toTime(b.date || b.createdAt, 0) - toTime(a.date || a.createdAt, 0); // newest first wins dedupe
    });
    sorted.forEach(function (m) {
      var text = s(m && (m.text || m.content || m.fact));
      if (!text.trim()) { removed.push({ memory: m, reason: 'empty' }); return; }
      var key = norm(text);
      if (seen[key]) { removed.push({ memory: m, reason: 'duplicate' }); return; }
      seen[key] = true;
      var date = toTime(m.date || m.createdAt, null);
      var expires = toTime(m.expiresAt, null);
      var pinned = m.pinned || m.importance === 'high';
      if (expires != null && expires <= now && !pinned) { removed.push({ memory: m, reason: 'expired' }); return; }
      if (date != null && now - date > ttlMs && !pinned) { removed.push({ memory: m, reason: 'stale' }); return; }
      kept.push(Object.assign({}, m, { text: text,
        source: m.source || 'unknown', date: date != null ? date : now,
        needsSource: !m.source, needsDate: date == null }));
    });
    return { kept: kept.reverse(), removed: removed,
      deduped: removed.filter(function (r) { return r.reason === 'duplicate'; }).length,
      expired: removed.filter(function (r) { return r.reason === 'expired' || r.reason === 'stale'; }).length };
  }

  /* ---------- Grammar bot: form only, meaning untouched ---------- */
  var TYPOS = { teh: 'the', hte: 'the', adn: 'and', recieve: 'receive', recieved: 'received', adress: 'address', seperate: 'separate',
    definately: 'definitely', occured: 'occurred', untill: 'until', wich: 'which', thier: 'their', freind: 'friend',
    wierd: 'weird', beleive: 'believe', enviroment: 'environment', goverment: 'government', calender: 'calendar',
    tommorow: 'tomorrow', tomarrow: 'tomorrow', yestarday: 'yesterday', becasue: 'because', becuase: 'because',
    realy: 'really', veryy: 'very', alot: 'a lot', cant: "can't", wont: "won't", dont: "don't", doesnt: "doesn't",
    didnt: "didn't", isnt: "isn't", arent: "aren't", couldnt: "couldn't", shouldnt: "shouldn't", wouldnt: "wouldn't",
    im: "I'm", ive: "I've", ill: "I'll", thats: "that's", whats: "what's", lets: "let's", gonna: 'going to',
    wanna: 'want to', gotta: 'got to', kinda: 'kind of', sorta: 'sort of', probly: 'probably', basicly: 'basically',
    actualy: 'actually', finaly: 'finally', usualy: 'usually', especialy: 'especially', necesary: 'necessary',
    comming: 'coming', writting: 'writing', runing: 'running', stoped: 'stopped', planing: 'planning',
    libary: 'library', publich: 'public', truely: 'truly', arguement: 'argument', independant: 'independent',
    existance: 'existence', experiance: 'experience', knowlege: 'knowledge', languge: 'language', grammer: 'grammar',
    sentance: 'sentence', paragragh: 'paragraph', awsome: 'awesome', beautifull: 'beautiful', succesful: 'successful',
    diffrent: 'different', importent: 'important', intresting: 'interesting', favourite: 'favorite', colour: 'color',
    thru: 'through', tho: 'though', bc: 'because', pls: 'please', thx: 'thanks', u: 'you', ur: 'your', r: 'are' };
  function grammarFix(text) {
    var changes = [], out = s(text);
    function sub(re, fn, type) {
      out = out.replace(re, function () {
        var args = Array.prototype.slice.call(arguments), m = args[0];
        var rep = typeof fn === 'function' ? fn.apply(null, args) : fn;
        if (rep !== m) changes.push({ type: type, from: m, to: rep });
        return rep;
      });
    }
    // Wrong-word, context-lite (checked before typos so their/there etc. win).
    sub(/\btheir (is|are|was|were)\b/gi, function (m, v) { return 'there ' + v.toLowerCase(); }, 'wrong-word');
    sub(/\bthere (house|car|dog|cat|school|home|room|book|phone|computer|family|friend|friends|name|idea|plan|team)\b/gi,
      function (m, n) { return 'their ' + n.toLowerCase(); }, 'wrong-word');
    sub(/\byour (welcome|going|coming|doing|right|wrong|kidding)\b/gi,
      function (m, v) { return "you're " + v.toLowerCase(); }, 'wrong-word');
    sub(/\byou're (house|car|dog|cat|school|home|room|book|phone|computer|family|name|idea|plan)\b/gi,
      function (m, n) { return 'your ' + n.toLowerCase(); }, 'wrong-word');
    sub(/\bits (a|an|the|raining|snowing|hot|cold|time|okay|ok|fine|going)\b/gi,
      function (m, v) { return "it's " + v.toLowerCase(); }, 'wrong-word');
    sub(/\bit's (tail|name|color|colour|size|shape|owner|cover|lid)\b/gi,
      function (m, n) { return 'its ' + n.toLowerCase(); }, 'wrong-word');
    sub(/\bto (much|many|late|fast|slow|big|small|hot|cold|far|soon)\b/gi,
      function (m, v) { return 'too ' + v.toLowerCase(); }, 'wrong-word');
    sub(/\btoo (go|do|be|see|make|get|run|play|eat|read|write)\b/gi,
      function (m, v) { return 'to ' + v.toLowerCase(); }, 'wrong-word');
    sub(/\b(more|better|bigger|smaller|faster|slower|older|younger|higher|lower) then\b/gi,
      function (m, v) { return v.toLowerCase() + ' than'; }, 'wrong-word');
    sub(/\b([a-z]{3,}er) then\b/gi, function (m, v) { return v.toLowerCase() + ' than'; }, 'wrong-word');
    sub(/\b(went|go|goes|going|came|come|ran|walked|drove|moved) too (school|home|work|bed|the|a|an|my|his|her|their)\b/gi,
      function (m, v, n) { return v.toLowerCase() + ' to ' + n.toLowerCase(); }, 'wrong-word');
    sub(/\bthe affect of\b/gi, 'the effect of', 'wrong-word');
    sub(/\bwill effect\b/gi, 'will affect', 'wrong-word');
    // Spelling (preserve leading capital).
    sub(/\b[A-Za-z']+\b/g, function (m) {
      var fix = TYPOS[m.toLowerCase()];
      if (!fix) return m;
      return /^[A-Z]/.test(m) ? fix.charAt(0).toUpperCase() + fix.slice(1) : fix;
    }, 'spelling');
    // Grammar: repeated words, a/an, spacing, punctuation spacing, capitalization.
    sub(/\b(\w+)(\s+\1\b)+/gi, function (m, w) { return w; }, 'grammar');
    sub(/\b(a|an) ([A-Za-z]+)/gi, function (m, art, next) {
      var vowelSound = /^[aeiou]/i.test(next) && !/^(uni|use|user|one|once|eu)/i.test(next) || /^(hour|honest|heir)/i.test(next);
      var want = vowelSound ? 'an' : 'a';
      return (/^[A-Z]/.test(art) ? want.charAt(0).toUpperCase() + want.slice(1) : want) + ' ' + next;
    }, 'grammar');
    sub(/[ \t]{2,}/g, ' ', 'grammar');
    sub(/\s+([,.!?;:])/g, function (m, p) { return p; }, 'grammar');
    sub(/\bi\b/g, 'I', 'grammar');
    sub(/(^|[.!?]\s+)([a-z])/g, function (m, pre, ch) { return pre + ch.toUpperCase(); }, 'grammar');
    out = out.trim();
    return { text: out, corrected: out, original: s(text), changes: changes, changed: changes.length > 0 };
  }

  /* ---------- Extractive summarization (main feature) ---------- */
  var STOP = {};
  'the a an and or but if then else of at by for with about into through after over between out against during without before under around among is are was were be been being have has had do does did will would shall should can could may might must i you he she it we they this that these those as to in on not no so very just'.split(' ')
    .forEach(function (w) { STOP[w] = true; });
  function summarizeDetailed(text, maxSentences) {
    var max = Math.max(1, maxSentences || 3), sents = sentencesOf(text);
    if (!sents.length) return { summary: '', sentences: [], scores: [] };
    if (sents.length <= max) return { summary: sents.join(' '), sentences: sents.slice(), scores: sents.map(function () { return 1; }) };
    var freq = {};
    sents.forEach(function (sent) { words(sent).forEach(function (w) { if (!STOP[w] && w.length > 2) freq[w] = (freq[w] || 0) + 1; }); });
    var scored = sents.map(function (sent, i) {
      var ws = words(sent).filter(function (w) { return !STOP[w]; });
      var score = ws.reduce(function (a, w) { return a + (freq[w] || 0); }, 0) / Math.max(1, ws.length);
      if (i === 0) score *= 1.25;                       // lead sentence usually carries the point
      if (/\d/.test(sent)) score *= 1.1;                 // concrete facts survive
      if (sent.length < 25) score *= 0.7;                // fragments rarely summarize
      return { sent: sent, i: i, score: Math.round(score * 1000) / 1000 };
    });
    var picked = scored.slice().sort(function (a, b) { return b.score - a.score; }).slice(0, max)
      .sort(function (a, b) { return a.i - b.i; });     // restore original order
    return { summary: picked.map(function (p) { return p.sent; }).join(' '),
      sentences: picked.map(function (p) { return p.sent; }),
      scores: scored.map(function (x) { return x.score; }) };
  }
  function summarize(text, maxSentences) { return summarizeDetailed(text, maxSentences).summary; }

  /* ---------- Explain-like levels (framing transform, no new facts) ---------- */
  var SIMPLE_WORDS = { utilize: 'use', approximately: 'about', demonstrate: 'show', purchase: 'buy',
    require: 'need', sufficient: 'enough', numerous: 'many', therefore: 'so', however: 'but',
    additionally: 'also', consequently: 'so', attempt: 'try', assist: 'help', regarding: 'about',
    initially: 'at first', eventually: 'in the end', complicated: 'hard', essential: 'needed' };
  function explainLike(text, level) {
    var lvl = ['simple', 'normal', 'detailed'].indexOf(level) >= 0 ? level : 'normal';
    var body = s(text).trim();
    if (!body) return '';
    if (lvl === 'simple') {
      var simple = body.replace(/\b[A-Za-z]+\b/g, function (m) {
        var f = SIMPLE_WORDS[m.toLowerCase()]; if (!f) return m;
        return /^[A-Z]/.test(m) ? f.charAt(0).toUpperCase() + f.slice(1) : f;
      });
      var short = sentencesOf(simple).map(function (sent) {
        return words(sent).length > 18 ? summarize(sent, 1) : sent;
      }).join(' ');
      return 'In simple words: ' + short;
    }
    if (lvl === 'detailed') {
      return 'Detailed explanation:\n' + body +
        '\n\nKey points:\n' + sentencesOf(body).slice(0, 5).map(function (x) { return '- ' + x; }).join('\n') +
        '\n\nCheck yourself: can you say the main idea back in your own words?';
    }
    return body;
  }

  /* ---------- Changelog expiry: visible for < 1 day ---------- */
  var DAY_MS = 86400000;
  function changelogExpiry(entry) {
    var t = toTime(entry && (entry.date || entry.createdAt || entry.timestamp), null);
    return t == null ? null : t + DAY_MS;
  }
  function isChangelogVisible(entry, now) {
    var t = toTime(entry && (entry.date || entry.createdAt || entry.timestamp), null);
    if (t == null) return false;
    var age = toTime(now, Date.now()) - t;
    return age >= -5 * 60 * 1000 && age < DAY_MS; // tiny future skew allowed, gone at exactly 1 day
  }
  function visibleChangelog(entries, now) {
    return (entries || []).filter(function (e) { return isChangelogVisible(e, now); });
  }

  /* ---------- Hidden stats ---------- */
  function hiddenStats(input) {
    input = input || {};
    var thingsKnown = input.thingsKnown != null ? input.thingsKnown
      : (input.memories ? input.memories.length : 0) + (input.factsKnown || 0);
    var habitPoints = 0, breakdown = {};
    (input.habits || []).forEach(function (h) {
      var pts = h.points != null ? h.points : (h.streak || 0) * 10 + (h.count || h.completions || 0) * 2;
      habitPoints += pts; breakdown[h.name || 'habit'] = pts;
    });
    if (input.habitPoints != null) habitPoints = input.habitPoints;
    var bonus = (input.conversations || 0) + (input.correctionsLearned || 0) * 5 + (input.quizzesPassed || 0) * 20;
    var total = thingsKnown + habitPoints + bonus;
    return { thingsKnown: thingsKnown, habitPoints: habitPoints, bonusPoints: bonus,
      totalPoints: total, level: Math.floor(Math.sqrt(Math.max(0, total) / 10)) + 1, breakdown: breakdown };
  }

  /* ---------- Hyperspeed flag ---------- */
  function hyperspeedFlag(input) {
    input = input || {};
    var enabled = !!(input.enabled || input.hyperspeed);
    var mult = enabled ? clamp(Number(input.speedMultiplier || input.speed || 2), 1, 4) : 1;
    var blocked = enabled && (input.battery != null && input.battery < 15);
    if (blocked) { enabled = false; mult = 1; }
    return { enabled: enabled, speedMultiplier: mult,
      label: enabled ? 'Hyperspeed x' + mult : 'Normal speed',
      reason: blocked ? 'Battery too low for hyperspeed' : (enabled ? 'Hyperspeed on' : 'Hyperspeed off') };
  }
  function toggleHyperspeed(state) {
    state = state || {};
    return hyperspeedFlag(Object.assign({}, state, { enabled: !state.enabled }));
  }

  /* ---------- Offline queue (persist-agnostic) ---------- */
  function enqueue(queue, item) { return (queue || []).concat([item]); }
  function dequeue(queue) {
    var q = (queue || []).slice();
    return { item: q.length ? q.shift() : null, queue: q };
  }
  function createOfflineQueue(initial) {
    var items = (initial || []).slice(), counter = items.length;
    return {
      enqueue: function (item) {
        var entry = (item && typeof item === 'object')
          ? Object.assign({ id: item.id != null ? item.id : 'q' + (++counter) }, item)
          : { id: 'q' + (++counter), payload: item };
        items.push(entry); return entry;
      },
      dequeue: function () { return items.length ? items.shift() : null; },
      peek: function () { return items[0] || null; },
      size: function () { return items.length; },
      items: function () { return items.slice(); },
      remove: function (id) {
        var before = items.length;
        items = items.filter(function (x) { return x.id !== id; });
        return items.length < before;
      },
      clear: function () { items = []; },
      toJSON: function () { return items.slice(); }
    };
  }

  /* ---------- Delete-message forget-point ---------- */
  function forgetPoint(messages, target, memories) {
    var list = messages || [], idx = -1;
    if (typeof target === 'number') idx = target;
    else for (var i = 0; i < list.length; i++)
      if (list[i] && (list[i].id === target || list[i].messageId === target)) { idx = i; break; }
    if (idx < 0 || idx >= list.length)
      return { ok: false, kept: list.slice(), removed: [], forgetFromIndex: -1, memoriesKept: (memories || []).slice(), memoriesDropped: [] };
    var point = list[idx];
    var keptMem = [], droppedMem = [];
    (memories || []).forEach(function (m) {
      var fromIdx = m && (m.sourceMessageIndex != null ? m.sourceMessageIndex : m.messageIndex);
      var fromId = m && (m.sourceMessageId || m.messageId);
      var drop = (fromIdx != null && fromIdx >= idx) ||
        (fromId != null && list.slice(idx).some(function (x) { return x && (x.id === fromId || x.messageId === fromId); }));
      (drop ? droppedMem : keptMem).push(m);
    });
    return { ok: true, kept: list.slice(0, idx), removed: list.slice(idx),
      forgetFromIndex: idx, forgetPointId: point && (point.id || point.messageId) || null,
      forgetFromTime: point && (point.timestamp || point.date || null),
      memoriesKept: keptMem, memoriesDropped: droppedMem };
  }

  /* ---------- Math question solver (general patterns, no eval) ----------
     Handles percent-of, powers, squares/roots, triangle third angle,
     averages, fractions-of, and plain arithmetic with word operators.
     Returns {ok, value, explanation} or null when it is not confident
     the text is a math question (callers then try the knowledge base). */
  function evalArithmetic(expr) {
    var tokens = s(expr).replace(/×/g, '*').replace(/÷/g, '/')
      .match(/\d+(?:\.\d+)?|[+\-*/^%()]/g);
    if (!tokens) return null;
    var pos = 0;
    function peek() { return tokens[pos]; }
    function parseExpr() {
      var v = parseTerm();
      while (peek() === '+' || peek() === '-') {
        var op = tokens[pos++], r = parseTerm();
        v = op === '+' ? v + r : v - r;
      }
      return v;
    }
    function parseTerm() {
      var v = parsePower();
      while (peek() === '*' || peek() === '/') {
        var op = tokens[pos++], r = parsePower();
        if (op === '/' && r === 0) throw new Error('div0');
        v = op === '*' ? v * r : v / r;
      }
      return v;
    }
    function parsePower() {           // ^ is right-associative
      var base = parseFactor();
      if (peek() === '^') { pos++; return Math.pow(base, parsePower()); }
      return base;
    }
    function parseFactor() {
      var t = tokens[pos++];
      if (t === '(') { var v = parseExpr(); if (tokens[pos++] !== ')') throw new Error('paren'); return postfix(v); }
      if (t === '-') return -parseFactor();
      if (t === '+') return parseFactor();
      var n = Number(t);
      if (!isFinite(n)) throw new Error('bad token ' + t);
      return postfix(n);
    }
    function postfix(v) {             // 50% means 0.5 inside an expression
      while (peek() === '%') { pos++; v = v / 100; }
      return v;
    }
    try {
      var value = parseExpr();
      return pos === tokens.length && isFinite(value) ? value : null;
    } catch (e) { return null; }
  }
  function mathResult(value, explanation) {
    if (value == null || !isFinite(value)) return null;
    var rounded = Math.round(value * 1e10) / 1e10;
    return { ok: true, value: rounded, explanation: explanation };
  }
  function solveMathQuestion(text) {
    var t = s(text).toLowerCase().replace(/,/g, '').trim();
    var m;
    // Triangle: two known angles -> third (angles sum to 180 degrees)
    if (/\btriangle\b/.test(t) && /\b(third|other|remaining|missing)\b/.test(t)) {
      var nums = (t.match(/-?\d+(?:\.\d+)?/g) || []).map(Number)
        .filter(function (n) { return n > 0 && n < 180; });
      if (nums.length >= 2) {
        var third = 180 - nums[0] - nums[1];
        if (third > 0) return mathResult(third,
          'Triangle angles add to 180 degrees: 180 - ' + nums[0] + ' - ' + nums[1] + ' = ' + third + ' degrees.');
      }
      return null;
    }
    // Percent of a number: "15% of 200", "15 percent of 200"
    m = t.match(/(-?\d+(?:\.\d+)?)\s*(?:%|percent)\s+of\s+(-?\d+(?:\.\d+)?)/);
    if (m) return mathResult(Number(m[1]) / 100 * Number(m[2]),
      m[1] + '% of ' + m[2] + ' = ' + m[1] + '/100 x ' + m[2] + '.');
    // Increase / decrease by a percent
    m = t.match(/\b(increase|decrease|reduce)\s+(-?\d+(?:\.\d+)?)\s+by\s+(\d+(?:\.\d+)?)\s*(?:%|percent)/);
    if (m) {
      var sign = m[1] === 'increase' ? 1 : -1;
      return mathResult(Number(m[2]) * (1 + sign * Number(m[3]) / 100),
        m[2] + (sign > 0 ? ' increased' : ' decreased') + ' by ' + m[3] + '%.');
    }
    // Fraction of a number: "3/4 of 80"
    m = t.match(/(-?\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)\s+of\s+(-?\d+(?:\.\d+)?)/);
    if (m && Number(m[2]) !== 0) return mathResult(Number(m[1]) / Number(m[2]) * Number(m[3]),
      m[1] + '/' + m[2] + ' of ' + m[3] + '.');
    // Powers: "2 to the power of 10", "2 raised to 10", "9 squared", "5 cubed"
    m = t.match(/(-?\d+(?:\.\d+)?)\s+(?:to the power of|raised to(?: the power of)?)\s+(-?\d+(?:\.\d+)?)/);
    if (m) return mathResult(Math.pow(Number(m[1]), Number(m[2])),
      m[1] + ' to the power of ' + m[2] + '.');
    m = t.match(/(-?\d+(?:\.\d+)?)\s+(squared|cubed)\b/);
    if (m) return mathResult(Math.pow(Number(m[1]), m[2] === 'squared' ? 2 : 3),
      m[1] + ' ' + m[2] + ' = ' + m[1] + ' x ' + m[1] + (m[2] === 'cubed' ? ' x ' + m[1] : '') + '.');
    // Roots: "square root of 81", "cube root of 27"
    m = t.match(/\b(square|cube) root of\s+(-?\d+(?:\.\d+)?)/);
    if (m) {
      var rootVal = m[1] === 'square' ? Math.sqrt(Number(m[2])) : Math.cbrt(Number(m[2]));
      return mathResult(rootVal, 'The ' + m[1] + ' root of ' + m[2] + '.');
    }
    // Average / mean of a list: "average of 4, 8 and 9" (commas already stripped)
    m = t.match(/\b(?:average|mean) of\s+([\d.\s]+(?:and\s+[\d.]+)?)/);
    if (m) {
      var list = (m[1].match(/\d+(?:\.\d+)?/g) || []).map(Number);
      if (list.length >= 2) {
        var sum = list.reduce(function (a, b) { return a + b; }, 0);
        return mathResult(sum / list.length,
          'Average of ' + list.join(', ') + ' = ' + sum + ' / ' + list.length + '.');
      }
    }
    // Plain arithmetic, incl. word operators. The whole remainder must be
    // arithmetic, so fact questions containing numbers are not hijacked.
    var expr = t.replace(/^(what is|what's|calculate|compute|how much is|solve)\s+/, '')
      .replace(/\?+$/, '').trim()
      .replace(/\bmultiplied by\b/g, '*').replace(/\btimes\b/g, '*')
      .replace(/\bdivided by\b/g, '/').replace(/\bplus\b/g, '+')
      .replace(/\bminus\b/g, '-')
      .replace(/(\d)\s*x\s*(\d)/g, '$1*$2');
    if (/^[\d\s.+\-*/^%()]+$/.test(expr) && /\d/.test(expr) && /[+\-*/^%]/.test(expr)) {
      var v = evalArithmetic(expr);
      if (v != null) return mathResult(v, expr.replace(/\s+/g, ' ') + ' = ' + (Math.round(v * 1e10) / 1e10) + '.');
    }
    return null;
  }

  /* ---------- Knowledge-base search (general retrieval) ----------
     Whole-word matching with light stemming, IDF weighting (rare words
     count more), field weights (name/alias > props > definition), exact
     name/alias phrase bonus, and small abbreviation expansion. Below the
     confidence threshold it returns null — an honest unknown, no guess.
     kb entries: {name, aliases[], chain[], def, props{}}. */
  var KB_STOP = {};
  ('what is the a an of in on to for did do does who which how many much are was were at by from ' +
   'it its this that with as or and be can you tell me about commonly called named known stand mean call common nam')
    .split(' ').forEach(function (w) { KB_STOP[w] = true; });
  var KB_SYNONYMS = { const: ['constant'], constant: ['const'],
    js: ['javascript'], javascript: ['js'], tv: ['television'],
    television: ['tv'], pc: ['computer'], photo: ['photograph'] };
  function kbStem(w) {
    if (w.length > 4 && /ies$/.test(w)) w = w.slice(0, -3) + 'y';
    else if (w.length > 6 && /ing$/.test(w)) w = w.slice(0, -3);
    else if (w.length > 5 && /ed$/.test(w)) w = w.slice(0, -2);
    else if (w.length > 4 && /es$/.test(w)) w = w.slice(0, -2);
    else if (w.length > 3 && /s$/.test(w) && !/ss$/.test(w)) w = w.slice(0, -1);
    if (w.length > 4 && /e$/.test(w)) w = w.slice(0, -1);
    return w;
  }
  function kbTokens(text) {
    return norm(text).split(' ').filter(Boolean).map(kbStem);
  }
  function searchKnowledgeBase(question, kb) {
    if (!Array.isArray(kb) || !kb.length) return null;
    var qNorm = ' ' + norm(question) + ' ';
    var qTokens = [];
    kbTokens(question).forEach(function (tok) {
      if (KB_STOP[tok] || tok.length < 2) return;
      if (qTokens.indexOf(tok) < 0) qTokens.push(tok);
      (KB_SYNONYMS[tok] || []).forEach(function (syn) {
        var st = kbStem(syn);
        if (qTokens.indexOf(st) < 0) qTokens.push(st);
      });
    });
    if (!qTokens.length) return null;
    // Document frequency for IDF, over all searchable fields.
    var fields = kb.map(function (e) {
      var propsText = Object.keys(e.props || {}).map(function (k) {
        return k + ' ' + e.props[k];
      }).join(' ');
      return {
        entry: e,
        name: kbTokens(e.name),
        alias: kbTokens((e.aliases || []).join(' ')),
        chain: kbTokens((e.chain || []).join(' ')),
        props: kbTokens(propsText),
        def: kbTokens(e.def || '')
      };
    });
    var df = {};
    fields.forEach(function (f) {
      var seen = {};
      ['name', 'alias', 'chain', 'props', 'def'].forEach(function (k) {
        f[k].forEach(function (tok) { seen[tok] = true; });
      });
      Object.keys(seen).forEach(function (tok) { df[tok] = (df[tok] || 0) + 1; });
    });
    function idf(tok) { return Math.log(1 + kb.length / (1 + (df[tok] || 0))); }
    var FIELD_W = { name: 6, alias: 5, props: 2.5, chain: 2, def: 1.5 };
    var best = null, bestScore = 0, bestMatched = 0;
    fields.forEach(function (f) {
      var score = 0, matched = 0;
      qTokens.forEach(function (tok) {
        var w = 0;
        ['name', 'alias', 'props', 'chain', 'def'].forEach(function (k) {
          if (f[k].indexOf(tok) >= 0) w = Math.max(w, FIELD_W[k]);
        });
        if (w > 0) { matched++; score += w * (0.5 + idf(tok) / 4); }
      });
      // Exact name/alias phrase in the question is a strong signal, but a
      // single common word ("sun", "ocean") must not outrank an entry that
      // matches the whole question — scale single words by rarity (IDF).
      [f.entry.name].concat(f.entry.aliases || []).forEach(function (phrase) {
        var p = norm(phrase);
        if (p.length >= 3 && qNorm.indexOf(' ' + p + ' ') >= 0) {
          var pw = p.split(' ');
          // Multiword phrases earn a big bonus. A single-word name/alias
          // exactly in the question is an identity signal, scaled by
          // rarity so common words (sun/ocean) cannot outrank an entry
          // matching the whole question.
          if (pw.length >= 2) score += 10 + pw.length * 4;
          else score += 1 + idf(kbStem(pw[0])) / 2;
        }
      });
      if (matched) score *= 0.4 + 0.6 * (matched / qTokens.length);
      if (score > bestScore) { bestScore = score; best = f.entry; bestMatched = matched; }
    });
    // Honest-unknown gate: need a real signal, not one common word.
    if (!best || bestScore < 8 || bestMatched === 0) return null;
    var answer = best.def || best.name;
    if (best.aliases && best.aliases.length)
      answer += ' Also known as: ' + best.aliases.join(', ') + '.';
    var propBits = Object.keys(best.props || {}).map(function (k) {
      return k + ': ' + best.props[k];
    });
    if (propBits.length) answer += ' ' + propBits.join('; ') + '.';
    return { entry: best, score: Math.round(bestScore * 10) / 10,
      matched: bestMatched, answer: answer };
  }

  return { version: VERSION, parseIntent: parseIntent, extractSlots: extractSlots,
    resolvePronouns: resolvePronouns, makePlan: makePlan, verifyPlan: verifyPlan,
    checkConflicts: checkConflicts, assignResource: assignResource, selfCheck: selfCheck,
    routeUnknown: routeUnknown, classifyThink: classifyThink, memoryHygiene: memoryHygiene,
    grammarFix: grammarFix, summarize: summarize, summarizeDetailed: summarizeDetailed,
    explainLike: explainLike, changelogExpiry: changelogExpiry,
    isChangelogVisible: isChangelogVisible, visibleChangelog: visibleChangelog,
    hiddenStats: hiddenStats, hyperspeedFlag: hyperspeedFlag, toggleHyperspeed: toggleHyperspeed,
    createOfflineQueue: createOfflineQueue, enqueue: enqueue, dequeue: dequeue,
    forgetPoint: forgetPoint, sentencesOf: sentencesOf,
    evalArithmetic: evalArithmetic, solveMathQuestion: solveMathQuestion,
    searchKnowledgeBase: searchKnowledgeBase };
});
