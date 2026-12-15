'use strict';
/* Atlas Everyday (Wave 2) — pure local helpers, no deps, no network, no secrets.
   Browser: window.AtlasEveryday. Node: module.exports. All state is plain
   JSON-able data the caller owns/persists; functions never mutate inputs
   unless the name says so (pantry/budget/registry helpers return new state). */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.AtlasEveryday = api;
})(typeof window !== 'undefined' ? window : null, function () {
  const DAY = 86400000, HOUR = 3600000, MIN = 60000;
  let seq = 0;
  const uid = (p, opts) => (opts && opts.id) || (p + '-' + (++seq).toString(36) + '-' + Date.now().toString(36));
  const nowOf = (opts, fb) => (opts && opts.now != null ? opts.now : (fb != null ? fb : Date.now()));
  const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, Number(n) || 0));
  const norm = s => String(s == null ? '' : s).trim().toLowerCase().replace(/\s+/g, ' ');
  const clone = o => JSON.parse(JSON.stringify(o == null ? null : o));
  // Deterministic PRNG so quizzes shuffle the same way in tests / re-opens.
  function rng(seed) { let s = (seed >>> 0) || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
  function shuffled(arr, seed) {
    const a = arr.slice(), r = rng(seed == null ? 42 : seed);
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }

  /* ---------------- tasks / timers / reminders ---------------- */
  const PRIORITIES = ['low', 'normal', 'high'];
  function createTask(input, opts) {
    input = typeof input === 'string' ? { title: input } : (input || {});
    const now = nowOf(opts);
    return {
      id: uid('task', opts), kind: 'task', title: String(input.title || 'Untitled task').trim(),
      group: String(input.group || 'General'), priority: PRIORITIES.includes(input.priority) ? input.priority : 'normal',
      dueAt: input.dueAt != null ? Number(input.dueAt) : null,
      remindAt: input.remindAt != null ? Number(input.remindAt) : (input.remindWhen != null ? parseRemindWhen(input.remindWhen, now) : null),
      status: 'open', notes: String(input.notes || ''), createdAt: now, completedAt: null,
    };
  }
  const prioRank = t => PRIORITIES.indexOf(t.priority || 'normal');
  const byDueThenPrio = (a, b) =>
    ((a.dueAt == null ? Infinity : a.dueAt) - (b.dueAt == null ? Infinity : b.dueAt)) || (prioRank(b) - prioRank(a));
  function organizeTasks(tasks, now) {
    now = now == null ? Date.now() : now;
    const start = new Date(now); start.setHours(0, 0, 0, 0);
    const out = { overdue: [], today: [], upcoming: [], noDate: [], paused: [], done: [] };
    for (const t of tasks || []) {
      if (t.status === 'done') out.done.push(t);
      else if (t.status === 'paused') out.paused.push(t);
      else if (t.dueAt == null) out.noDate.push(t);
      else if (t.dueAt < start.getTime()) out.overdue.push(t);
      else if (t.dueAt < start.getTime() + DAY) out.today.push(t);
      else out.upcoming.push(t);
    }
    Object.values(out).forEach(l => l.sort(byDueThenPrio));
    out.counts = Object.fromEntries(Object.entries(out).filter(([k]) => k !== 'counts').map(([k, v]) => [k, v.length]));
    out.next = out.overdue[0] || out.today[0] || out.upcoming[0] || out.noDate[0] || null;
    return out;
  }
  function groupTasks(tasks, by) {
    by = ['group', 'priority', 'status'].includes(by) ? by : 'group';
    const out = {};
    for (const t of tasks || []) (out[t[by] || 'General'] = out[t[by] || 'General'] || []).push(t);
    Object.values(out).forEach(l => l.sort(byDueThenPrio));
    return out;
  }
  // Pause/resume works for tasks, reminders and (with timing) timers.
  function pauseItem(item, now) {
    if (!item || item.status === 'done' || item.status === 'paused') return item;
    const it = Object.assign({}, item, { status: 'paused', pausedAt: now == null ? Date.now() : now });
    if (it.kind === 'timer' && it.endsAt != null) it.remainingMs = Math.max(0, it.endsAt - it.pausedAt);
    return it;
  }
  function resumeItem(item, now) {
    if (!item || item.status !== 'paused') return item;
    now = now == null ? Date.now() : now;
    const it = Object.assign({}, item, { status: item.kind === 'timer' ? 'running' : 'open', pausedAt: null });
    if (it.kind === 'timer') it.endsAt = now + Math.max(0, it.remainingMs || 0);
    return it;
  }
  function completeTask(task, now) {
    return Object.assign({}, task, { status: 'done', completedAt: now == null ? Date.now() : now });
  }
  function createTimer(label, duration, opts) {
    // duration: ms number, or {minutes}/{seconds}/{ms}
    const ms = typeof duration === 'number' ? duration
      : duration && duration.minutes != null ? duration.minutes * MIN
      : duration && duration.seconds != null ? duration.seconds * 1000
      : duration && duration.ms != null ? duration.ms : 5 * MIN;
    const now = nowOf(opts);
    return { id: uid('timer', opts), kind: 'timer', label: String(label || 'Timer'),
      durationMs: Math.max(0, ms), remainingMs: Math.max(0, ms), endsAt: now + Math.max(0, ms),
      status: 'running', createdAt: now, pausedAt: null };
  }
  function timerRemaining(timer, now) {
    if (!timer) return 0;
    if (timer.status === 'paused') return Math.max(0, timer.remainingMs || 0);
    if (timer.status === 'done') return 0;
    return Math.max(0, (timer.endsAt || 0) - (now == null ? Date.now() : now));
  }
  const isTimerDone = (timer, now) => !!timer && timer.status !== 'paused' && timerRemaining(timer, now) <= 0;
  function createReminder(text, remindWhen, opts) {
    const now = nowOf(opts);
    const at = typeof remindWhen === 'number' ? remindWhen : parseRemindWhen(remindWhen, now);
    return { id: uid('rem', opts), kind: 'reminder', text: String(text || ''), remindAt: at,
      status: 'open', group: (opts && opts.group) || 'General', createdAt: now, snoozedUntil: null };
  }
  // "in 20 minutes" | "in 2 hours" | "in 3 days" | "tomorrow" | "tonight" | "at 7:30" / "at 19:30"
  function parseRemindWhen(text, now) {
    if (text == null) return null;
    if (typeof text === 'number') return text;
    now = now == null ? Date.now() : now;
    const s = norm(text);
    let m = s.match(/^in (\d+(?:\.\d+)?)\s*(m|min|mins|minute|minutes|h|hr|hour|hours|d|day|days)$/);
    if (m) { const n = parseFloat(m[1]); return now + n * (/^m/.test(m[2]) ? MIN : /^h/.test(m[2]) ? HOUR : DAY); }
    if (s === 'tomorrow') { const d = new Date(now + DAY); d.setHours(9, 0, 0, 0); return d.getTime(); }
    if (s === 'tonight') { const d = new Date(now); d.setHours(20, 0, 0, 0); return d.getTime() > now ? d.getTime() : d.getTime() + DAY; }
    m = s.match(/^(?:at\s+)?(\d{1,2}):(\d{2})\s*(am|pm)?$/);
    if (m) {
      let h = +m[1]; if (m[3] === 'pm' && h < 12) h += 12; if (m[3] === 'am' && h === 12) h = 0;
      const d = new Date(now); d.setHours(h, +m[2], 0, 0);
      return d.getTime() > now ? d.getTime() : d.getTime() + DAY; // next occurrence
    }
    return null;
  }
  function dueReminders(reminders, now) {
    now = now == null ? Date.now() : now;
    return (reminders || []).filter(r => r.status === 'open' && r.remindAt != null && r.remindAt <= now &&
      !(r.snoozedUntil && r.snoozedUntil > now)).sort((a, b) => a.remindAt - b.remindAt);
  }
  function snoozeReminder(reminder, minutes, now) {
    now = now == null ? Date.now() : now;
    return Object.assign({}, reminder, { snoozedUntil: now + (minutes || 10) * MIN, remindAt: now + (minutes || 10) * MIN });
  }

  /* ---------------- morning summary / wind-down (first-open ask) ---------------- */
  const FIRST_OPEN_FEATURES = ['morningSummary', 'windDown', 'focusGuard', 'pantry', 'pluginStore'];
  const needsFirstOpenAsk = (state, feature) => !(state && state.asked && state.asked[feature]);
  function markFirstOpenAsked(state, feature, enabled) {
    const s = clone(state || {}); s.asked = s.asked || {}; s.enabled = s.enabled || {};
    s.asked[feature] = true; if (enabled != null) s.enabled[feature] = !!enabled;
    return s;
  }
  function morningSummary(input) {
    input = input || {};
    const now = input.now == null ? Date.now() : input.now;
    const org = organizeTasks(input.tasks || [], now);
    const due = dueReminders(input.reminders || [], now);
    const hour = new Date(now).getHours();
    const greeting = (hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening') +
      (input.name ? ', ' + input.name : '') + '.';
    const lines = [greeting];
    if (input.weather) lines.push('Weather: ' + input.weather);
    if (org.overdue.length) lines.push(org.overdue.length + ' overdue: ' + org.overdue.map(t => t.title).join(', ') + '.');
    lines.push(org.today.length ? 'Today: ' + org.today.map(t => t.title).join(', ') + '.' : 'Nothing due today.');
    if (due.length) lines.push('Reminders due: ' + due.map(r => r.text).join(', ') + '.');
    if (org.next && !org.today.includes(org.next) && !org.overdue.includes(org.next))
      lines.push('Next up: ' + org.next.title + '.');
    return { greeting, lines, text: lines.join(' '), organized: org, dueReminders: due,
      askFirstOpen: needsFirstOpenAsk(input.firstOpenState, 'morningSummary'),
      askPrompt: 'Want a morning summary like this each day? You can turn it off anytime.' };
  }
  function windDownRoutine(input) {
    input = input || {};
    const bedtime = input.bedtime || '21:30';
    const steps = (input.steps && input.steps.length ? input.steps : [
      { label: 'Finish homework / pack bag for tomorrow', minutesBefore: 60 },
      { label: 'Screens dim, notifications quiet', minutesBefore: 45 },
      { label: 'Shower / brush teeth / pajamas', minutesBefore: 30 },
      { label: 'Read or calm music', minutesBefore: 15 },
      { label: 'Lights out', minutesBefore: 0 },
    ]).map(s => ({ label: s.label, minutesBefore: s.minutesBefore || 0 }))
      .sort((a, b) => b.minutesBefore - a.minutesBefore);
    return { bedtime, steps, totalMinutes: steps.length ? steps[0].minutesBefore : 0,
      text: 'Wind-down for ' + bedtime + ': ' + steps.map(s => s.label + ' (' + s.minutesBefore + ' min before)').join(' → '),
      askFirstOpen: needsFirstOpenAsk(input.firstOpenState, 'windDown'),
      askPrompt: 'Want Atlas to start a wind-down routine before bed? You choose the time and steps.' };
  }

  /* ---------------- quiz / teach-back / flashcards ---------------- */
  function flashcardsFromText(text) {
    const cards = [];
    for (const raw of String(text || '').split(/\n+/)) {
      const line = raw.replace(/^[-*•\d.)\s]+/, '').trim();
      if (!line) continue;
      let m = line.match(/^(.{1,80}?)\s*(?::|—|–|\s-\s)\s*(.+)$/);
      if (m) { cards.push({ front: m[1].trim(), back: m[2].trim() }); continue; }
      m = line.match(/^(.{2,60}?)\s+(?:is|are|means)\s+(.+?)\.?$/i);
      if (m) cards.push({ front: 'What is ' + m[1].trim() + '?', back: m[2].trim() });
    }
    return cards;
  }
  function makeQuiz(cards, opts) {
    opts = opts || {};
    const pool = (cards || []).filter(c => c && c.front && c.back);
    const picked = shuffled(pool, opts.seed).slice(0, opts.count || pool.length);
    return picked.map((c, i) => {
      const wrong = shuffled(pool.filter(x => x !== c), (opts.seed || 42) + i + 1)
        .slice(0, 3).map(x => x.back);
      const choices = shuffled([c.back].concat(wrong), (opts.seed || 42) + 100 + i);
      return { question: c.front, answer: c.back, choices, answerIndex: choices.indexOf(c.back) };
    });
  }
  function gradeQuiz(quiz, answers) {
    const results = (quiz || []).map((q, i) => {
      const a = (answers || [])[i];
      const given = typeof a === 'number' ? q.choices[a] : a;
      return { question: q.question, expected: q.answer, given: given == null ? null : given,
        correct: norm(given) === norm(q.answer) };
    });
    const score = results.filter(r => r.correct).length;
    return { score, total: results.length, percent: results.length ? Math.round(100 * score / results.length) : 0, results };
  }
  const STOP = new Set('the a an is are was were of to in and or it its that this with for on as at by be'.split(' '));
  const keywords = s => norm(s).replace(/[^a-z0-9 ]/g, ' ').split(' ').filter(w => w.length > 2 && !STOP.has(w));
  function teachBack(card, explanation) {
    const want = [...new Set(keywords(card && (card.back || card.answer || '')))];
    const said = new Set(keywords(explanation));
    const hit = want.filter(w => said.has(w)), missed = want.filter(w => !said.has(w));
    const score = want.length ? Math.round(100 * hit.length / want.length) : 0;
    return { score, hit, missed,
      feedback: score >= 80 ? 'Great teach-back — you covered the key ideas.'
        : score >= 50 ? 'Good start. Try adding: ' + missed.slice(0, 4).join(', ') + '.'
        : 'Not quite yet. Re-read the card, then explain it in your own words. Missing: ' + missed.slice(0, 4).join(', ') + '.' };
  }

  /* ---------------- pantry / fridge ---------------- */
  const keyOf = (name, loc) => norm(name) + '|' + norm(loc || 'pantry');
  function createPantry(items) {
    let p = { items: {} };
    for (const it of items || []) p = addToPantry(p, it.name, it.qty, it);
    return p;
  }
  function addToPantry(pantry, name, qty, opts) {
    opts = opts || {};
    const p = clone(pantry || { items: {} }); p.items = p.items || {};
    const k = keyOf(name, opts.location);
    const cur = p.items[k] || { name: String(name).trim(), qty: 0, unit: opts.unit || 'item', location: opts.location || 'pantry' };
    cur.qty = Math.max(0, (cur.qty || 0) + (qty == null ? 1 : Number(qty)));
    if (opts.unit) cur.unit = opts.unit;
    if (opts.expiresAt != null) cur.expiresAt = opts.expiresAt;
    p.items[k] = cur;
    return p;
  }
  function subtractFromPantry(pantry, name, qty, opts) {
    opts = opts || {};
    const p = clone(pantry || { items: {} }); p.items = p.items || {};
    // No location given: take from wherever it is (pantry first, then fridge).
    let k = keyOf(name, opts.location);
    if (!p.items[k] && !opts.location) k = Object.keys(p.items).find(x => x.startsWith(norm(name) + '|')) || k;
    if (p.items[k]) p.items[k].qty = Math.max(0, p.items[k].qty - (qty == null ? 1 : Number(qty)));
    return p;
  }
  const pantryList = pantry => Object.values((pantry && pantry.items) || {})
    .sort((a, b) => a.location.localeCompare(b.location) || a.name.localeCompare(b.name));
  const lowStock = (pantry, threshold) => pantryList(pantry).filter(i => i.qty <= (threshold == null ? 1 : threshold));
  function shoppingList(pantry, wanted) {
    const have = new Map(pantryList(pantry).map(i => [norm(i.name), i.qty]));
    const list = [];
    for (const w of wanted || []) {
      const name = typeof w === 'string' ? w : w.name, need = typeof w === 'string' ? 1 : (w.qty || 1);
      const missing = need - (have.get(norm(name)) || 0);
      if (missing > 0) list.push({ name, qty: missing, unit: (w && w.unit) || 'item' });
    }
    // Plus anything that ran out completely.
    for (const i of pantryList(pantry)) if (i.qty === 0 && !list.some(x => norm(x.name) === norm(i.name)))
      list.push({ name: i.name, qty: 1, unit: i.unit });
    return list;
  }
  const RECIPES = [
    { name: 'Grilled cheese', ingredients: ['bread', 'cheese', 'butter'] },
    { name: 'Scrambled eggs', ingredients: ['eggs', 'butter', 'milk'] },
    { name: 'Pasta with tomato sauce', ingredients: ['pasta', 'tomato sauce', 'cheese'] },
    { name: 'Peanut butter sandwich', ingredients: ['bread', 'peanut butter'] },
    { name: 'Omelette', ingredients: ['eggs', 'cheese', 'milk'] },
    { name: 'Rice bowl', ingredients: ['rice', 'eggs', 'soy sauce'] },
    { name: 'Smoothie', ingredients: ['banana', 'milk', 'yogurt'] },
    { name: 'Quesadilla', ingredients: ['tortilla', 'cheese'] },
  ];
  function recipesFromIngredients(pantryOrNames, recipes) {
    const have = new Set((Array.isArray(pantryOrNames) ? pantryOrNames.map(x => norm(typeof x === 'string' ? x : x.name))
      : pantryList(pantryOrNames).filter(i => i.qty > 0).map(i => norm(i.name))));
    return (recipes || RECIPES).map(r => {
      const matched = r.ingredients.filter(i => have.has(norm(i)));
      const missing = r.ingredients.filter(i => !have.has(norm(i)));
      return { name: r.name, matched, missing, canMake: missing.length === 0,
        score: r.ingredients.length ? matched.length / r.ingredients.length : 0 };
    }).filter(r => r.matched.length).sort((a, b) => b.score - a.score || a.missing.length - b.missing.length);
  }

  /* ---------------- focus guard ---------------- */
  const SOCIAL_BLOCKLIST = ['tiktok', 'instagram', 'snapchat', 'facebook', 'twitter', 'x.com', 'reddit',
    'youtube shorts', 'discord', 'twitch', 'roblox', 'fortnite'];
  const TUTOR_ALLOWLIST = ['atlas', 'tutor', 'khan academy', 'dictionary', 'calculator', 'wikipedia', 'school', 'classroom'];
  function focusGuardDecision(input) {
    input = input || {};
    const target = norm(input.target || input.app || input.url || '');
    if (!input.focusOn) return { action: 'allow', reason: 'Focus guard is off.', category: 'off' };
    const extraAllow = (input.extraAllow || []).map(norm), extraBlock = (input.extraBlock || []).map(norm);
    if (extraAllow.some(a => a && target.includes(a))) return { action: 'allow', reason: 'On your allow list.', category: 'allowed' };
    if (input.allowTutor !== false && TUTOR_ALLOWLIST.some(a => target.includes(a)))
      return { action: 'allow', reason: 'Tutor / school tools stay allowed during focus.', category: 'tutor' };
    const hit = SOCIAL_BLOCKLIST.concat(extraBlock).find(b => b && target.includes(b));
    if (hit) return { action: 'block', reason: '"' + hit + '" is on the focus block list. Back to work — it will be there later.', category: 'social' };
    return { action: 'allow', reason: 'Not on the block list.', category: 'other' };
  }

  /* ---------------- story co-writer ---------------- */
  function storyContinue(story, opts) {
    opts = opts || {};
    const text = String(story || '').trim();
    const sentences = text.split(/(?<=[.!?])\s+/).filter(Boolean);
    const last = sentences[sentences.length - 1] || '';
    const tone = opts.tone || 'adventure';
    return { lastSentence: last, wordCount: text ? text.split(/\s+/).length : 0, tone,
      prompts: [
        'What goes wrong next for your main character?',
        'Add a sound, smell, or detail to the scene: "' + last.slice(0, 60) + '"',
        'Have another character react — surprised, scared, or suspicious?',
        'End the next paragraph on a cliffhanger question.',
      ],
      starter: last ? 'Then, without warning, ' : 'Once, in a place nobody had ever mapped, ' };
  }
  function endingFirstOutline(ending, opts) {
    opts = opts || {};
    const beats = opts.beats || 5;
    const labels = ['Opening: normal world, meet the hero', 'Problem appears', 'Hero tries and fails',
      'Big choice / darkest moment', 'Climax that earns the ending'];
    const steps = [];
    for (let i = 0; i < beats; i++) steps.push({ step: i + 1,
      label: labels[Math.min(i, labels.length - 1)],
      hint: i === beats - 1 ? 'Must lead straight into: ' + ending
        : 'Plant one clue that pays off in the ending: ' + ending });
    return { ending: String(ending || ''), steps, worksBackwards: true };
  }

  /* ---------------- homework checklist ---------------- */
  function homeworkChecklist(text) {
    const items = [];
    for (const raw of String(text || '').split(/\n+/)) {
      const line = raw.replace(/^[-*•\s]+/, '').replace(/^\[\s?[x ]?\]\s*/i, '').trim();
      if (!line) continue;
      const m = line.match(/^([A-Za-z][A-Za-z ]{1,24}):\s*(.+)$/);
      items.push({ id: 'hw-' + (items.length + 1), subject: m ? m[1].trim() : 'General',
        text: m ? m[2].trim() : line, done: /^\[x\]/i.test(raw.trim()) });
    }
    return { items, total: items.length, done: items.filter(i => i.done).length };
  }
  function toggleChecklist(checklist, id) {
    const items = (checklist.items || []).map(i => i.id === id ? Object.assign({}, i, { done: !i.done }) : i);
    return { items, total: items.length, done: items.filter(i => i.done).length,
      percent: items.length ? Math.round(100 * items.filter(i => i.done).length / items.length) : 0 };
  }

  /* ---------------- budget ---------------- */
  function createBudget(entries) { return { entries: (entries || []).map(e => addBudgetEntry({ entries: [] }, e).entries[0]) }; }
  function addBudgetEntry(budget, entry) {
    const e = { id: (entry && entry.id) || uid('bud'), label: String((entry && entry.label) || 'Entry'),
      amount: Math.abs(Number(entry && entry.amount) || 0),
      type: entry && entry.type === 'income' ? 'income' : 'expense',
      category: String((entry && entry.category) || 'General'), at: (entry && entry.at) || Date.now() };
    return { entries: ((budget && budget.entries) || []).concat([e]) };
  }
  function budgetTotals(budgetOrEntries) {
    const entries = Array.isArray(budgetOrEntries) ? budgetOrEntries : ((budgetOrEntries && budgetOrEntries.entries) || []);
    let income = 0, expense = 0; const byCategory = {};
    for (const e of entries) {
      const amt = Math.abs(Number(e.amount) || 0);
      if (e.type === 'income') income += amt; else expense += amt;
      byCategory[e.category || 'General'] = (byCategory[e.category || 'General'] || 0) + (e.type === 'income' ? amt : -amt);
    }
    const r2 = n => Math.round(n * 100) / 100;
    return { income: r2(income), expense: r2(expense), balance: r2(income - expense),
      byCategory: Object.fromEntries(Object.entries(byCategory).map(([k, v]) => [k, r2(v)])), count: entries.length };
  }

  /* ---------------- pet reminders ---------------- */
  function petReminders(pet, now) {
    pet = pet || {}; now = now == null ? Date.now() : now;
    const name = pet.name || 'Pet';
    const plan = pet.schedule || [
      { label: 'Feed ' + name, everyHours: 12 }, { label: 'Fresh water for ' + name, everyHours: 24 },
      { label: 'Walk / play with ' + name, everyHours: 24 }];
    const out = plan.map(s => {
      const last = s.lastDoneAt != null ? s.lastDoneAt : now - (s.everyHours || 24) * HOUR;
      const dueAt = last + (s.everyHours || 24) * HOUR;
      return { label: s.label, pet: name, dueAt, due: dueAt <= now, overdueByMs: Math.max(0, now - dueAt) };
    });
    if (pet.vetAt != null) out.push({ label: 'Vet visit for ' + name, pet: name, dueAt: pet.vetAt,
      due: pet.vetAt <= now, overdueByMs: Math.max(0, now - pet.vetAt) });
    return out.sort((a, b) => a.dueAt - b.dueAt);
  }

  /* ---------------- find-my-stuff registry ---------------- */
  function createRegistry(items) {
    let r = { items: {} };
    for (const it of items || []) r = registerItem(r, it.name, it.location, it);
    return r;
  }
  function registerItem(registry, name, location, opts) {
    const r = clone(registry || { items: {} }); r.items = r.items || {};
    r.items[norm(name)] = { name: String(name).trim(), location: String(location || ''),
      note: (opts && opts.note) || '', updatedAt: (opts && opts.now) || Date.now() };
    return r;
  }
  function findItem(registry, query) {
    const q = norm(query), items = Object.values((registry && registry.items) || {});
    return items.filter(i => norm(i.name).includes(q) || q.includes(norm(i.name)))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }
  const moveItem = (registry, name, location, opts) => registerItem(registry, name, location, opts);

  /* ---------------- data-as-password prefs (convenience, NOT security) ---------------- */
  const PREFS_LABEL = 'Convenience code only — this is NOT security and does not protect secrets.';
  const b64urlEncode = s => {
    const bytes = new TextEncoder().encode(s); let bin = '';
    bytes.forEach(b => { bin += String.fromCharCode(b); });
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  };
  const b64urlDecode = s => {
    const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
    return new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0)));
  };
  const checksum = s => { let h = 0; for (let i = 0; i < s.length; i++) h = ((h * 31) + s.charCodeAt(i)) >>> 0; return h.toString(36); };
  function encodePrefs(prefs) {
    const body = b64urlEncode(JSON.stringify(prefs || {}));
    return { code: 'ATLAS-PREFS1.' + body + '.' + checksum(body), label: PREFS_LABEL, isSecurity: false };
  }
  function decodePrefs(code) {
    try {
      const parts = String(code || '').trim().split('.');
      if (parts.length !== 3 || parts[0] !== 'ATLAS-PREFS1') return { ok: false, error: 'Not an Atlas prefs code.', label: PREFS_LABEL };
      if (checksum(parts[1]) !== parts[2]) return { ok: false, error: 'Code looks damaged (checksum mismatch).', label: PREFS_LABEL };
      return { ok: true, prefs: JSON.parse(b64urlDecode(parts[1])), label: PREFS_LABEL, isSecurity: false };
    } catch (e) { return { ok: false, error: 'Could not read that code.', label: PREFS_LABEL }; }
  }

  /* ---------------- plugin store (local manifests only) ---------------- */
  function validatePluginManifest(m) {
    const errors = [], warnings = [];
    if (!m || typeof m !== 'object') return { ok: false, errors: ['Manifest must be an object.'], warnings };
    if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(m.id || '')) errors.push('id must be lowercase letters/numbers/dashes.');
    if (!m.name || String(m.name).trim().length < 2) errors.push('name is required.');
    if (!/^\d+\.\d+\.\d+$/.test(m.version || '')) errors.push('version must look like 1.0.0.');
    if (!m.description) warnings.push('No description.');
    const perms = m.permissions || [];
    if (!Array.isArray(perms)) errors.push('permissions must be a list.');
    else for (const p of perms) if (!['storage', 'notifications', 'camera', 'microphone', 'location', 'network'].includes(p))
      errors.push('Unknown permission: ' + p);
    if (perms.includes('network')) warnings.push('Asks for network access — review before installing.');
    if (m.code || m.script || m.eval) errors.push('Manifests carry no code; plugins are data-only here.');
    return { ok: errors.length === 0, errors, warnings };
  }
  function createPluginStore(installed) { return { installed: clone(installed || []) }; }
  function installPlugin(store, manifest) {
    const v = validatePluginManifest(manifest);
    if (!v.ok) return { ok: false, errors: v.errors, store };
    const installed = ((store && store.installed) || []).slice();
    if (installed.some(p => p.id === manifest.id)) return { ok: false, errors: ['Already installed: ' + manifest.id], store };
    installed.push({ id: manifest.id, name: manifest.name, version: manifest.version,
      description: manifest.description || '', permissions: (manifest.permissions || []).slice(), enabled: true });
    return { ok: true, warnings: v.warnings, store: { installed } };
  }
  const listPlugins = store => clone((store && store.installed) || []);
  function uninstallPlugin(store, id) {
    return { installed: ((store && store.installed) || []).filter(p => p.id !== id) };
  }
  function setPluginEnabled(store, id, enabled) {
    return { installed: ((store && store.installed) || []).map(p => p.id === id ? Object.assign({}, p, { enabled: !!enabled }) : p) };
  }

  /* ---------------- Atlas mini + seasonal icon ---------------- */
  function seasonalIcon(dateOrMonth) {
    const month = typeof dateOrMonth === 'number' ? dateOrMonth
      : (dateOrMonth instanceof Date ? dateOrMonth.getMonth() : new Date(dateOrMonth || Date.now()).getMonth());
    if (month === 11 || month <= 1) return { season: 'winter', icon: '❄', label: 'Winter Atlas' };
    if (month <= 4) return { season: 'spring', icon: '🌱', label: 'Spring Atlas' };
    if (month <= 7) return { season: 'summer', icon: '☀', label: 'Summer Atlas' };
    return { season: 'autumn', icon: '🍂', label: 'Autumn Atlas' };
  }
  function atlasMini(state, now) {
    state = state || {}; now = now == null ? Date.now() : now;
    const org = organizeTasks(state.tasks || [], now);
    const due = dueReminders(state.reminders || [], now);
    const icon = seasonalIcon(new Date(now));
    const bits = [];
    if (org.overdue.length) bits.push(org.overdue.length + ' overdue');
    if (org.today.length) bits.push(org.today.length + ' due today');
    if (due.length) bits.push(due.length + ' reminder' + (due.length > 1 ? 's' : ''));
    return { icon: icon.icon, season: icon.season,
      headline: bits.length ? bits.join(' · ') : 'All clear',
      next: org.next ? org.next.title : null,
      quickActions: ['Add task', 'Start timer', 'Quiz me', 'Focus guard', 'Morning summary'] };
  }

  return { DAY, HOUR, MIN, PRIORITIES, FIRST_OPEN_FEATURES, SOCIAL_BLOCKLIST, TUTOR_ALLOWLIST, RECIPES, PREFS_LABEL,
    createTask, organizeTasks, groupTasks, pauseItem, resumeItem, completeTask,
    pauseTask: pauseItem, resumeTask: resumeItem, pauseTimer: pauseItem, resumeTimer: resumeItem,
    createTimer, timerRemaining, isTimerDone, createReminder, parseRemindWhen, dueReminders, snoozeReminder,
    needsFirstOpenAsk, markFirstOpenAsked, morningSummary, windDownRoutine,
    flashcardsFromText, makeQuiz, gradeQuiz, teachBack,
    createPantry, addToPantry, subtractFromPantry, pantryList, lowStock, shoppingList, recipesFromIngredients,
    focusGuardDecision, storyContinue, endingFirstOutline, homeworkChecklist, toggleChecklist,
    createBudget, addBudgetEntry, budgetTotals, petReminders,
    createRegistry, registerItem, findItem, moveItem,
    encodePrefs, decodePrefs, validatePluginManifest, createPluginStore, installPlugin,
    listPlugins, uninstallPlugin, setPluginEnabled, seasonalIcon, atlasMini };
});
