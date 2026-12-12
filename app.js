'use strict';
/* Atlas AI v5.2 — black/gray UI, main chat + side chats, feed, image
   generation (free Pollinations service), files (IndexedDB), export/import.
   Brain: built-in knowledge base, dictionary, learning, Wikipedia fallback.
   Image labeling + OCR lazy-load from CDN. Voice via Web Speech API.
   No autocorrect anywhere. No accounts — everything stays on this device. */

const $ = s => document.querySelector(s);
const chatEl = $('#chat'), inputEl = $('#input');

/* ---------- profile (localStorage + cookie), shared across chats ---------- */
const PROFILE_KEY = 'atlasAIProfileV1';
/* Voice replies OFF by default (Charlie, 2026-12-11 — briefly set ON
   ~20:34, reverted ~20:40): fresh/cleared profiles start with
   voice:false; a saved profile below overwrites it, so anyone who
   explicitly toggled voice on stays on. */
let profile = { name: '', voice: false, model: 'luna', defaultModel: 'auto',
                imageModel: 'sana', learned: {}, webLearned: {}, facts: [] };
try { Object.assign(profile, JSON.parse(localStorage.getItem(PROFILE_KEY) || '{}')); } catch (e) {}
/* Gemini key: separate localStorage entry, NEVER in profile or exports. */
const GEMINI_KEY_KEY = 'atlasGeminiKeyV1';
const getGeminiKey = () => { try { return localStorage.getItem(GEMINI_KEY_KEY) || ''; } catch (e) { return ''; } };
function setGeminiKey(k) {
  try { k ? localStorage.setItem(GEMINI_KEY_KEY, k) : localStorage.removeItem(GEMINI_KEY_KEY); } catch (e) {}
}
function saveProfile() {
  try { localStorage.setItem(PROFILE_KEY, JSON.stringify(profile)); } catch (e) {}
  if (profile.name) document.cookie = 'atlasAIName=' + encodeURIComponent(profile.name) + ';max-age=31536000;path=/;SameSite=Lax';
}

/* ---------- chats (main + side chats, localStorage) ---------- */
const CHATS_KEY = 'atlasAIChatsV2';
let chatState = { activeId: 'main', chats: [] };
try { Object.assign(chatState, JSON.parse(localStorage.getItem(CHATS_KEY) || '{}')); } catch (e) {}
if (!Array.isArray(chatState.chats)) chatState.chats = [];
if (!chatState.chats.some(c => c.id === 'main'))
  chatState.chats.unshift({ id: 'main', title: 'Main chat', created: Date.now(), updated: Date.now(), messages: [] });
if (!chatState.chats.some(c => c.id === chatState.activeId)) chatState.activeId = 'main';
function saveChats() {
  try { localStorage.setItem(CHATS_KEY, JSON.stringify(chatState)); } catch (e) {}
}
const activeChat = () => chatState.chats.find(c => c.id === chatState.activeId) || chatState.chats[0];
function pushMessage(chat, msg) {
  chat.messages.push(msg);
  chat.updated = Date.now();
  if (chat.messages.length > 300) chat.messages = chat.messages.slice(-300);
  saveChats();
}

/* ---------- files (IndexedDB, in-memory fallback) ---------- */
const fileStore = (() => {
  let dbPromise = null, memory = new Map(), useMemory = false;
  function open() {
    if (useMemory) return Promise.resolve(null);
    if (!dbPromise) dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open('atlas-ai-files', 1);
        req.onupgradeneeded = () => req.result.createObjectStore('files', { keyPath: 'id' });
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => { useMemory = true; resolve(null); };
      } catch (e) { useMemory = true; resolve(null); }
    });
    return dbPromise;
  }
  async function tx(mode, fn) {
    const db = await open();
    if (!db) return fn(null);
    return new Promise((resolve, reject) => {
      const t = db.transaction('files', mode);
      const req = fn(t.objectStore('files'));
      t.oncomplete = () => resolve(req && req.result);
      t.onerror = () => reject(t.error);
    });
  }
  return {
    async add(rec) {
      if (useMemory || !(await open())) { memory.set(rec.id, rec); return rec; }
      await tx('readwrite', s => s.put(rec)); return rec;
    },
    async get(id) {
      if (useMemory || !(await open())) return memory.get(id) || null;
      return (await tx('readonly', s => s.get(id))) || null;
    },
    async list() {
      let all;
      if (useMemory || !(await open())) all = [...memory.values()];
      else all = (await tx('readonly', s => s.getAll())) || [];
      return all.sort((a, b) => b.date - a.date);
    },
    async remove(id) {
      if (useMemory || !(await open())) { memory.delete(id); return; }
      await tx('readwrite', s => s.delete(id));
    },
    get persistent() { return !useMemory; }
  };
})();
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
async function saveFileRecord(name, blob, source) {
  const rec = { id: newId(), name, type: blob.type || 'application/octet-stream',
                size: blob.size, date: Date.now(), source, blob };
  await fileStore.add(rec);
  return rec;
}
function fmtSize(n) {
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  return (n / 1048576).toFixed(1) + ' MB';
}
function downloadBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

/* ---------- data ---------- */
let KB = [], DICT = {}, byName = new Map();
const DICT_COUNT = 12000; // dictionary.json entries (lazy-loaded on first define)
let dictPromise = null;
function loadDictionary() {
  if (!dictPromise) dictPromise = fetch('dictionary.json')
    .then(r => r.json()).then(d => { DICT = d; return d; })
    .catch(() => { dictPromise = null; return {}; });
  return dictPromise;
}
const dataReady = Promise.all([
  fetch('kb.json').then(r => r.json()).then(d => { KB = d; })
]).then(() => {
  for (const e of KB) {
    byName.set(norm(e.name), e);
    for (const a of e.aliases || []) if (!byName.has(norm(a))) byName.set(norm(a), e);
  }
}).catch(() => {});

/* ---------- helpers ---------- */
function norm(s) {
  return String(s || '').toLowerCase().replace(/[’']/g, "'")
    .replace(/[^a-z0-9\s']/g, ' ').replace(/\s+/g, ' ').trim();
}
function cap(s) { return s ? s[0].toUpperCase() + s.slice(1) : s; }
function levenshtein(a, b) {
  if (Math.abs(a.length - b.length) > 3) return 99;
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      dp[i][j] = Math.min(dp[i-1][j]+1, dp[i][j-1]+1, dp[i-1][j-1] + (a[i-1] === b[j-1] ? 0 : 1));
  return dp[a.length][b.length];
}
function findEntry(query) {
  const q = norm(query).replace(/^(the|a|an) /, '');
  if (!q) return null;
  if (byName.has(q)) return byName.get(q);
  if (q.endsWith('s') && byName.has(q.slice(0, -1))) return byName.get(q.slice(0, -1));
  if (q.endsWith('es') && byName.has(q.slice(0, -2))) return byName.get(q.slice(0, -2));
  let best = null;
  for (const [name, e] of byName) {
    if (name.length >= 3 && (' ' + q + ' ').includes(' ' + name + ' ') &&
        (!best || name.length > best[0].length)) best = [name, e];
  }
  if (best) return best[1];
  let bestScore = 99; best = null;
  for (const [name, e] of byName) {
    const d = levenshtein(q, name);
    if (d < bestScore) { bestScore = d; best = e; }
  }
  return bestScore <= Math.max(1, Math.floor(q.length / 5)) ? best : null;
}

/* ---------- safe math ---------- */
function tryMath(text) {
  let expr = String(text).toLowerCase()
    .replace(/[?]/g, '')
    .replace(/^(what is|what's|calculate|compute|solve|how much is)\s+/, '')
    .replace(/\bplus\b/g, '+').replace(/\bminus\b/g, '-')
    .replace(/\b(times|multiplied by)\b/g, '*').replace(/\b(divided by|over)\b/g, '/')
    .replace(/\bx\b/g, '*').replace(/\^/g, '**').trim();
  if (!/^[\d\s.+\-*/() %*]+$/.test(expr) || !/\d/.test(expr) || !/[+\-*/%]/.test(expr)) return null;
  try {
    const val = Function('"use strict";return(' + expr.replace(/%/g, '/100') + ')')();
    if (typeof val === 'number' && isFinite(val))
      return `That's ${Number.isInteger(val) ? val : Math.round(val * 1e10) / 1e10}.`;
  } catch (e) {}
  return null;
}

const JOKES = [
  "Why did the chicken cross the road? To get to the other side — and honestly, respect the commitment.",
  "Why don't scientists trust atoms? Because they make up everything.",
  "What do you call a fish without eyes? A fsh.",
  "Why did the math book look sad? It had too many problems.",
  "What does a cloud wear under its raincoat? Thunderwear.",
  "Why did the computer go to the doctor? It had a virus.",
  "How does a penguin build its house? Igloos it together.",
  "What did one wall say to the other? I'll meet you at the corner."
];

/* ---------- web lookup: multi-source consensus ----------
   Why the old fallback felt broken: it only tried an exact-title
   Wikipedia summary for a crudely stripped topic, so most real
   questions ("why is the sky blue", "how does Wi-Fi work") 404'd.
   Now: search-based lookup across independent free sources, pick the
   answer the sources most agree on, show no source list, and learn it.
   Sources (all curl-verified 2026-12-11: CORS *, JSON shape):
   Wikipedia search+summary, Simple Wikipedia search+summary,
   DuckDuckGo Instant Answers, Wikidata, Wiktionary definitions,
   Free Dictionary API (dictionaryapi.dev), Open Library. */
function fetchJson(url, ms = 9000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  return fetch(url, { signal: ctrl.signal, headers: { 'Accept': 'application/json' } })
    .then(r => { if (!r.ok) throw new Error('http ' + r.status); return r.json(); })
    .finally(() => clearTimeout(timer));
}
function stripHtml(html) {
  const d = document.createElement('div');
  d.innerHTML = String(html || '');
  return (d.textContent || '').replace(/\s+/g, ' ').trim();
}
function extractTopic(text) {
  let t = String(text || '').trim().replace(/\?+$/, '');
  t = t.replace(/^(please\s+)?(tell me about|explain|describe|define|definition of)\s+/i, '');
  t = t.replace(/^(what|who|where|when|why|how)\s+(is|are|was|were|does|do|did|can|could|would)\s+(the\s+|a\s+|an\s+)?/i, '');
  t = t.replace(/^(is|are|was|were|does|do|did|can|could)\s+(the\s+|a\s+|an\s+)?/i, '');
  t = t.replace(/\s+(work|works|happen|happens)$/i, '');
  return t.trim();
}
async function wikiSource(host, question, topic, weight, source) {
  const search = await fetchJson('https://' + host +
    '/w/api.php?action=query&list=search&format=json&origin=*&srlimit=3&srsearch=' +
    encodeURIComponent(question));
  const hits = ((search.query || {}).search || []);
  if (!hits.length) return null;
  // Prefer a hit whose title matches the topic; else first hit.
  const nt = norm(topic);
  const hit = hits.find(h => norm(h.title) === nt) ||
              hits.find(h => norm(h.title).includes(nt) || nt.includes(norm(h.title))) ||
              hits[0];
  const d = await fetchJson('https://' + host + '/api/rest_v1/page/summary/' +
    encodeURIComponent(hit.title.replace(/\s+/g, '_')));
  if (d.type === 'disambiguation' || !d.extract) return null;
  return { source, weight, title: d.title || hit.title, text: d.extract.trim() };
}
async function ddgSource(question) {
  const d = await fetchJson('https://api.duckduckgo.com/?q=' +
    encodeURIComponent(question) + '&format=json&no_html=1&skip_disambig=1');
  const text = (d.AbstractText || d.Answer || '').trim() ||
    (((d.RelatedTopics || []).find(r => r && r.Text) || {}).Text || '').trim();
  if (!text) return null;
  return { source: 'duckduckgo', weight: 2.5, title: d.Heading || '', text };
}
async function wikidataSource(topic) {
  const d = await fetchJson('https://www.wikidata.org/w/api.php?action=wbsearchentities' +
    '&language=en&format=json&origin=*&limit=3&search=' + encodeURIComponent(topic));
  const hit = (d.search || []).find(h => h.description) || (d.search || [])[0];
  if (!hit || !hit.description) return null;
  const label = (hit.label || topic);
  return { source: 'wikidata', weight: 1, title: label,
           text: cap(label) + ' is ' + hit.description.replace(/\.$/, '') + '.' };
}
async function wiktionarySource(word) {
  const d = await fetchJson('https://en.wiktionary.org/api/rest_v1/page/definition/' +
    encodeURIComponent(word));
  const entries = d.en || [];
  for (const e of entries) {
    for (const def of e.definitions || []) {
      const text = stripHtml(def.definition);
      if (text && text.length > 12 && !/^(senses relating|plural of|past tense|present participle)/i.test(text))
        return { source: 'wiktionary', weight: 2, title: word,
                 text: cap(word) + ' (' + (e.partOfSpeech || 'word').toLowerCase() + ') — ' + text };
    }
  }
  return null;
}
async function dictionaryApiSource(word) {
  const d = await fetchJson('https://api.dictionaryapi.dev/api/v2/entries/en/' +
    encodeURIComponent(word));
  const entry = Array.isArray(d) && d[0];
  if (!entry) return null;
  for (const meaning of entry.meanings || []) {
    const def = (meaning.definitions || [])[0];
    if (def && def.definition)
      return { source: 'dictionaryapi', weight: 2, title: word,
               text: cap(word) + ' (' + (meaning.partOfSpeech || 'word') + ') — ' + def.definition };
  }
  return null;
}
async function openLibrarySource(topic) {
  const d = await fetchJson('https://openlibrary.org/search.json?limit=3&fields=title,author_name,first_publish_year&q=' +
    encodeURIComponent(topic));
  const nt = norm(topic);
  const hit = (d.docs || []).find(b => norm(b.title) === nt);
  if (!hit) return null; // only when the topic really is a book title
  const author = (hit.author_name || [])[0];
  return { source: 'openlibrary', weight: 0.5, title: hit.title,
           text: '"' + hit.title + '" is a book' + (author ? ' by ' + author : '') +
                 (hit.first_publish_year ? ', first published in ' + hit.first_publish_year : '') + '.' };
}
const STOPWORDS = new Set(('the a an and or of to in is are was were be been it its this that ' +
  'with for on as at by from has have had not but they you he she we i').split(' '));
function contentWords(text) {
  return new Set(norm(text).split(' ').filter(w => w.length > 2 && !STOPWORDS.has(w)));
}
function consensusAnswer(candidates, topic) {
  const sets = candidates.map(c => contentWords(c.text));
  const topicWords = contentWords(topic);
  let best = null;
  candidates.forEach((c, i) => {
    let agreement = 0;
    candidates.forEach((o, j) => {
      if (i === j) return;
      let shared = 0;
      for (const w of sets[i]) if (sets[j].has(w)) shared++;
      agreement += shared / Math.max(4, Math.min(sets[i].size, sets[j].size));
    });
    const topicHit = [...topicWords].some(w => sets[i].has(w) || norm(c.title).includes(w)) ? 0.6 : 0;
    const lengthBonus = Math.min(0.8, c.text.length / 600);
    const score = c.weight + agreement * 1.6 + topicHit + lengthBonus;
    if (!best || score > best.score) best = { ...c, score, agreement };
  });
  let text = best.text.replace(/\s+/g, ' ').trim();
  if (text.length > 700) text = text.slice(0, 700).replace(/\s+\S*$/, '') + '…';
  // If the winner is short, add one agreeing sentence from the runner-up.
  if (text.length < 240 && candidates.length > 1) {
    const runner = candidates.filter(c => c !== best && c.source !== best.source)
      .sort((a, b) => b.weight - a.weight)[0];
    if (runner) {
      const sentence = (runner.text.match(/[^.!?]+[.!?]/) || [])[0];
      if (sentence && !norm(text).includes(norm(sentence).slice(0, 40)))
        text += ' ' + sentence.trim();
    }
  }
  return { text, sourcesUsed: candidates.map(c => c.source),
           agreement: best.agreement };
}
async function webLookup(question, opts = {}) {
  const topic = extractTopic(question) || question;
  const wordLike = norm(topic).split(' ').length <= 2;
  const jobs = [
    wikiSource('en.wikipedia.org', question, topic, 3, 'wikipedia'),
    wikiSource('simple.wikipedia.org', question, topic, 2, 'simple-wikipedia'),
    ddgSource(question),
    wikidataSource(topic)
  ];
  if (wordLike || opts.define) {
    jobs.push(wiktionarySource(norm(topic)));
    jobs.push(dictionaryApiSource(norm(topic)));
  }
  jobs.push(openLibrarySource(topic));
  const settled = await Promise.allSettled(jobs);
  const candidates = settled
    .filter(r => r.status === 'fulfilled' && r.value && r.value.text)
    .map(r => r.value);
  const anyReached = settled.some(r => r.status === 'fulfilled');
  if (!candidates.length)
    return { error: anyReached ? 'none' : 'offline', topic, sourcesUsed: [] };
  const { text, sourcesUsed, agreement } = consensusAnswer(candidates, topic);
  // Learn it: next time Atlas answers offline from memory.
  const key = norm(topic);
  if (key.length >= 3 && key.length <= 60) {
    if (!profile.webLearned) profile.webLearned = {};
    profile.webLearned[key] = text.slice(0, 600);
    saveProfile();
  }
  return { text, note: 'Searched the web', topic, sourcesUsed, agreement };
}
async function wikiLookup(topic) { // back-compat wrapper
  const r = await webLookup(topic);
  return r.text || null;
}

/* ---------- simple code writing (so Files has Atlas-created code) ---------- */
function codeAnswer(text) {
  const t = norm(text);
  if (!/^(write|make|create|code|give me)\b.*\b(code|program|script|function|web ?page|website|game)\b/.test(t) &&
      !/\bwrite (me )?(some )?(python|javascript|html|css)\b/.test(t)) return null;
  const topic = text.replace(/^(write|make|create|code|give me)\s+(me\s+)?(a\s+|an\s+|some\s+)?/i, '')
                    .replace(/\s+in\s+(python|javascript|html|css)\.?$/i, '').trim() || 'hello world';
  const lang = /html|web ?page|website/.test(t) ? 'html'
    : /css/.test(t) ? 'css'
    : /javascript|js\b/.test(t) ? 'javascript' : 'python';
  const ext = { python: 'py', javascript: 'js', html: 'html', css: 'css' }[lang];
  const safeTopic = topic.replace(/[<>"']/g, '').slice(0, 60);
  const bodies = {
    python: `# ${safeTopic}\n# Written by Atlas AI\n\ndef main():\n    print("Hello from Atlas AI!")\n    print("Topic: ${safeTopic}")\n\nif __name__ == "__main__":\n    main()\n`,
    javascript: `// ${safeTopic}\n// Written by Atlas AI\n\nfunction main() {\n  console.log("Hello from Atlas AI!");\n  console.log("Topic: ${safeTopic}");\n}\n\nmain();\n`,
    html: `<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="UTF-8">\n<title>${safeTopic}</title>\n<style>\n  body { background:#000; color:#fff; font-family:system-ui,sans-serif;\n         display:grid; place-items:center; height:100vh; margin:0; }\n</style>\n</head>\n<body>\n  <h1>${safeTopic}</h1>\n</body>\n</html>\n`,
    css: `/* ${safeTopic} — written by Atlas AI */\nbody {\n  background: #000;\n  color: #fff;\n  font-family: system-ui, sans-serif;\n}\n`
  };
  return {
    text: `Here's a starter ${lang} file for "${safeTopic}". It's a simple template you can build on — save it to Files with the button below.\n\n\`\`\`${lang}\n${bodies[lang]}\`\`\``,
    code: { name: 'atlas-' + norm(topic).replace(/\s+/g, '-').slice(0, 32) + '.' + ext,
            content: bodies[lang] }
  };
}

/* ---------- the brain (returns text, or {text, code}) ---------- */
async function answer(rawText) {
  await dataReady;
  const text = rawText.trim();
  const t = norm(text);
  const name = profile.name;

  const code = codeAnswer(text);
  if (code) return code;

  let m = text.match(/^(?:hi[,!]?\s*)?(?:my name is|i am|i'm|call me)\s+([A-Za-z][A-Za-z'-]{0,30})\.?$/i);
  if (m && !/^(happy|sad|tired|hungry|bored|fine|good|ok|okay|here|sorry|not|sure|ready)$/i.test(m[1])) {
    profile.name = cap(m[1]); saveProfile();
    return `Nice to meet you, ${profile.name}! I'll remember that on this device. Ask me anything, show me a photo, or ask me to generate an image.`;
  }
  if (/^(what('s| is) my name|do you know my name|who am i)\??$/.test(t))
    return name ? `You're ${name}. I remembered!` :
      "You haven't told me your name yet. Say \"my name is …\" and I'll remember it on this device.";

  m = text.match(/^remember(?: that)?\s+(.+)$/i);
  if (m) { profile.facts.push(m[1].replace(/\.$/, '')); saveProfile();
    return `Got it, I'll remember: ${m[1].replace(/\.$/, '')}.`; }
  if (/^what do you remember( about me)?\??$/.test(t)) {
    const bits = [];
    if (name) bits.push(`Your name is ${name}.`);
    for (const f of profile.facts) bits.push(cap(f) + '.');
    const taught = Object.keys(profile.learned).concat(Object.keys(profile.webLearned || {}));
    if (taught.length) bits.push(`You taught me about: ${taught.join(', ')}.`);
    return bits.length ? bits.join(' ') :
      "Nothing yet! Tell me your name, say \"remember that …\", or teach me something like \"a zorblax is a tiny robot\".";
  }
  if (/^forget everything\.?$/.test(t)) {
    profile = { name: '', voice: profile.voice, model: profile.model,
      defaultModel: profile.defaultModel, imageModel: profile.imageModel,
      learned: {}, webLearned: {}, facts: [] }; saveProfile();
    return "Done — I've forgotten your name, facts, and everything you taught me on this device.";
  }

  if (/^(hi|hello|hey|yo|hiya|howdy|sup|good (morning|afternoon|evening))[!.\s]*$/.test(t))
    return `Hey${name ? ' ' + name : ''}! I'm Atlas. Ask me a question, upload a photo, ask me to generate an image, or tap the mic and talk to me.`;
  if (/how are you/.test(t)) return "Running at full power and happy to help. How are you?";
  if (/^(thanks|thank you|thx|cool|awesome|nice|great)[!.]*$/.test(t))
    return "Anytime! What else can I do for you?";
  if (/^(bye|goodbye|see you|gtg)[!.]*$/.test(t))
    return `See you later${name ? ', ' + name : ''}! I'll remember you on this device.`;
  if (/who are you|your name|are you (an? )?(ai|robot|chatgpt|human)/.test(t))
    return "I'm Atlas AI — a friendly AI that runs right in your browser. I'm not a giant language model like ChatGPT; I use a built-in knowledge base, a dictionary, image recognition, image generation, and Wikipedia lookups. I also learn from you and remember you on this device.";
  if (/what can you do|help|abilities|features/.test(t) && t.length < 60)
    return ["Here's what I can do:",
      "• Answer questions (\"What is a black hole?\", \"What's the capital of Japan?\")",
      "• Generate images (\"Generate an image of a robot drinking coffee\")",
      "• Recognize photos and read text in them — upload or paste an image",
      "• Define words from my built-in dictionary (\"Define gravity\")",
      "• Search the web across several sources when I don't know something, then remember it",
      "• Atlas Live — tap Live (top left) to have a real voice conversation: talk, and Atlas talks back",
      "• Write starter code files (\"Write a Python program\") and save them to Files",
      "• Side chats for topics, a Feed with news and project ideas, and a Files section",
      "• AI models: tap the model picker (top right) — free GPT-6 Luna, Atlas built-in (offline), or Gemini with your own free key (Settings)",
      "• Learn from you: \"my name is …\", \"remember that …\", or teach me \"a zorblax is a tiny robot\"",
      "• Math, jokes, coin flips, dice rolls, the time and date"].join('\n');

  if (/tell me a joke|another joke|^joke$/.test(t))
    return JOKES[Math.floor(Math.random() * JOKES.length)];
  if (/flip a coin|coin flip/.test(t)) return Math.random() < 0.5 ? "Heads!" : "Tails!";
  m = t.match(/roll (?:a )?(?:(\d+)[- ]sided )?(?:die|dice)/);
  if (m) { const sides = Math.min(1000, parseInt(m[1] || '6', 10));
    return `You rolled a ${1 + Math.floor(Math.random() * sides)} (d${sides}).`; }
  if (/what (time|day|date) is it|what'?s the (time|date|day)/.test(t)) {
    const now = new Date();
    return `It's ${now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} on ${now.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}.`;
  }

  const math = tryMath(text);
  if (math) return math;

  m = t.match(/^(?:define|definition of|what does|meaning of)\s+(.+?)(?:\s+mean)?\??$/);
  if (m) {
    const word = m[1].replace(/^(the word|word)\s+/, '').trim();
    await loadDictionary();
    if (DICT[word]) return `${cap(word)} — ${DICT[word]}`;
    const e = findEntry(word);
    if (e) return `${e.name} — ${e.def}`;
    if (profile.webLearned && profile.webLearned[word]) return profile.webLearned[word];
    const web = await webLookup(word, { define: true });
    if (web.text) return { text: web.text, note: web.note };
    return `I don't have "${word}" in my dictionary, and I couldn't find it online either. You can teach me: say "${word} is …" and I'll remember.`;
  }

  const topicGuess = t.replace(/^(what|who|where|when|why|how)\s+(is|are|was|were)\s+(the\s+|a\s+|an\s+)?/, '')
                      .replace(/\?$/, '').trim();
  if (profile.learned[topicGuess])
    return `You taught me this one: ${cap(topicGuess)} is ${profile.learned[topicGuess]}.`;
  if (profile.webLearned && profile.webLearned[topicGuess])
    return profile.webLearned[topicGuess];
  if (profile.webLearned && profile.webLearned[norm(extractTopic(text))])
    return profile.webLearned[norm(extractTopic(text))];

  const propPatterns = [
    [/capital of (.+?)\??$/, 'capital', e => `The capital of ${e.name} is ${e.props.capital}.`],
    [/what colou?r is (?:a |an |the )?(.+?)\??$/, 'color', e => `${cap(e.name)}: ${e.props.color}.`],
    [/what sound does (?:a |an |the )?(.+?) make\??$/, 'sound', e => `A ${e.name.toLowerCase()} goes "${e.props.sound}".`],
    [/what is a baby (.+?) called\??$/, 'baby', e => `A baby ${e.name.toLowerCase()} is called a ${e.props.baby}.`],
    [/what does (?:a |an |the )?(.+?) eat\??$/, 'diet', e => `${cap(e.name)} diet: ${e.props.diet}.`],
    [/where does (?:a |an |the )?(.+?) live\??$/, 'habitat', e => `${cap(e.name)} habitat: ${e.props.habitat}.`],
    [/how fast (?:is|can) (?:a |an |the )?(.+?)(?: go| run| fly| swim)?\??$/, 'speed', e => `${cap(e.name)} speed: ${e.props.speed}.`],
    [/how big is (?:a |an |the )?(.+?)\??$/, 'size', e => `${cap(e.name)} size: ${e.props.size}.`],
    [/what language (?:do they speak in|is spoken in) (.+?)\??$/, 'language', e => `In ${e.name}, people speak ${e.props.language}.`],
    [/what currency does (.+?) use\??$/, 'currency', e => `${e.name} uses the ${e.props.currency}.`],
    [/what continent is (.+?) (?:on|in)\??$/, 'continent', e => `${e.name} is in ${e.props.continent}.`],
  ];
  for (const [re, key, fmt] of propPatterns) {
    const pm = t.match(re);
    if (pm) {
      const e = findEntry(pm[1]);
      if (e && e.props && e.props[key]) return fmt(e);
      if (e) break;
    }
  }

  m = t.match(/^is (?:a |an |the )?(.+?) (?:a|an) (.+?)\??$/);
  if (m) {
    const e = findEntry(m[1]);
    if (e && e.chain) {
      const chain = e.chain.map(norm);
      const target = norm(m[2]);
      if (chain.includes(target))
        return `Yes — ${e.name} is a ${target}. (${e.chain.join(' → ')})`;
      return `No — ${e.name} is a ${norm(e.chain[e.chain.length - 1])}, not a ${target}.`;
    }
  }

  m = text.match(/^(?:a |an |the )?([A-Za-z][A-Za-z0-9' -]{0,40}?)\s+is\s+(.+)$/i);
  if (m && !/^(what|who|where|when|why|how|it|that|this|there|he|she|they)$/i.test(m[1].trim()) &&
      !text.includes('?')) {
    const topic = norm(m[1]);
    if (!byName.has(topic)) {
      profile.learned[topic] = m[2].replace(/\.$/, ''); saveProfile();
      return `Learned! ${cap(topic)} is ${profile.learned[topic]}. Ask me about it any time.`;
    }
  }

  const entry = findEntry(topicGuess) || findEntry(t);
  if (entry && t.length > 2) {
    let out = entry.def;
    const p = entry.props || {};
    const extras = [];
    if (p.capital) extras.push(`Capital: ${p.capital}.`);
    if (p.note) extras.push(p.note);
    if (extras.length) out += ' ' + extras.join(' ');
    return out;
  }

  if (t.length > 2) {
    const web = await webLookup(text);
    if (web.text) return { text: web.text, note: web.note };
    if (web.error === 'offline')
      return "I don't know that one yet, and I couldn't reach the internet to look it up. " +
        "Check your connection and ask again — or teach me (\"a zorblax is a tiny robot\").";
  }

  return "I don't know that one yet — I searched the web and couldn't find a clear answer, " +
    "and I'd rather say so than make something up. " +
    "You can teach me (\"a zorblax is a tiny robot\"), ask me to define a word, " +
    "show me a photo, ask me to generate an image, or try asking it a different way.";
}

/* ---------- views & sidebar ---------- */
let currentView = 'chat';
function showView(view) {
  currentView = view;
  for (const [id, v] of [['chatView', 'chat'], ['feedView', 'feed'], ['filesView', 'files'], ['settingsView', 'settings']])
    document.getElementById(id).classList.toggle('active', v === view);
  $('#navFeed').classList.toggle('active', view === 'feed');
  $('#navFiles').classList.toggle('active', view === 'files');
  $('#navSettings').classList.toggle('active', view === 'settings');
  if (view === 'chat') {
    paintModelPicker();
    $('#viewTitle').textContent = activeChat().title;
    $('#viewSub').textContent = activeChat().id === 'main'
      ? 'General chat and main projects' : 'Side chat';
  } else if (view === 'feed') {
    $('#viewTitle').textContent = 'Feed';
    $('#viewSub').textContent = 'Your topics, news, and project ideas';
    renderFeed();
  } else if (view === 'files') {
    $('#viewTitle').textContent = 'Files';
    $('#viewSub').textContent = 'Uploads and files Atlas created';
    renderFiles();
  } else {
    $('#viewTitle').textContent = 'Settings';
    $('#viewSub').textContent = 'Models, voice, data, and knowledge';
    renderSettings();
  }
  const mc = $('#mainChatBtn');
  if (mc) mc.classList.toggle('active', view === 'chat' && chatState.activeId === 'main');
  document.body.classList.remove('side-open');
  renderChatList();
}
function renderChatList() {
  const list = $('#chatList');
  list.innerHTML = '';
  const ordered = [...chatState.chats].sort((a, b) =>
    (a.id === 'main' ? -1 : b.id === 'main' ? 1 : b.updated - a.updated));
  for (const chat of ordered) {
    const row = document.createElement('div');
    row.className = 'chat-item' + (chat.id === chatState.activeId && currentView === 'chat' ? ' active' : '');
    row.setAttribute('role', 'button');
    const t = document.createElement('span');
    t.className = 't'; t.textContent = chat.title; t.title = chat.title;
    row.appendChild(t);
    if (chat.id !== 'main') {
      const del = document.createElement('button');
      del.className = 'del'; del.type = 'button'; del.textContent = '×';
      del.title = 'Delete this side chat'; del.setAttribute('aria-label', 'Delete ' + chat.title);
      del.addEventListener('click', e => { e.stopPropagation(); deleteChat(chat.id); });
      row.appendChild(del);
    }
    row.addEventListener('click', () => switchChat(chat.id));
    list.appendChild(row);
  }
}
function switchChat(id) {
  chatState.activeId = id; saveChats();
  renderMessages();
  showView('chat');
}
function newSideChat() {
  const chat = { id: 'side-' + newId(), title: 'New side chat',
                 created: Date.now(), updated: Date.now(), messages: [],
                 model: resolveDefaultModelId() };
  chatState.chats.push(chat);
  chatState.activeId = chat.id; saveChats();
  renderMessages();
  showView('chat');
  inputEl.focus();
  return chat;
}
function deleteChat(id) {
  chatState.chats = chatState.chats.filter(c => c.id !== id);
  if (chatState.activeId === id) chatState.activeId = 'main';
  saveChats();
  renderMessages();
  showView('chat');
}
function autoTitle(chat, firstUserText) {
  if (chat.id === 'main' || chat.title !== 'New side chat') return;
  const entry = findEntry(norm(firstUserText).replace(/^(what|who|where|when|why|how)\s+(is|are|was|were)\s+(the\s+|a\s+|an\s+)?/, '').replace(/\?$/, ''));
  if (entry) { chat.title = entry.name; }
  else {
    const words = firstUserText.replace(/[?!.,]/g, '').split(/\s+/).filter(Boolean).slice(0, 5).join(' ');
    chat.title = words ? cap(words).slice(0, 34) : 'Side chat';
  }
  saveChats();
}
$('#newChatBtn').addEventListener('click', newSideChat);
$('#navFeed').addEventListener('click', () => showView('feed'));
$('#navFiles').addEventListener('click', () => showView('files'));
$('#navSettings').addEventListener('click', () => showView('settings'));
$('#mainChatBtn').addEventListener('click', () => switchChat('main'));
$('#menuBtn').addEventListener('click', () => document.body.classList.toggle('side-open'));
$('#scrim').addEventListener('click', () => document.body.classList.remove('side-open'));

/* ---------- message rendering ---------- */
function renderRichText(div, text) {
  // Supports ```code``` blocks; everything else is plain text.
  const parts = String(text).split(/```(?:[a-z]*)\n?([\s\S]*?)```/g);
  parts.forEach((part, i) => {
    if (!part) return;
    if (i % 2 === 1) {
      const pre = document.createElement('pre');
      const code = document.createElement('code');
      code.textContent = part.replace(/\n$/, '');
      pre.appendChild(code); div.appendChild(pre);
    } else {
      div.appendChild(document.createTextNode(part));
    }
  });
}
/* ---------- message options: long-press / right-click ----------
   Delete on a user message removes it AND the reply that followed, from
   history, model context, storage and export — Atlas forgets it. If the
   message taught Atlas a name/fact/topic, that learning is rolled back. */
let menuMsg = null;
function rollbackLearning(text) {
  const t = String(text || '').trim();
  let changed = false;
  let m = t.match(/^(?:hi[,!]?\s*)?(?:my name is|i am|i'm|call me)\s+([A-Za-z][A-Za-z'-]{0,30})\.?$/i);
  if (m && profile.name === cap(m[1])) { profile.name = ''; changed = true; }
  m = t.match(/^remember(?: that)?\s+(.+)$/i);
  if (m) {
    const fact = m[1].replace(/\.$/, '');
    const i = profile.facts.indexOf(fact);
    if (i >= 0) { profile.facts.splice(i, 1); changed = true; }
  }
  m = t.match(/^(?:a |an |the )?([A-Za-z][A-Za-z0-9' -]{0,40}?)\s+is\s+(.+)$/i);
  if (m && !t.includes('?')) {
    const topic = norm(m[1]);
    if (profile.learned[topic] === m[2].replace(/\.$/, '')) {
      delete profile.learned[topic]; changed = true;
    }
  }
  const topicKey = norm(extractTopic(t));
  if (profile.webLearned && profile.webLearned[topicKey]) {
    delete profile.webLearned[topicKey]; changed = true;
  }
  if (changed) saveProfile();
  return changed;
}
async function deleteMessage(msg) {
  for (const chat of chatState.chats) {
    const i = chat.messages.indexOf(msg);
    if (i < 0) continue;
    let count = 1;
    if (msg.role === 'user' && chat.messages[i + 1] &&
        chat.messages[i + 1].role === 'bot') count = 2;
    /* an install reminder triggered by this exchange goes with it */
    if (msg.role === 'user' && chat.messages[i + count] &&
        chat.messages[i + count].kind === 'install-reminder') count++;
    chat.messages.splice(i, count);
    chat.updated = Date.now();
    if (msg.role === 'user') rollbackLearning(msg.text);
    saveChats();
    renderChatList();
    if (chat.id === chatState.activeId) await renderMessages();
    return true;
  }
  return false;
}
async function copyMessage(msg) {
  const text = String((msg && msg.text) || '');
  try { await navigator.clipboard.writeText(text); return true; }
  catch (e) {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (err) {}
    ta.remove();
    return ok;
  }
}
function closeMsgMenu() {
  menuMsg = null;
  $('#msgMenu').classList.remove('open');
}
function openMsgMenu(msg, x, y) {
  menuMsg = msg;
  const menu = $('#msgMenu');
  $('#msgCopyBtn').textContent = 'Copy';
  $('#msgMenuHint').textContent = msg.role === 'user'
    ? 'Delete also removes Atlas\'s reply and forgets both.'
    : 'Delete removes just this reply.';
  menu.classList.add('open');
  const r = menu.getBoundingClientRect();
  menu.style.left = Math.max(8, Math.min(x, innerWidth - r.width - 8)) + 'px';
  menu.style.top = Math.max(8, Math.min(y, innerHeight - r.height - 8)) + 'px';
}
function attachMsgMenu(div, msg) {
  div.addEventListener('contextmenu', e => {
    e.preventDefault();
    openMsgMenu(msg, e.clientX, e.clientY);
  });
  let timer = null, startX = 0, startY = 0;
  div.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse') return; // right-click covers desktop
    startX = e.clientX; startY = e.clientY;
    clearTimeout(timer);
    timer = setTimeout(() => openMsgMenu(msg, startX, startY), 550);
  });
  const cancel = () => clearTimeout(timer);
  div.addEventListener('pointerup', cancel);
  div.addEventListener('pointercancel', cancel);
  div.addEventListener('pointermove', e => {
    if (Math.abs(e.clientX - startX) > 10 || Math.abs(e.clientY - startY) > 10) cancel();
  });
}
$('#msgCopyBtn').addEventListener('click', async () => {
  if (!menuMsg) return;
  const ok = await copyMessage(menuMsg);
  $('#msgCopyBtn').textContent = ok ? 'Copied ✓' : 'Copy failed';
  setTimeout(closeMsgMenu, ok ? 650 : 1200);
});
$('#msgDeleteBtn').addEventListener('click', async () => {
  if (!menuMsg) return;
  const msg = menuMsg;
  closeMsgMenu();
  await deleteMessage(msg);
});
document.addEventListener('click', e => {
  if (!e.target.closest('#msgMenu')) closeMsgMenu();
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') closeMsgMenu();
});
chatEl.addEventListener('scroll', closeMsgMenu);

async function renderMessage(msg) {
  const div = document.createElement('div');
  div.className = 'msg ' + msg.role +
    (msg.kind === 'install-reminder' ? ' install-reminder' : '');
  attachMsgMenu(div, msg);
  if (msg.fileId) {
    const rec = await fileStore.get(msg.fileId);
    if (rec && rec.blob && rec.type.startsWith('image/')) {
      const img = document.createElement('img');
      img.src = URL.createObjectURL(rec.blob);
      img.alt = rec.name;
      div.appendChild(img);
    }
  } else if (msg.imgUrl) {
    const img = document.createElement('img');
    img.src = msg.imgUrl; img.alt = 'Image';
    div.appendChild(img);
  }
  if (msg.model) {
    const tag = document.createElement('div');
    tag.className = 'model-tag'; tag.textContent = msg.model;
    div.appendChild(tag);
  }
  if (msg.text) renderRichText(div, msg.text);
  if (msg.note) {
    const n = document.createElement('div');
    n.className = 'gen-note'; n.textContent = msg.note;
    div.appendChild(n);
  }
  const actions = [];
  if (msg.kind === 'install-reminder') actions.push({
    label: 'Install Atlas',
    fn: () => runInstallFlow()
  });
  if (msg.code) actions.push({
    label: 'Save as file',
    fn: async (btn) => {
      const rec = await saveFileRecord(msg.code.name,
        new Blob([msg.code.content], { type: 'text/plain' }), 'created');
      btn.textContent = 'Saved to Files';
      btn.disabled = true;
      return rec;
    }
  });
  if (msg.retryText) actions.push({
    label: 'Answer with Atlas instead',
    fn: async (btn) => {
      btn.disabled = true; btn.textContent = 'Asking Atlas…';
      const chat = activeChat();
      const typing = typingBubble();
      try {
        const reply = await answer(msg.retryText);
        typing.remove();
        const m = typeof reply === 'string'
          ? { role: 'bot', text: reply }
          : { role: 'bot', text: reply.text, code: reply.code, note: reply.note };
        pushMessage(chat, m);
        await renderMessage(m);
        speak(m.text);
      } catch (e) { typing.remove(); }
    }
  });
  if (msg.fileId) actions.push({
    label: 'Download',
    fn: async () => {
      const rec = await fileStore.get(msg.fileId);
      if (rec) downloadBlob(rec.blob, rec.name);
    }
  });
  if (actions.length) {
    const bar = document.createElement('div');
    bar.className = 'msg-actions';
    for (const a of actions) {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = a.label;
      b.addEventListener('click', () => a.fn(b));
      bar.appendChild(b);
    }
    div.appendChild(bar);
  }
  chatEl.appendChild(div);
  chatEl.scrollTop = chatEl.scrollHeight;
  return div;
}
async function renderMessages() {
  chatEl.innerHTML = '';
  const chat = activeChat();
  if (!chat.messages.length) {
    const greet = chat.id === 'main'
      ? (profile.name
          ? `Welcome back, ${profile.name}! Ask me anything, show me a photo, or ask me to generate an image.`
          : "Hey! I'm Atlas AI. Ask me questions, upload a photo, ask me to generate an image, or tap the mic and talk to me. " +
            "Tell me your name (\"my name is …\") and I'll remember you on this device.")
      : "New side chat — what's this one about? I'll name it after the first thing we talk about.";
    const div = document.createElement('div');
    div.className = 'msg bot'; div.textContent = greet;
    chatEl.appendChild(div);
  } else {
    for (const msg of chat.messages) await renderMessage(msg);
  }
  $('#chips').style.display = chat.messages.length ? 'none' : 'flex';
  chatEl.scrollTop = chatEl.scrollHeight;
}
/* ---------- voice output: most natural device voice ----------
   Pollinations' realistic TTS (gen.pollinations.ai/audio, OpenAI-style
   voices like nova) was curl-verified 2026-12-11 to require an API key
   for any new text (401 anonymous; only previously cached audio plays),
   and text.pollinations.ai has no audio model. So spoken replies use
   speechSynthesis with best-voice selection: prefer natural/neural and
   Google US English voices over robotic defaults. */
let suppressSpeak = false; // true while Atlas Live speaks the reply itself
function cleanForSpeech(text) {
  let t = String(text || '');
  const hadCode = /```[\s\S]*?```/.test(t);
  t = t.replace(/```[\s\S]*?```/g, ' ');
  t = t.replace(/\[([^\]]+)\]\((?:[^)]+)\)/g, '$1');       // links -> label
  t = t.replace(/https?:\/\/\S+/g, ' ');                    // bare URLs
  t = t.replace(/^#{1,6}\s+/gm, '');                        // headings
  t = t.replace(/(\*\*|__|\*|_|`)/g, '');                   // markdown marks
  t = t.replace(/^\s*[-•]\s+/gm, '');                       // bullets
  t = t.replace(/\s+/g, ' ').trim();
  if (hadCode) t = (t ? t + ' ' : '') + 'I put the code in the chat for you.';
  if (t.length > 650) {
    const cut = t.slice(0, 650);
    const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
    t = (end > 200 ? cut.slice(0, end + 1) : cut.trim()) +
        ' The full answer is in the chat.';
  }
  return t;
}
let cachedVoice = null;
function pickBestVoice() {
  if (!('speechSynthesis' in window)) return null;
  const voices = speechSynthesis.getVoices() || [];
  if (!voices.length) return null;
  const score = v => {
    const name = (v.name || '').toLowerCase();
    const lang = (v.lang || '').toLowerCase().replace('_', '-');
    let s = 0;
    if (lang === 'en-us') s += 50; else if (lang.startsWith('en')) s += 30;
    if (name.includes('google us english')) s += 70;
    if (name.includes('natural')) s += 60;
    if (name.includes('neural')) s += 60;
    if (name.includes('premium')) s += 45;
    if (name.includes('enhanced')) s += 45;
    if (/\b(aria|jenny|ava|emma|samantha|zira natural)\b/.test(name)) s += 35;
    if (name.includes('google')) s += 35;
    if (v.localService === false) s += 10; // network voices are usually neural
    if (v.default) s += 5;
    if (/espeak|robot|eloquence|compact|david|fred|albert/.test(name)) s -= 60;
    return s;
  };
  cachedVoice = [...voices].sort((a, b) => score(b) - score(a))[0];
  return cachedVoice;
}
if ('speechSynthesis' in window) {
  pickBestVoice();
  speechSynthesis.addEventListener?.('voiceschanged', pickBestVoice);
}
let speakResolve = null; // resolves the in-flight speakText promise (interrupt)
function speakText(text) {
  const clean = cleanForSpeech(text);
  if (!clean || !('speechSynthesis' in window)) return Promise.resolve();
  stopSpeaking();
  return new Promise(resolve => {
    speakResolve = resolve;
    // Chunk into sentences: long single utterances stall on some browsers.
    const chunks = clean.match(/[^.!?]+[.!?]+["']?\s*|[^.!?]+$/g) || [clean];
    let i = 0;
    const next = () => {
      if (speakResolve !== resolve) return; // interrupted / replaced
      if (i >= chunks.length) { speakResolve = null; resolve(); return; }
      const u = new SpeechSynthesisUtterance(chunks[i++].trim());
      u.lang = 'en-US'; u.rate = 1.0; u.pitch = 1.0;
      const voice = cachedVoice || pickBestVoice();
      if (voice) u.voice = voice;
      u.onend = next;
      u.onerror = next;
      speechSynthesis.speak(u);
    };
    next();
  });
}
function stopSpeaking() {
  if ('speechSynthesis' in window) speechSynthesis.cancel();
  if (speakResolve) { const r = speakResolve; speakResolve = null; r(); }
}
function speak(text) {
  if (!profile.voice || suppressSpeak) return;
  speakText(text);
}
function typingBubble() {
  const div = document.createElement('div');
  div.className = 'msg bot typing';
  div.innerHTML = '<i></i><i></i><i></i>';
  chatEl.appendChild(div);
  chatEl.scrollTop = chatEl.scrollHeight;
  return div;
}

/* ---------- image generation (free Pollinations service) ---------- */
function imageGenPrompt(text) {
  const m = text.match(/^(?:please\s+)?(?:generate|create|make|draw|paint|design)\s+(?:me\s+)?(?:an?\s+|the\s+)?(?:image|picture|photo|drawing|artwork|art|illustration)\s+(?:of\s+|showing\s+|with\s+)?(.+)$/i)
    || text.match(/^draw\s+(?:me\s+)?(?:an?\s+|the\s+)?(.+)$/i);
  return m ? m[1].replace(/[.!]$/, '').trim() : null;
}
/* Image models: curl-verified 2026-12-11, Pollinations' anonymous tier
   offers exactly ONE image model, "sana" (GET /models -> ["sana"]).
   Asking for flux/turbo silently returns Sana images, so those are NOT
   offered as fake choices. The picker is honest Sana quality options. */
const IMAGE_MODELS = [
  { id: 'sana', label: 'Sana (free) · best quality', size: 1024, enhance: false,
    desc: 'The free Pollinations image model at full 1024×1024' },
  { id: 'sana-fast', label: 'Sana Fast (free)', size: 640, enhance: false,
    desc: 'Same model, smaller 640×640 image, usually quicker' },
  { id: 'sana-enhance', label: 'Sana · enhanced prompt (free)', size: 1024, enhance: true,
    desc: 'Same model, with AI prompt enhancement for short prompts' }
];
function currentImageModel() {
  return IMAGE_MODELS.find(m => m.id === profile.imageModel) || IMAGE_MODELS[0];
}
async function generateImage(chat, prompt) {
  const typing = typingBubble();
  const im = currentImageModel();
  const url = 'https://image.pollinations.ai/prompt/' + encodeURIComponent(prompt) +
              '?width=' + im.size + '&height=' + im.size +
              '&model=sana&nologo=true' + (im.enhance ? '&enhance=true' : '') +
              '&seed=' + Math.floor(Math.random() * 1e9);
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 90000);
    const res = await fetch(url, { signal: ctrl.signal });
    clearTimeout(timer);
    if (!res.ok) throw new Error('image service ' + res.status);
    const blob = await res.blob();
    if (!blob.type.startsWith('image/') || blob.size < 1000) throw new Error('not an image');
    const name = 'atlas-image-' + norm(prompt).replace(/^(a|an|the)\s+/, '').replace(/\s+/g, '-').slice(0, 36) + '.jpg';
    const rec = await saveFileRecord(name, blob, 'created');
    typing.remove();
    const msg = { role: 'bot', text: `Here's "${prompt}".`,
                  fileId: rec.id,
                  note: 'Generated with ' + im.label + ' via Pollinations. Saved to Files.' };
    pushMessage(chat, msg);
    if (chat.id === chatState.activeId) await renderMessage(msg);
    speak('Here is your image of ' + prompt);
    return msg;
  } catch (e) {
    typing.remove();
    const msg = { role: 'bot',
      text: "I couldn't generate that image — the free image service didn't respond " +
            "(free images are about 1 every 45 seconds). " +
            "Check your internet connection and try again in a moment." };
    pushMessage(chat, msg);
    if (chat.id === chatState.activeId) await renderMessage(msg);
    return msg;
  }
}


/* ---------- AI models: Atlas built-in + free Pollinations models ----------
   Pollinations' anonymous Classic API currently offers ONE free model,
   "openai-fast" (described by Pollinations as GPT-6 Luna). The Coder and
   Creative entries are that same model with task-tuned instructions —
   labeled as such, never as a different model. Free limits apply
   (about 1 reply every 45 seconds, 100 replies/day per connection). */
const MODELS = [
  { id: 'atlas', label: 'Atlas (built-in)',
    desc: 'Built-in brain · works offline · dictionary, learning, Wikipedia' },
  { id: 'luna', label: 'GPT-6 Luna (free)', apiModel: 'openai-fast',
    desc: 'Free AI model via Pollinations · needs internet · smarter answers',
    system: 'You are Atlas AI, a friendly, helpful assistant inside the Atlas AI website. ' +
      'Answer clearly and concisely. Put code in fenced code blocks.' },
  { id: 'luna-coder', label: 'GPT-6 Luna · Coder (free)', apiModel: 'openai-fast',
    desc: 'Same free model, tuned for coding help',
    system: 'You are Atlas AI in Coder mode, an expert programming assistant inside the Atlas AI website. ' +
      'Give working code in fenced code blocks with the language name, explain briefly, and keep answers practical.' },
  { id: 'luna-creative', label: 'GPT-6 Luna · Creative (free)', apiModel: 'openai-fast',
    desc: 'Same free model, tuned for stories and ideas',
    system: 'You are Atlas AI in Creative mode, an imaginative writing partner inside the Atlas AI website. ' +
      'Help with stories, poems, names, and ideas. Be vivid, fun, and encouraging.' }
];
const GEMINI_MODEL = { id: 'gemini', label: 'Gemini Flash (your free key)',
  desc: 'Google Gemini with your own free AI Studio key · smartest · sees photos',
  system: 'You are Atlas AI, a friendly, helpful assistant inside the Atlas AI website. ' +
    'Answer clearly and concisely. Put code in fenced code blocks.' };
function availableModels() {
  return getGeminiKey() ? [GEMINI_MODEL, ...MODELS] : MODELS;
}
function smartestModelId() { return getGeminiKey() ? 'gemini' : 'luna'; }
function resolveDefaultModelId() {
  const d = profile.defaultModel || 'auto';
  if (d === 'auto') return smartestModelId();
  if (d === 'gemini' && !getGeminiKey()) return 'luna';
  return availableModels().some(m => m.id === d) ? d : smartestModelId();
}
function currentModel(chat) {
  let id = (chat && chat.model) || profile.model || resolveDefaultModelId();
  if (id === 'gemini' && !getGeminiKey()) id = 'luna';
  return availableModels().find(m => m.id === id) ||
         availableModels().find(m => m.id === smartestModelId());
}
function setModel(id) {
  if (!availableModels().some(m => m.id === id)) return;
  const chat = activeChat();
  chat.model = id; profile.model = id;
  saveChats(); saveProfile(); paintModelPicker();
}
function paintModelPicker() {
  const cur = currentModel(activeChat());
  $('#modelBtnLabel').textContent = cur.label;
  const menu = $('#modelMenu');
  menu.innerHTML = '';
  const head = document.createElement('div');
  head.className = 'model-head'; head.textContent = 'AI model for this chat';
  menu.appendChild(head);
  for (const m of availableModels()) {
    const item = document.createElement('button');
    item.type = 'button'; item.className = 'model-item';
    item.setAttribute('role', 'menuitemradio');
    item.setAttribute('aria-checked', m.id === cur.id ? 'true' : 'false');
    item.dataset.modelId = m.id;
    const check = document.createElement('span');
    check.className = 'check'; check.textContent = m.id === cur.id ? '✓' : '';
    const body = document.createElement('span');
    const name = document.createElement('div');
    name.className = 'm-name'; name.textContent = m.label;
    const desc = document.createElement('div');
    desc.className = 'm-desc'; desc.textContent = m.desc;
    body.appendChild(name); body.appendChild(desc);
    item.appendChild(check); item.appendChild(body);
    item.addEventListener('click', () => { setModel(m.id); closeModelMenu(); });
    menu.appendChild(item);
  }
  const foot = document.createElement('div');
  foot.className = 'model-foot';
  foot.textContent = getGeminiKey()
    ? 'Gemini uses your own free key (Settings). GPT-6 Luna is free via Pollinations ' +
      '(about 1 reply every 45 seconds). Atlas built-in always works, even offline.'
    : 'Free models run through Pollinations and need internet. ' +
      'Free limit: about 1 reply every 45 seconds (100/day per connection). ' +
      'Add a free Gemini key in Settings for the smartest model. ' +
      'Atlas built-in always works, even offline.';
  menu.appendChild(foot);
}
function closeModelMenu() {
  $('#modelMenu').classList.remove('open');
  $('#modelBtn').setAttribute('aria-expanded', 'false');
}
$('#modelBtn').addEventListener('click', e => {
  e.stopPropagation();
  const menu = $('#modelMenu');
  const open = menu.classList.toggle('open');
  $('#modelBtn').setAttribute('aria-expanded', open ? 'true' : 'false');
  if (open) paintModelPicker();
});
document.addEventListener('click', e => {
  if (!e.target.closest('#modelWrap')) closeModelMenu();
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModelMenu(); });

async function freeModelAnswer(chat, text, model) {
  const typing = typingBubble();
  try {
    let system = model.system;
    if (profile.name) system += ` The user's name is ${profile.name}.`;
    if (profile.facts.length)
      system += ' Things to remember about the user: ' + profile.facts.join('; ') + '.';
    const history = chat.messages
      .filter(m => m.text && (m.role === 'user' || m.role === 'bot'))
      .slice(-12)
      .map(m => ({ role: m.role === 'user' ? 'user' : 'assistant',
                   content: String(m.text).slice(0, 4000) }));
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 90000);
    let res;
    try {
      res = await fetch('https://text.pollinations.ai/openai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: model.apiModel,
          messages: [{ role: 'system', content: system }, ...history] }),
        signal: ctrl.signal
      });
    } finally { clearTimeout(timer); }
    const raw = await res.text();
    let data = null;
    try { data = JSON.parse(raw); } catch (e) {}
    if (!res.ok) {
      const detail = (data && data.error && data.error.message) || raw || '';
      const err = new Error(detail || ('model service ' + res.status));
      err.status = res.status;
      throw err;
    }
    let content = '';
    if (data && Array.isArray(data.choices) && data.choices.length) {
      const c = data.choices[0];
      content = (c.message && c.message.content) || c.text || '';
    } else if (data && typeof data.response === 'string') content = data.response;
    else if (typeof raw === 'string' && raw.trim() && !data) content = raw;
    content = String(content || '').trim();
    if (!content) throw new Error('empty reply');
    const msg = { role: 'bot', text: content, model: model.label };
    attachCode(msg, content);
    typing.remove();
    pushMessage(chat, msg);
    if (chat.id === chatState.activeId) await renderMessage(msg);
    speak(content);
    return msg;
  } catch (e) {
    typing.remove();
    const limited = e && (e.status === 402 || e.status === 429 ||
      /free limit|rate limit|too many/i.test(e.message || ''));
    const msg = { role: 'bot', model: model.label, retryText: text,
      text: limited
        ? 'The free model hit its limit — free replies are about 1 every 45 seconds ' +
          '(100 a day per connection). Wait a little and try again, or let Atlas built-in answer now.'
        : "I couldn't reach the free model service. Check your internet connection and try again, " +
          'or let Atlas built-in answer now.' };
    pushMessage(chat, msg);
    if (chat.id === chatState.activeId) await renderMessage(msg);
    return msg;
  }
}

function attachCode(msg, content) {
  const codeMatch = String(content).match(/```(\w*)\n([\s\S]*?)```/);
  if (!codeMatch) return;
  const ext = { python: 'py', py: 'py', javascript: 'js', js: 'js',
                html: 'html', css: 'css', java: 'java', c: 'c',
                cpp: 'cpp', 'c++': 'cpp', bash: 'sh', sh: 'sh' }
              [(codeMatch[1] || '').toLowerCase()] || 'txt';
  msg.code = { name: 'atlas-code.' + ext, content: codeMatch[2] };
}

/* ---------- Gemini with the user's own free key (Settings) ----------
   Key lives only in localStorage on this device, is sent only to
   Google's API in the x-goog-api-key header, and is never exported. */
const GEMINI_API_MODELS = ['gemini-2.5-flash', 'gemini-flash-latest', 'gemini-2.0-flash'];
async function geminiAnswer(chat, text, model, imagePart) {
  const typing = typingBubble();
  const key = getGeminiKey();
  try {
    if (!key) throw Object.assign(new Error('no key'), { status: 401 });
    let system = model.system;
    if (profile.name) system += ` The user's name is ${profile.name}.`;
    if (profile.facts.length)
      system += ' Things to remember about the user: ' + profile.facts.join('; ') + '.';
    const history = chat.messages
      .filter(m => m.text && (m.role === 'user' || m.role === 'bot'))
      .slice(-12)
      .map(m => ({ role: m.role === 'user' ? 'user' : 'model',
                   parts: [{ text: String(m.text).slice(0, 4000) }] }));
    if (imagePart && history.length)
      history[history.length - 1].parts.push(imagePart);
    const body = {
      systemInstruction: { parts: [{ text: system }] },
      contents: history,
      generationConfig: { temperature: 0.7, maxOutputTokens: 2048 }
    };
    let lastErr = null, content = '';
    for (const apiModel of GEMINI_API_MODELS) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 90000);
      let res;
      try {
        res = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' +
          apiModel + ':generateContent', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify(body), signal: ctrl.signal
        });
      } finally { clearTimeout(timer); }
      const raw = await res.text();
      let data = null;
      try { data = JSON.parse(raw); } catch (e) {}
      if (!res.ok) {
        const detail = (data && data.error && data.error.message) || raw || '';
        lastErr = Object.assign(new Error(detail || ('Gemini ' + res.status)),
                                { status: res.status });
        if (res.status === 404) continue; // model name moved: try next
        throw lastErr;
      }
      const cand = data && data.candidates && data.candidates[0];
      content = ((cand && cand.content && cand.content.parts) || [])
        .map(part => part.text || '').join('').trim();
      if (content) break;
      lastErr = new Error('empty reply');
    }
    if (!content) throw lastErr || new Error('empty reply');
    const msg = { role: 'bot', text: content, model: model.label };
    attachCode(msg, content);
    typing.remove();
    pushMessage(chat, msg);
    if (chat.id === chatState.activeId) await renderMessage(msg);
    speak(content);
    return msg;
  } catch (e) {
    typing.remove();
    const status = e && e.status;
    const text2 =
      status === 401 ? 'No Gemini key saved yet. Add your free key in Settings, or let Atlas built-in answer now.'
      : status === 400 || status === 403
        ? 'Google rejected that Gemini key (it may be wrong, or the Gemini API is not enabled for it). ' +
          'Check the key in Settings — get a free one at aistudio.google.com — or let Atlas built-in answer now.'
      : status === 429
        ? 'Your free Gemini quota is used up for now (it resets daily). ' +
          'Wait a bit, switch models, or let Atlas built-in answer now.'
        : "I couldn't reach Gemini. Check your internet connection and try again, " +
          'or let Atlas built-in answer now.';
    const msg = { role: 'bot', model: model.label, retryText: text, text: text2 };
    pushMessage(chat, msg);
    if (chat.id === chatState.activeId) await renderMessage(msg);
    return msg;
  }
}

/* ---------- send flow ---------- */
let busy = false;
async function send(text) {
  text = (text || '').trim();
  if (!text || busy) return null;
  busy = true;
  let botMsg = null;
  const chat = activeChat();
  const userMsg = { role: 'user', text };
  pushMessage(chat, userMsg);
  autoTitle(chat, text);
  $('#chips').style.display = 'none';
  await renderMessage(userMsg);
  renderChatList();
  if (currentView === 'chat') $('#viewTitle').textContent = chat.title;
  /* phones, not installed: count toward the every-2-messages
     install reminder (see PWA install section) */
  const installNagCount = noteInstallNagMessage();
  try {
    const prompt = imageGenPrompt(text);
    // Learning commands always go to the built-in brain so name/facts/
    // taught topics are remembered no matter which model is selected.
    const learning = /^(?:hi[,!]?\s*)?(?:my name is|i am|i'm|call me)\s+\S+\.?$/i.test(text) ||
      /^remember( that)?\s+/i.test(text) || /^forget everything\.?$/i.test(text) ||
      /^(?:a |an |the )?[A-Za-z][A-Za-z0-9' -]{0,40}?\s+is\s+.+$/i.test(text) && !text.includes('?') &&
        !byName.has(norm(text.replace(/^(?:a |an |the )/i, '').split(/\s+is\s+/i)[0]));
    if (prompt) {
      botMsg = await generateImage(chat, prompt);
    } else if (!learning && currentModel(chat).id === 'gemini') {
      botMsg = await geminiAnswer(chat, text, currentModel(chat));
    } else if (!learning && currentModel(chat).id !== 'atlas') {
      botMsg = await freeModelAnswer(chat, text, currentModel(chat));
    } else {
      const typing = typingBubble();
      const reply = await answer(text);
      typing.remove();
      const msg = typeof reply === 'string'
        ? { role: 'bot', text: reply }
        : { role: 'bot', text: reply.text, code: reply.code, note: reply.note };
      pushMessage(chat, msg);
      await renderMessage(msg);
      speak(msg.text);
      botMsg = msg;
    }
  } catch (e) {
    const msg = { role: 'bot', text: 'Something went wrong on my end. Try asking again.' };
    pushMessage(chat, msg);
    await renderMessage(msg);
    botMsg = msg;
  }
  if (installNagCount && installNagCount % 2 === 0)
    await maybeInstallReminder(chat);
  busy = false;
  return botMsg;
}
$('#composer').addEventListener('submit', e => {
  e.preventDefault();
  const v = inputEl.value; inputEl.value = ''; autoGrow();
  send(v);
});
inputEl.addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#composer').requestSubmit(); }
});
function autoGrow() {
  inputEl.style.height = 'auto';
  inputEl.style.height = Math.min(96, inputEl.scrollHeight) + 'px';
}
inputEl.addEventListener('input', autoGrow);
document.querySelectorAll('.chip').forEach(c =>
  c.addEventListener('click', () => send(c.textContent)));
$('#imageGenBtn').addEventListener('click', () => {
  const v = inputEl.value.trim();
  if (v) { inputEl.value = ''; autoGrow(); send('Generate an image of ' + v); }
  else {
    inputEl.value = 'Generate an image of ';
    inputEl.focus(); autoGrow();
  }
});

/* ---------- voice ---------- */
const voiceBtn = $('#voiceToggle');
function paintVoice() { voiceBtn.textContent = 'Voice replies: ' + (profile.voice ? 'on' : 'off'); }
voiceBtn.addEventListener('click', () => {
  profile.voice = !profile.voice; saveProfile(); paintVoice();
  if (profile.voice) speak('Voice replies on.');
  else stopSpeaking();
});
paintVoice();

const micBtn = $('#micBtn');
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
let recognizer = null, listening = false;
micBtn.addEventListener('click', () => {
  if (!Recognition) {
    const chat = activeChat();
    const msg = { role: 'bot', text: "Voice input isn't supported in this browser — it works in Chrome and Edge. You can still type, and voice replies work with the toggle in the sidebar." };
    pushMessage(chat, msg); renderMessage(msg);
    return;
  }
  if (listening) { recognizer.stop(); return; }
  stopWakeListening();
  recognizer = new Recognition();
  recognizer.lang = 'en-US';
  // One continuous session per tap (Android chimes when a session starts;
  // a page can't mute that, so never restart mid-dictation).
  recognizer.continuous = true;
  recognizer.interimResults = true;
  let sentFinal = false;
  recognizer.onstart = () => { listening = true; micBtn.classList.add('listening'); };
  recognizer.onend = () => {
    listening = false; micBtn.classList.remove('listening');
    setTimeout(startWakeListening, 300);
  };
  recognizer.onerror = e => {
    if (e.error === 'not-allowed') {
      const chat = activeChat();
      const msg = { role: 'bot', text: "I need microphone permission to listen. Allow it in your browser's site settings, then tap the mic again." };
      pushMessage(chat, msg); renderMessage(msg);
    }
  };
  recognizer.onresult = e => {
    let finalText = '', interim = '';
    for (let i = e.resultIndex || 0; i < e.results.length; i++) {
      const res = e.results[i];
      (res.isFinal ? finalText += res[0].transcript : interim += res[0].transcript);
    }
    inputEl.value = finalText || interim; autoGrow();
    if (finalText && !sentFinal) {
      sentFinal = true;
      try { recognizer.stop(); } catch (err) {}
      const v = finalText; inputEl.value = ''; autoGrow(); send(v);
    }
  };
  recognizer.start();
});

/* ---------- Atlas Live: hands-free voice conversation ---------- */
const live = { open: false, state: 'idle', rec: null, wantListen: false,
               processing: false, restartTimer: null, errorCount: 0,
               ignoreUntil: 0, speakingText: '', bargedIn: false,
               wakeOpened: false, silenceTimer: null };
const BARGE_WORDS = ['stop', 'wait', 'hold on', 'hey atlas', 'atlas stop',
                     'be quiet', 'shush', 'pause'];
function isBargeIn(transcript) {
  const heard = ' ' + norm(transcript) + ' ';
  const own = ' ' + norm(live.speakingText) + ' ';
  // Interrupt word heard, but not just Atlas's own voice echoing back:
  // if Atlas itself is saying that word right now, ignore it.
  return BARGE_WORDS.some(w => heard.includes(' ' + w + ' ') ||
                               heard.includes(' ' + w + ',') ||
                               heard.trim() === w) &&
         !BARGE_WORDS.some(w => own.includes(' ' + w + ' ') &&
                                heard.includes(' ' + w + ' ') &&
                                norm(transcript).split(' ').length <= 3 &&
                                own.includes(norm(transcript)));
}
/* One continuous recognition session for the whole Live conversation:
   Android's speech service beeps when a session starts, and a web page
   cannot mute that OS chime — so we start once and keep the session
   alive across turns (ignoring results while Atlas thinks/speaks, which
   also stops Atlas hearing itself). Restart only if the session ends. */
function setLiveState(state, status) {
  live.state = state;
  $('#liveOverlay').dataset.state = state;
  if (status) $('#liveStatus').textContent = status;
}
function liveVoiceNote() {
  const voice = cachedVoice || pickBestVoice();
  $('#liveVoiceNote').textContent = voice
    ? `Voice: ${voice.name} — your device's most natural voice.`
    : "Voice: your device's built-in voice.";
  $('#liveModel').textContent = currentModel(activeChat()).label;
}
function openLive(fromWake) {
  showView('chat');
  document.body.classList.remove('side-open');
  stopWakeListening(); /* Live runs its own recognition session */
  live.wakeOpened = fromWake === true;
  clearTimeout(live.silenceTimer);
  live.open = true;
  $('#liveOverlay').classList.add('open');
  $('#liveYou').textContent = '';
  $('#liveReply').textContent = '';
  liveVoiceNote();
  if (!Recognition) {
    setLiveState('error', "Voice isn't supported in this browser");
    $('#liveReply').textContent =
      'Atlas Live needs speech recognition, which works in Chrome and Edge. ' +
      'You can still type in the chat, and turn on Voice replies in the sidebar to hear answers.';
    return;
  }
  startLiveListening();
}
function closeLive() {
  live.open = false;
  live.wantListen = false;
  live.processing = false;
  live.wakeOpened = false;
  clearTimeout(live.restartTimer);
  clearTimeout(live.silenceTimer);
  if (live.rec) { try { live.rec.stop(); } catch (e) {} live.rec = null; }
  stopSpeaking();
  suppressSpeak = false;
  setLiveState('idle', 'Tap Live to talk');
  $('#liveOverlay').classList.remove('open');
  /* Back to wake-word-only listening (if the user enabled it). */
  setTimeout(startWakeListening, 300);
}
function startLiveListening() {
  if (!live.open || live.processing) return;
  live.wantListen = true;
  setLiveState('listening', 'Listening…');
  const rec = new Recognition();
  live.rec = rec;
  rec.lang = 'en-US';
  rec.continuous = true;
  rec.interimResults = true;
  rec.maxAlternatives = 1;
  rec.onresult = e => {
    let finalText = '', interim = '';
    for (let i = e.resultIndex || 0; i < e.results.length; i++) {
      const res = e.results[i];
      (res.isFinal ? finalText += res[0].transcript : interim += res[0].transcript);
    }
    // Voice barge-in: while Atlas speaks, an interrupt word ("stop",
    // "wait", "hey atlas"…) stops speech immediately. Echo of Atlas's
    // own words is ignored. Same continuous session — no restart beep.
    if (live.state === 'speaking') {
      if (isBargeIn(finalText || interim)) {
        live.bargedIn = true;
        stopSpeaking();
      }
      return;
    }
    // While Atlas thinks (plus a short echo cooldown) ignore the mic.
    if (live.processing || Date.now() < live.ignoreUntil) return;
    if ((interim || finalText).trim()) clearTimeout(live.silenceTimer);
    if (interim && !finalText) $('#liveYou').textContent = interim.trim();
    if (finalText.trim()) handleLiveUtterance(finalText.trim());
  };
  rec.onerror = e => {
    if (!live.open) return;
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
      live.wantListen = false;
      setLiveState('error', 'Microphone permission needed');
      $('#liveReply').textContent =
        'Allow microphone access in your browser\'s site settings, then tap the orb to try again.';
    } else if (e.error === 'audio-capture') {
      live.wantListen = false;
      setLiveState('error', 'No microphone found');
      $('#liveReply').textContent = 'I couldn\'t find a microphone on this device.';
    }
    // 'no-speech' / 'aborted' / 'network': onend restarts listening.
  };
  rec.onend = () => {
    if (live.rec === rec) live.rec = null;
    if (live.open && live.wantListen && !live.processing && live.state === 'listening') {
      clearTimeout(live.restartTimer);
      live.restartTimer = setTimeout(startLiveListening, 250);
    }
  };
  try { rec.start(); live.errorCount = 0; }
  catch (e) {
    if (++live.errorCount < 5) {
      clearTimeout(live.restartTimer);
      live.restartTimer = setTimeout(startLiveListening, 600);
    }
  }
}
async function handleLiveUtterance(text) {
  live.processing = true;
  // Do NOT stop recognition: same continuous session all conversation,
  // so Android's start-listening chime plays once, not every turn.
  $('#liveYou').textContent = text;
  $('#liveReply').textContent = '';
  setLiveState('thinking', 'Thinking…');
  let botMsg = null;
  suppressSpeak = true; // Live speaks the reply itself, even if voice toggle is on
  try { botMsg = await send(text); }
  finally { suppressSpeak = false; }
  if (!live.open) { live.processing = false; return; }
  const replyText = (botMsg && botMsg.text) || "Sorry, I didn't catch an answer. Try again.";
  $('#liveReply').textContent = replyText;
  setLiveState('speaking', 'Speaking…');
  live.speakingText = replyText;
  live.bargedIn = false;
  await speakText(replyText);
  live.speakingText = '';
  live.processing = false;
  // Barge-in: listen again right away. Otherwise swallow speaker echo.
  live.ignoreUntil = live.bargedIn ? 0 : Date.now() + 500;
  live.bargedIn = false;
  if (!live.open) return;
  if (live.rec) setLiveState('listening', 'Listening…'); // same session
  else startLiveListening(); // session ended meanwhile: restart once
  /* Wake-opened Live: 3s of silence after the reply drops back to
     wake-word-only listening (as far as the page can — the desktop
     shell keeps always-listening going when the window is closed). */
  if (live.wakeOpened) {
    clearTimeout(live.silenceTimer);
    live.silenceTimer = setTimeout(() => {
      if (live.open && !live.processing && live.state === 'listening')
        closeLive();
    }, 3000);
  }
}
document.querySelectorAll('#liveBtn, #liveBtnSide')
  .forEach(b => b.addEventListener('click', () => openLive()));
$('#liveEnd').addEventListener('click', closeLive);
$('#liveOrb').addEventListener('click', () => {
  if (live.state === 'speaking') {
    stopSpeaking(); // interrupt: speakText resolves, loop resumes listening
  } else if (live.state === 'error' && Recognition) {
    $('#liveReply').textContent = '';
    startLiveListening();
  }
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && live.open) closeLive();
});

/* ---------- device detection + voice privacy + listening choice ----------
   One place decides what kind of device this is, so the install
   chooser / Settings can offer the right install options:
   Android phone, Android tablet, Android TV, iPhone, iPad,
   Windows, Mac, Linux desktop (or 'other').
   UA heuristics, in order: TV tokens first (Android TV / SmartTV /
   Fire TV AFT… / BRAVIA / Google TV), then Android "Mobile" token =
   phone, no "Mobile" = tablet (tablet model tokens win too), iPhone/
   iPad (incl. iPadOS posing as MacIntel with touch), then desktop OS.
   Screen size + touch points only break ties for ambiguous Android
   UAs. userAgentData is deliberately not trusted over the UA string,
   so detection stays deterministic. */
const VOICE_PRIVACY_TEXT =
  'Atlas does not save or share your voice data. Audio is only used ' +
  'to interpret your request. Your device/browser speech-recognition ' +
  'service processes the audio to turn it into text; Atlas itself ' +
  'stores nothing.';
/* Desktop full app is still in testing and its binaries are NOT on
   the site (Linux build alone exceeds the 25 MB site file limit), so
   the desktop option is shown as coming soon with NO download link —
   never link to files that do not exist (dead 404s). */
function detectDevice(ua, opts) {
  ua = String(ua == null ? navigator.userAgent : ua);
  opts = opts || {};
  const touch = opts.maxTouchPoints != null ? opts.maxTouchPoints
    : (navigator.maxTouchPoints || 0);
  const platform = opts.platform != null ? opts.platform
    : (navigator.platform || '');
  const screenW = opts.screenWidth != null ? opts.screenWidth
    : ((window.screen && window.screen.width) || window.innerWidth || 0);
  const screenH = opts.screenHeight != null ? opts.screenHeight
    : ((window.screen && window.screen.height) || window.innerHeight || 0);
  const mk = (kind, os, form, label) => ({ kind, os, form, label });
  const isTV = /android tv|smarttv|smart tv|googletv|google tv|bravia|aft[a-z0-9]*\b|crkey|nexus player|shield android tv|tizen.*tv|web0s|viera/i.test(ua);
  if (/android/i.test(ua) || /\baft[a-z0-9]*\b/i.test(ua)) {
    if (isTV) return mk('android-tv', 'android', 'tv', 'Android TV');
    if (/tablet|sm-x|sm-t\d|galaxy tab|pixel tablet|mediapad|lenovo tab/i.test(ua))
      return mk('android-tablet', 'android', 'tablet', 'Android tablet');
    if (/mobile/i.test(ua))
      return mk('android-phone', 'android', 'phone', 'Android phone');
    /* No "Mobile" token: tablet, unless a small touch screen says
       phone, or a big touch-less screen says TV. */
    if (touch === 0 && Math.max(screenW, screenH) >= 1280)
      return mk('android-tv', 'android', 'tv', 'Android TV');
    if (touch > 0 && Math.min(screenW || 9999, screenH || 9999) <= 480)
      return mk('android-phone', 'android', 'phone', 'Android phone');
    return mk('android-tablet', 'android', 'tablet', 'Android tablet');
  }
  if (/iphone|ipod/i.test(ua)) return mk('iphone', 'ios', 'phone', 'iPhone');
  if (/ipad/i.test(ua) || (platform === 'MacIntel' && touch > 1))
    return mk('ipad', 'ios', 'tablet', 'iPad');
  if (/windows nt|win64|win32/i.test(ua))
    return mk('windows', 'windows', 'desktop', 'Windows');
  if (/macintosh|mac os x/i.test(ua)) return mk('mac', 'mac', 'desktop', 'Mac');
  if (/linux|x11|cros/i.test(ua))
    return mk('linux', 'linux', 'desktop', 'Linux');
  if (isTV) return mk('other', 'other', 'tv', 'TV');
  return mk('other', 'other', touch > 0 ? 'phone' : 'desktop', 'this device');
}
const isDesktopOS = d => ['windows', 'mac', 'linux'].includes((d || detectDevice()).kind);
/* Inside the desktop app shell the shell injects window.AtlasDesktop
   (bridge; may expose setAlwaysListening(bool)). */
const isDesktopShell = () => typeof window.AtlasDesktop !== 'undefined' &&
  window.AtlasDesktop !== null;

/* Listening choice: 'always' (always listening for "Hey Atlas", incl.
   background/tray via the desktop shell) vs 'open-only' (wake word
   only while the app/page is open). Saved per device in localStorage,
   changeable in Settings → Voice. Undecided (null) = effectively
   open-only with NO wake listening and NO mic prompt until the user
   chooses — the first-open dialog asking is desktop-shell-only, so
   phone/web visitors are never nagged. */
const LISTENING_KEY = 'atlasListeningModeV1';
function listeningMode() {
  try {
    const v = localStorage.getItem(LISTENING_KEY);
    return (v === 'always' || v === 'open-only') ? v : null;
  } catch (e) { return null; }
}
function setListeningMode(mode) {
  if (mode !== 'always' && mode !== 'open-only') return null;
  try { localStorage.setItem(LISTENING_KEY, mode); } catch (e) {}
  wakeBlocked = false; /* a fresh explicit choice may retry the mic */
  if (isDesktopShell() &&
      typeof window.AtlasDesktop.setAlwaysListening === 'function') {
    try { window.AtlasDesktop.setAlwaysListening(mode === 'always'); }
    catch (e) {}
  }
  stopWakeListening();
  startWakeListening();
  return mode;
}

/* Wake-word listening in the page (Web Speech recognition), once the
   user has chosen a mode and while the app/page is open: one
   continuous session, restarted if it ends, listening only for
   "hey atlas" → opens Live (any words after the phrase are passed
   straight to Live as the first utterance). Never starts before a
   choice exists, while Live/dictation owns the mic, or after a
   mic-permission refusal (no retry nagging). */
let wakeRec = null, wakeWant = false, wakeBlocked = false,
    wakeRestartTimer = null;
function wakeListeningActive() { return !!wakeRec; }
function startWakeListening() {
  if (!Recognition || wakeRec || wakeBlocked || live.open || listening)
    return;
  if (!listeningMode()) return; /* no choice yet: no mic prompt */
  if (document.hidden && !isDesktopShell()) return;
  wakeWant = true;
  const rec = new Recognition();
  wakeRec = rec;
  rec.lang = 'en-US';
  rec.continuous = true;
  rec.interimResults = true;
  rec.maxAlternatives = 1;
  rec.onresult = e => {
    let finalText = '', interim = '';
    for (let i = e.resultIndex || 0; i < e.results.length; i++) {
      const res = e.results[i];
      (res.isFinal ? finalText += res[0].transcript
                   : interim += res[0].transcript);
    }
    const heard = ' ' + norm(finalText || interim) + ' ';
    const at = heard.indexOf(' hey atlas ');
    const atEnd = heard.trimEnd().endsWith('hey atlas');
    if (at < 0 && !atEnd) return;
    const rest = (at >= 0 ? heard.slice(at + 11) : '').trim();
    stopWakeListening();
    openLive(true);
    if (rest && live.open && Recognition)
      setTimeout(() => { if (live.open) handleLiveUtterance(rest); }, 60);
  };
  rec.onerror = e => {
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
      wakeBlocked = true; wakeWant = false;
    }
    /* 'no-speech' / 'aborted' / 'network': onend restarts the loop. */
  };
  rec.onend = () => {
    if (wakeRec === rec) wakeRec = null;
    if (wakeWant && !wakeBlocked && !live.open && listeningMode()) {
      clearTimeout(wakeRestartTimer);
      wakeRestartTimer = setTimeout(startWakeListening, 400);
    }
  };
  try { rec.start(); }
  catch (e) {
    if (wakeRec === rec) wakeRec = null;
    clearTimeout(wakeRestartTimer);
    wakeRestartTimer = setTimeout(startWakeListening, 800);
  }
}
function stopWakeListening() {
  wakeWant = false;
  clearTimeout(wakeRestartTimer);
  if (wakeRec) { try { wakeRec.stop(); } catch (e) {} wakeRec = null; }
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden && !isDesktopShell()) stopWakeListening();
  else startWakeListening();
});
/* First open in the desktop shell: ask once. A saved choice is
   re-applied to the bridge and wake listening resumes. In a plain
   browser there is no dialog — Settings → Voice has the choice. */
function maybeShowListenChoice() {
  const mode = listeningMode();
  if (mode) {
    if (isDesktopShell() &&
        typeof window.AtlasDesktop.setAlwaysListening === 'function') {
      try { window.AtlasDesktop.setAlwaysListening(mode === 'always'); }
      catch (e) {}
    }
    startWakeListening();
    return false;
  }
  if (!isDesktopShell()) return false;
  $('#listenChoice').hidden = false;
  return true;
}
function chooseListening(mode) {
  $('#listenChoice').hidden = true;
  setListeningMode(mode);
}
$('#listenAlwaysBtn').addEventListener('click', () => chooseListening('always'));
$('#listenOpenOnlyBtn').addEventListener('click', () => chooseListening('open-only'));

/* ---------- uploads: image recognition + OCR, other files to Files ---------- */
const loadedScripts = {};
function loadScript(src) {
  if (!loadedScripts[src]) loadedScripts[src] = new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = src; s.onload = res; s.onerror = () => rej(new Error('load failed: ' + src));
    document.head.appendChild(s);
  });
  return loadedScripts[src];
}
let mobileNetModel = null;
async function classifyImage(imgEl) {
  await loadScript('https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.17.0/dist/tf.min.js');
  await loadScript('https://cdn.jsdelivr.net/npm/@tensorflow-models/mobilenet@2.1.0/dist/mobilenet.min.js');
  if (!mobileNetModel) mobileNetModel = await mobilenet.load({ version: 2, alpha: 1.0 });
  return mobileNetModel.classify(imgEl, 3);
}
async function ocrImage(file) {
  await loadScript('https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js');
  const { data } = await Tesseract.recognize(file, 'eng');
  return (data.text || '').trim();
}
async function handleUpload(file) {
  if (!file) return;
  const chat = activeChat();
  const rec = await saveFileRecord(file.name || 'upload', file, 'upload');
  $('#chips').style.display = 'none';
  if (!file.type.startsWith('image/')) {
    const userMsg = { role: 'user', text: 'Uploaded: ' + rec.name };
    const botMsg = { role: 'bot', text: `Saved "${rec.name}" (${fmtSize(rec.size)}) to Files. ` +
      'I can recognize photos and read text in images — for other file types I just keep them safe here.' };
    pushMessage(chat, userMsg); pushMessage(chat, botMsg);
    await renderMessage(userMsg); await renderMessage(botMsg);
    return;
  }
  const userMsg = { role: 'user', text: 'What is this?', fileId: rec.id };
  pushMessage(chat, userMsg);
  await renderMessage(userMsg);
  // Gemini selected + key saved: real photo understanding (Lens-like).
  if (currentModel(chat).id === 'gemini' && getGeminiKey()) {
    const buf = new Uint8Array(await file.arrayBuffer());
    let binary = '';
    for (let i = 0; i < buf.length; i += 32768)
      binary += String.fromCharCode.apply(null, buf.subarray(i, i + 32768));
    const imagePart = { inlineData: { mimeType: file.type || 'image/jpeg',
                                      data: btoa(binary) } };
    await geminiAnswer(chat,
      'What is this? Describe what you see, identify the main subject, ' +
      'and read any text in the image out loud in your answer.',
      currentModel(chat), imagePart);
    return;
  }
  const typing = typingBubble();
  const url = URL.createObjectURL(file);
  const img = new Image();
  await new Promise(res => { img.onload = res; img.onerror = res; img.src = url; });
  const [labels, text] = await Promise.all([
    classifyImage(img).catch(() => null),
    ocrImage(file).catch(() => '')
  ]);
  typing.remove();
  const parts = [];
  if (labels && labels.length) {
    const top = labels.map(l =>
      `${l.className.split(',')[0]} (${Math.round(l.probability * 100)}%)`).join(', ');
    parts.push(`I see: ${top}.`);
    const entry = findEntry(labels[0].className.split(',')[0]);
    if (entry) parts.push(entry.def);
  }
  if (text && text.length > 2) parts.push(`Text I can read in it:\n"${text.slice(0, 800)}"`);
  if (!parts.length)
    parts.push("I saved the photo to Files, but I couldn't load my image-recognition tools " +
      "(they need an internet connection the first time). Check your connection and try the photo again.");
  const botMsg = { role: 'bot', text: parts.join('\n\n') };
  pushMessage(chat, botMsg);
  await renderMessage(botMsg);
  speak(botMsg.text);
}
const fileInput = $('#fileInput');
$('#attachBtn').addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', () => { handleUpload(fileInput.files[0]); fileInput.value = ''; });
document.addEventListener('paste', e => {
  const item = [...((e.clipboardData || {}).items || [])].find(i => i.type.startsWith('image/'));
  if (item) handleUpload(item.getAsFile());
});
document.addEventListener('dragover', e => e.preventDefault());
document.addEventListener('drop', e => {
  e.preventDefault();
  const f = e.dataTransfer && e.dataTransfer.files[0];
  if (f) handleUpload(f);
});

/* ---------- feed: recent topics, news (GDELT), project ideas ---------- */
function recentTopics(limit = 6) {
  const counts = new Map();
  const bump = (topic, when) => {
    const key = norm(topic);
    if (!key || key.length < 3) return;
    const cur = counts.get(key) || { topic, count: 0, when: 0 };
    cur.count++; cur.when = Math.max(cur.when, when || 0);
    counts.set(key, cur);
  };
  for (const chat of chatState.chats) {
    if (chat.id !== 'main' && chat.title && chat.title !== 'New side chat')
      bump(chat.title, chat.updated);
    for (const msg of chat.messages) {
      if (msg.role !== 'user' || !msg.text) continue;
      const guess = norm(msg.text)
        .replace(/^(what|who|where|when|why|how)\s+(is|are|was|were)\s+(the\s+|a\s+|an\s+)?/, '')
        .replace(/^(generate|create|make|draw|paint)\s+(an?\s+)?(image|picture|photo|drawing)\s+(of\s+)?/, '')
        .replace(/\?$/, '').trim();
      const entry = findEntry(guess);
      if (entry) bump(entry.name, chat.updated);
      else if (profile.learned[guess]) bump(cap(guess), chat.updated);
    }
  }
  for (const topic of Object.keys(profile.learned)) bump(cap(topic), 0);
  return [...counts.values()]
    .sort((a, b) => (b.when - a.when) || (b.count - a.count))
    .slice(0, limit).map(x => x.topic);
}
const IDEA_TEMPLATES = [
  t => `Build a mini website about ${t} with facts, photos, and a quiz.`,
  t => `Make a game where ${t} is the main character or theme.`,
  t => `Write a short story or comic where ${t} saves the day.`,
  t => `Create a poster or infographic explaining ${t} to a friend.`,
  t => `Code a small simulation or animation inspired by ${t}.`,
  t => `Start a side chat here and plan a ${t} project step by step.`,
  t => `Generate an image of ${t} in a style you invent, then build a story around it.`,
  t => `Make a trivia challenge: 10 hard questions about ${t}.`
];
function projectIdeas(topic) {
  let h = 0;
  for (const ch of topic) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return [0, 1, 2].map(i => IDEA_TEMPLATES[(h + i * 3) % IDEA_TEMPLATES.length](topic));
}
async function fetchNews(topic) {
  const url = 'https://api.gdeltdoc.com/api/v2/doc/doc?query=' +
    encodeURIComponent('"' + topic + '"') +
    '&mode=ArtList&maxrecords=3&format=json&sort=DateDesc&timespan=7d';
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error('news ' + res.status);
    const data = await res.json();
    const articles = (data.articles || []).slice(0, 3)
      .map(a => ({ title: a.title, url: a.url, domain: a.domain }));
    if (articles.length) return articles;
    throw new Error('no headlines');
  } catch (e) {
    // Fallback: Wikipedia reading about the topic.
    const ctrl2 = new AbortController();
    const timer2 = setTimeout(() => ctrl2.abort(), 12000);
    try {
      const w = await fetch('https://en.wikipedia.org/w/api.php?action=query&list=search&format=json&origin=*&srlimit=3&srsearch=' +
        encodeURIComponent(topic), { signal: ctrl2.signal });
      if (!w.ok) throw e;
      const wd = await w.json();
      const pages = ((wd.query || {}).search || []).slice(0, 3).map(p => ({
        title: p.title,
        url: 'https://en.wikipedia.org/wiki/' + encodeURIComponent(p.title.replace(/\s+/g, '_')),
        domain: 'en.wikipedia.org'
      }));
      if (!pages.length) throw e;
      return pages;
    } finally { clearTimeout(timer2); }
  } finally { clearTimeout(timer); }
}
async function renderFeed() {
  const body = $('#feedBody');
  const topics = recentTopics();
  if (!topics.length) {
    body.innerHTML = '';
    const card = document.createElement('div');
    card.className = 'card';
    card.innerHTML = '<p class="empty">Nothing here yet. Chat with Atlas about a few topics ' +
      '— ask questions, generate images, start a side chat — and your Feed will fill with ' +
      'news and project ideas about what you talked about.</p>';
    body.appendChild(card);
    return;
  }
  body.innerHTML = '';
  const row = document.createElement('div');
  row.className = 'topic-row';
  for (const topic of topics) {
    const chip = document.createElement('span');
    chip.className = 'topic-chip'; chip.textContent = topic;
    row.appendChild(chip);
  }
  body.appendChild(row);

  for (const topic of topics.slice(0, 4)) {
    const card = document.createElement('div');
    card.className = 'card';
    const h = document.createElement('h3');
    h.textContent = topic;
    card.appendChild(h);
    const newsLabel = document.createElement('div');
    newsLabel.className = 'label'; newsLabel.textContent = 'News';
    card.appendChild(newsLabel);
    const newsBox = document.createElement('div');
    newsBox.innerHTML = '<p class="empty">Loading headlines…</p>';
    card.appendChild(newsBox);
    const ideaLabel = document.createElement('div');
    ideaLabel.className = 'label'; ideaLabel.textContent = 'Project ideas';
    card.appendChild(ideaLabel);
    for (const idea of projectIdeas(topic)) {
      const d = document.createElement('div');
      d.className = 'idea'; d.textContent = idea;
      card.appendChild(d);
    }
    body.appendChild(card);
    fetchNews(topic).then(articles => {
      newsBox.innerHTML = '';
      if (!articles.length) {
        newsBox.innerHTML = '<p class="empty">No recent headlines found for this topic.</p>';
        return;
      }
      for (const a of articles) {
        const link = document.createElement('a');
        link.className = 'headline';
        link.href = a.url; link.target = '_blank'; link.rel = 'noopener noreferrer';
        link.textContent = a.title;
        if (a.domain) {
          const src = document.createElement('span');
          src.className = 'src'; src.textContent = ' — ' + a.domain;
          link.appendChild(src);
        }
        newsBox.appendChild(link);
      }
    }).catch(() => {
      newsBox.innerHTML = '<p class="empty">News is unavailable right now ' +
        '(the free news service could not be reached). Project ideas still work below.</p>';
    });
  }
}

/* ---------- files view ---------- */
async function renderFiles() {
  const body = $('#filesBody');
  const files = await fileStore.list();
  body.innerHTML = '';
  const card = document.createElement('div');
  card.className = 'card';
  if (!files.length) {
    card.innerHTML = '<p class="empty">No files yet. Upload a photo or file in chat, ' +
      'generate an image, or ask Atlas to write code and save it — it will show up here.</p>';
    body.appendChild(card);
    return;
  }
  for (const rec of files) {
    const row = document.createElement('div');
    row.className = 'file-row';
    const thumb = document.createElement('div');
    thumb.className = 'file-thumb';
    if (rec.blob && rec.type.startsWith('image/')) {
      const img = document.createElement('img');
      img.src = URL.createObjectURL(rec.blob); img.alt = '';
      thumb.appendChild(img);
    } else {
      thumb.textContent = (rec.name.split('.').pop() || 'file').slice(0, 4).toUpperCase();
    }
    const meta = document.createElement('div');
    meta.className = 'file-meta';
    const nm = document.createElement('div');
    nm.className = 'file-name'; nm.textContent = rec.name; nm.title = rec.name;
    const sub = document.createElement('div');
    sub.className = 'file-sub';
    sub.textContent = `${rec.source === 'created' ? 'Created by Atlas' : 'Uploaded by you'} · ` +
      `${fmtSize(rec.size)} · ${new Date(rec.date).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}`;
    meta.append(nm, sub);
    const dl = document.createElement('button');
    dl.className = 'act'; dl.type = 'button'; dl.textContent = 'Download';
    dl.addEventListener('click', () => downloadBlob(rec.blob, rec.name));
    const del = document.createElement('button');
    del.className = 'act'; del.type = 'button'; del.textContent = 'Delete';
    del.addEventListener('click', async () => { await fileStore.remove(rec.id); renderFiles(); });
    row.append(thumb, meta, dl, del);
    card.appendChild(row);
  }
  body.appendChild(card);
  if (!fileStore.persistent) {
    const note = document.createElement('p');
    note.className = 'empty';
    note.textContent = 'Note: this browser blocked file storage, so files last only until you close the tab.';
    body.appendChild(note);
  }
}

/* ---------- settings page ---------- */
function learnedCount() {
  return (profile.facts || []).length +
    Object.keys(profile.learned || {}).length +
    Object.keys(profile.webLearned || {}).length;
}
function renderSettings() {
  const body = $('#settingsBody');
  if (!body) return;
  body.innerHTML = '';
  const card = (title) => {
    const c = document.createElement('div'); c.className = 'card';
    const h = document.createElement('h3'); h.textContent = title; c.appendChild(h);
    body.appendChild(c); return c;
  };
  const row = (parent, title, desc) => {
    const r = document.createElement('div'); r.className = 'set-row';
    const g = document.createElement('div'); g.className = 'grow';
    const t = document.createElement('div'); t.className = 't'; t.textContent = title;
    g.appendChild(t);
    if (desc) { const d = document.createElement('div'); d.className = 'd'; d.textContent = desc; g.appendChild(d); }
    r.appendChild(g); parent.appendChild(r); return r;
  };
  const btn = (label, fn, danger) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'set-btn' + (danger ? ' danger' : '');
    b.textContent = label; b.addEventListener('click', fn); return b;
  };

  /* models */
  const models = card('AI models');
  const defRow = row(models, 'Default model for new chats',
    '“Smartest available” picks Gemini when you have added a free key, otherwise free GPT-6 Luna.');
  const defSel = document.createElement('select');
  defSel.id = 'setDefaultModel'; defSel.setAttribute('aria-label', 'Default model for new chats');
  const defOptions = [{ id: 'auto', label: 'Smartest available (recommended)' },
                      ...availableModels()];
  for (const m of defOptions) {
    const o = document.createElement('option');
    o.value = m.id; o.textContent = m.label;
    if ((profile.defaultModel || 'auto') === m.id) o.selected = true;
    defSel.appendChild(o);
  }
  defSel.addEventListener('change', () => {
    profile.defaultModel = defSel.value; saveProfile();
  });
  defRow.appendChild(defSel);

  const hasKey = !!getGeminiKey();
  const keyRow = row(models, 'Gemini free key',
    hasKey ? 'A key is saved on this device. Gemini Flash is in the model picker and can see photos you upload.'
           : 'Add a free Google AI Studio key to unlock Gemini Flash — the smartest model, and it can see photos like Google Lens.');
  const keyInput = document.createElement('input');
  keyInput.type = 'password'; keyInput.id = 'setGeminiKey';
  keyInput.placeholder = hasKey ? '•••••••••••• (saved)' : 'Paste your free Gemini API key';
  keyInput.autocomplete = 'off'; keyInput.setAttribute('aria-label', 'Gemini API key');
  keyRow.appendChild(keyInput);
  keyRow.appendChild(btn('Save key', () => {
    const k = keyInput.value.trim();
    if (!k) { keyInput.focus(); return; }
    setGeminiKey(k);
    const chat = activeChat();
    chat.model = 'gemini'; profile.model = 'gemini';
    saveChats(); saveProfile(); paintModelPicker(); renderSettings();
  }));
  if (hasKey) keyRow.appendChild(btn('Clear key', () => {
    setGeminiKey('');
    if (profile.defaultModel === 'gemini') profile.defaultModel = 'auto';
    saveProfile(); paintModelPicker(); renderSettings();
  }, true));
  const how = document.createElement('div');
  how.innerHTML = '<div class="label">Get a free key (about 2 minutes)</div>' +
    '<ol><li>Go to <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener noreferrer">aistudio.google.com/apikey</a> and sign in with Google.</li>' +
    '<li>Click “Create API key” (no credit card needed for the free tier).</li>' +
    '<li>Copy the key and paste it above. It stays in this browser only — ' +
    'it is never put in export files and is sent only to Google.</li></ol>';
  models.appendChild(how);

  const imgRow = row(models, 'Image generation model',
    'Pollinations\' free tier currently offers one image model, Sana — ' +
    'asking for Flux/Turbo silently returns Sana, so those are not fake-listed here.');
  const imgSel = document.createElement('select');
  imgSel.id = 'setImageModel'; imgSel.setAttribute('aria-label', 'Image generation model');
  for (const m of IMAGE_MODELS) {
    const o = document.createElement('option');
    o.value = m.id; o.textContent = m.label;
    if (currentImageModel().id === m.id) o.selected = true;
    imgSel.appendChild(o);
  }
  imgSel.addEventListener('change', () => {
    profile.imageModel = imgSel.value; saveProfile();
  });
  imgRow.appendChild(imgSel);

  /* voice */
  const voice = card('Voice');
  const voiceName = (cachedVoice || pickBestVoice() || {}).name || 'device default';
  const vRow = row(voice, 'Voice replies',
    'Current voice: ' + voiceName + ' (your device\'s most natural voice). ' +
    'In Atlas Live, say “stop” to interrupt Atlas while it talks.');
  vRow.appendChild(btn(profile.voice ? 'Turn off' : 'Turn on', () => {
    profile.voice = !profile.voice; saveProfile(); paintVoice(); renderSettings();
    if (profile.voice) speak('Voice replies on.'); else stopSpeaking();
  }));

  /* Listening choice (always available here; first-open dialog is
     desktop-shell-only). Undecided shows as the open-only default,
     but no wake listening / mic prompt happens until a choice is
     actually saved. */
  const listenRow = row(voice, '“Hey Atlas” listening',
    (listeningMode()
      ? 'Atlas wakes when you say “Hey Atlas” while this app is open' +
        (listeningMode() === 'always'
          ? ', and the desktop app keeps listening in the background / tray when its window is closed.'
          : '. Nothing listens once Atlas is closed.')
      : 'Choose how Atlas listens for “Hey Atlas”. Until you choose, ' +
        'Atlas does not listen for the wake word at all.') +
    (Recognition ? '' : ' Wake-word listening needs speech recognition (Chrome/Edge or the desktop app).'));
  const listenSel = document.createElement('select');
  listenSel.id = 'setListeningMode';
  listenSel.setAttribute('aria-label', 'Hey Atlas listening mode');
  for (const [value, label] of [
      ['open-only', 'Only listen when app is open'],
      ['always', 'Always listening for “Hey Atlas”']]) {
    const o = document.createElement('option');
    o.value = value; o.textContent = label;
    if ((listeningMode() || 'open-only') === value) o.selected = true;
    listenSel.appendChild(o);
  }
  listenSel.addEventListener('change', () => {
    setListeningMode(listenSel.value);
    renderSettings();
  });
  listenRow.appendChild(listenSel);
  const voicePrivacy = document.createElement('p');
  voicePrivacy.className = 'install-privacy';
  voicePrivacy.textContent = VOICE_PRIVACY_TEXT;
  voice.appendChild(voicePrivacy);


  /* Install options for THIS device (detectDevice): Android
     phone/tablet/TV → web app vs full app APK (TV: full app first,
     sideload note); Windows/Mac/Linux → web app vs desktop app
     (coming soon, no download link yet); iPhone/iPad → Siri steps. Inside the native
     Android app there is nothing to install; inside the desktop
     shell the desktop app is already running. */
  const device = detectDevice();
  const privacyNote = parent => {
    const p = document.createElement('p');
    p.className = 'install-privacy';
    p.textContent = VOICE_PRIVACY_TEXT;
    parent.appendChild(p);
  };
  if (isNativeApp()) {
    /* nothing to install */
  } else if (isDesktopShell()) {
    const inst = card('Install Atlas');
    row(inst, 'Desktop app',
      'You are using the Atlas desktop app. Choose above whether it ' +
      'always listens for “Hey Atlas” in the background / tray, or ' +
      'only while the app is open.');
    privacyNote(inst);
  } else if (device.os === 'android') {
    const tv = device.kind === 'android-tv';
    const inst = card('Install Atlas');
    const iRow = row(inst, 'Install full app',
      (tv
        ? 'Recommended on TV: TVs usually cannot install web apps, so ' +
          'the full app is the real install. It hears “Hey Atlas”, ' +
          'can be the default assistant, and opens apps by voice, ' +
          'with message features coming. It downloads as an APK ' +
          'file — open it with your TV file manager to sideload it, ' +
          'allowing installs from that app if asked. The web app ' +
          'below mostly just opens Atlas in the TV browser.'
        : 'The full Android app can be your default assistant, hears ' +
          '“Hey Atlas” anywhere — even with the screen locked — and can ' +
          'open apps by voice, with message features coming. The web app ' +
          'has the same chat features as the browser, installs instantly, ' +
          'and updates automatically.'));
    const apk = document.createElement('a');
    apk.id = 'setInstallFullApp'; apk.className = 'set-btn';
    apk.href = 'atlas.apk'; apk.setAttribute('download', '');
    apk.textContent = 'Install full app';
    iRow.appendChild(apk);
    const wRow = row(inst, 'Install web app',
      tv ? 'Limited on TV — most TV browsers cannot install web apps; ' +
           'this just shows the browser steps.'
         : 'Same features as Atlas in your browser, installs instantly ' +
           'with no download file, and updates automatically.');
    wRow.appendChild(btn('Install web app', () => runWebInstallFlow()));
    const allRow = row(inst, 'Compare both options',
      'See the full side-by-side differences for your ' + device.label + '.');
    const allBtn = btn('See install options', () => openInstallChooser());
    allBtn.id = 'setInstallOptions';
    allRow.appendChild(allBtn);
    privacyNote(inst);
  } else if (device.os === 'ios') {
    const siri = card('“Hey Siri, Atlas”');
    const howSiri = document.createElement('div');
    howSiri.id = 'setSiriSteps';
    howSiri.innerHTML =
      '<p class="d" style="color:var(--muted);font-size:13px;line-height:1.55;">' +
      'Set up a Siri Shortcut once, then you can open Atlas hands-free:</p>' +
      '<ol><li>Open the <b>Shortcuts</b> app and tap <b>+</b> to make a new shortcut.</li>' +
      '<li>Tap <b>Add Action</b>, search for <b>Open URLs</b>, and add it.</li>' +
      '<li>Tap the URL field and enter ' +
      '<b>https://atlas-ai-1-1.pages.dev/</b></li>' +
      '<li>Name the shortcut <b>Atlas</b> (tap the name at the top → Rename).</li>' +
      '<li>Now just say <b>“Hey Siri, Atlas”</b> and Atlas opens.</li></ol>' +
      '<p class="d" style="color:var(--muted);font-size:13px;line-height:1.55;">' +
      'You can also install the web app: in Safari tap Share, then ' +
      '“Add to Home Screen”.</p>';
    siri.appendChild(howSiri);
    privacyNote(siri);
  } else if (isDesktopOS(device)) {
    const inst = card('Install Atlas');
    const wRow = row(inst, 'Install web app',
      'Same features as Atlas in your browser, installs instantly ' +
      'with no download file, and updates automatically.');
    const webBtn = btn('Install web app', () => runWebInstallFlow());
    webBtn.id = 'setInstallWebApp';
    wRow.appendChild(webBtn);
    const dRow = row(inst, 'Desktop app — coming soon',
      'The desktop app for ' + device.label + ' is still in testing ' +
      'and is not available to download yet. When it arrives it will ' +
      'add a choice of always listening for “Hey Atlas” or only while ' +
      'the app is open, and live in the background / system tray. ' +
      'For now, install the web app above.');
    const dl = document.createElement('button');
    dl.id = 'setInstallDesktopApp'; dl.className = 'set-btn';
    dl.type = 'button'; dl.disabled = true;
    dl.setAttribute('aria-disabled', 'true');
    dl.textContent = 'Coming soon — in testing';
    dRow.appendChild(dl);
    const allRow = row(inst, 'Compare both options',
      'See the full side-by-side differences for ' + device.label + '.');
    const allBtn = btn('See install options', () => openInstallChooser());
    allBtn.id = 'setInstallOptions';
    allRow.appendChild(allBtn);
    privacyNote(inst);
  } else {
    const inst = card('Install Atlas');
    const wRow = row(inst, 'Install web app',
      'Same features as Atlas in your browser, installs instantly, ' +
      'and updates automatically.');
    wRow.appendChild(btn('Install web app', () => runWebInstallFlow()));
    privacyNote(inst);
  }

  /* knowledge stats */
  const stats = card('What Atlas knows');
  const grid = document.createElement('div'); grid.className = 'stat-grid';
  const totalMsgs = chatState.chats.reduce((n, c) =>
    n + c.messages.filter(m => m.kind !== 'install-reminder').length, 0);
  const items = [
    [chatState.chats.length, 'chats'],
    [totalMsgs, 'messages'],
    [learnedCount(), 'learned facts (taught + web)'],
    [KB.length.toLocaleString(), 'built-in knowledge topics'],
    [(Object.keys(DICT).length || DICT_COUNT).toLocaleString(), 'dictionary words']
  ];
  for (const [n, l] of items) {
    const d = document.createElement('div'); d.className = 'stat';
    d.innerHTML = '<div class="n"></div><div class="l"></div>';
    d.querySelector('.n').textContent = n;
    d.querySelector('.l').textContent = l;
    grid.appendChild(d);
  }
  stats.appendChild(grid);

  /* data */
  const data = card('Your data');
  const expRow = row(data, 'Export my Atlas data',
    'Chats, learning, and profile as a JSON file. Your Gemini key is never included. ' +
    'If you want, you can send an export to Charlie to help improve future Atlas updates — only if you choose to.');
  expRow.appendChild(btn('Export', doExport));
  const impRow = row(data, 'Import Atlas data',
    'Restore chats, learning, and profile from an export file.');
  impRow.appendChild(btn('Import', () => $('#importInput').click()));
  const clearRow = row(data, 'Clear all data',
    'Deletes chats, learning, files, settings, and any saved Gemini key from this browser.');
  clearRow.appendChild(btn('Clear everything', clearAllData, true));
}
async function clearAllData() {
  if (!confirm('Clear ALL Atlas data on this device? Chats, learning, files, ' +
               'settings, and your saved Gemini key will be deleted.')) return;
  try {
    localStorage.removeItem(PROFILE_KEY);
    localStorage.removeItem(CHATS_KEY);
    localStorage.removeItem(GEMINI_KEY_KEY);
    localStorage.removeItem(INSTALL_MSG_COUNT_KEY);
    localStorage.removeItem(LISTENING_KEY);
    stopWakeListening();
    document.cookie = 'atlasAIName=;max-age=0;path=/;SameSite=Lax';
  } catch (e) {}
  for (const f of await fileStore.list()) await fileStore.remove(f.id);
  profile = { name: '', voice: false, model: 'luna', defaultModel: 'auto',
              imageModel: 'sana', learned: {}, webLearned: {}, facts: [] };
  chatState = { activeId: 'main', chats: [{ id: 'main', title: 'Main chat',
    created: Date.now(), updated: Date.now(), messages: [] }] };
  saveProfile(); saveChats(); paintVoice(); paintModelPicker();
  await renderMessages();
  showView('chat');
}
function doExport() {
  const blob = new Blob([JSON.stringify(exportData(), null, 2)], { type: 'application/json' });
  downloadBlob(blob, 'atlas-ai-data.json');
}

/* ---------- export / import (the honest alternative to accounts) ---------- */
function exportData() {
  const safeProfile = { ...profile };
  delete safeProfile.geminiKey; delete safeProfile.apiKey; delete safeProfile.key;
  return {
    app: 'Atlas AI', version: 5, exportedAt: new Date().toISOString(),
    profile: safeProfile,
    /* install reminders are system notices, not conversation — keep
       them out of exports (and they never enter model context, which
       only takes user/bot roles) */
    chats: chatState.chats.map(c => ({ ...c, messages: c.messages.filter(
      m => m.kind !== 'install-reminder' && m.role !== 'system') }))
  };
}
$('#exportBtn').addEventListener('click', doExport);
const importInput = $('#importInput');
$('#importBtn').addEventListener('click', () => importInput.click());
async function importData(data) {
  if (!data || data.app !== 'Atlas AI' || !Array.isArray(data.chats))
    throw new Error('not an Atlas AI export');
  if (data.profile && typeof data.profile === 'object') {
    const imported = { ...data.profile };
    delete imported.geminiKey; delete imported.apiKey; delete imported.key;
    profile = Object.assign({ name: '', voice: false, model: 'luna', defaultModel: 'auto',
      imageModel: 'sana', learned: {}, webLearned: {}, facts: [] }, imported);
    if (profile.defaultModel === 'gemini' && !getGeminiKey()) profile.defaultModel = 'auto';
    saveProfile(); paintVoice(); paintModelPicker();
  }
  chatState = { activeId: 'main', chats: data.chats.map(c => ({
    ...c, messages: (Array.isArray(c.messages) ? c.messages : []).filter(
      m => m && m.kind !== 'install-reminder' && m.role !== 'system') })) };
  if (!chatState.chats.some(c => c.id === 'main'))
    chatState.chats.unshift({ id: 'main', title: 'Main chat', created: Date.now(), updated: Date.now(), messages: [] });
  saveChats();
  await renderMessages();
  showView('chat');
}
importInput.addEventListener('change', async () => {
  const f = importInput.files[0];
  importInput.value = '';
  if (!f) return;
  try {
    await importData(JSON.parse(await f.text()));
    const chat = activeChat();
    const msg = { role: 'bot', text: 'Imported your Atlas data — chats, learning, and profile are restored on this device.' };
    pushMessage(chat, msg); await renderMessage(msg);
  } catch (e) {
    const chat = activeChat();
    const msg = { role: 'bot', text: "That file doesn't look like an Atlas AI export, so I didn't change anything." };
    pushMessage(chat, msg); await renderMessage(msg);
  }
});

/* ---------- PWA install ----------
   Charlie's design (phones only, until Atlas IS installed):
   1. A small blue "Install" pill fixed at the top center of the
      screen — always there, no dismiss, until installed.
   2. In chat, every 2 user messages Atlas adds a short install
      reminder with its own Install button.
   Once installed (standalone display, navigator.standalone,
   appinstalled seen on this browser, or running inside the native
   app — window.AtlasNative) neither ever shows again. The pill /
   reminder / sidebar button open a per-device install chooser
   (detectDevice): Android phone/tablet/TV — web app vs full app
   APK; Windows/Mac/Linux — web app vs desktop app (coming soon);
   iPhone/iPad keep the Share/Siri steps. Desktop/tablet/TV are not
   nagged (no pill/reminders); the sidebar "Install app" button is
   their way into the chooser.
   Reminders are stored as role:'system' kind:'install-reminder'
   notices so they stay visible in the chat flow across reloads,
   but model context only takes user/bot roles and exports filter
   them out — they never pollute the conversation. The message
   counter is global (all chats), persisted in localStorage, and
   only counts messages sent while eligible (phone + not installed),
   so the every-2 cadence is exact on the phone. */
let installPrompt = null;
let installSuppressedThisVisit = false; /* native prompt accepted */
const INSTALLED_KEY = 'atlas-ai-installed';
const INSTALL_MSG_COUNT_KEY = 'atlasInstallMsgCountV1';
/* Inside the native Android app the shell injects window.AtlasNative —
   that counts as installed: no install pill, reminders, or prompts. */
const isNativeApp = () => typeof window.AtlasNative !== 'undefined' &&
  window.AtlasNative !== null;
const atlasInstalled = () => {
  if (isNativeApp()) return true;
  try { if (localStorage.getItem(INSTALLED_KEY)) return true; } catch (e) {}
  return window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: fullscreen)').matches ||
    window.navigator.standalone === true;
};
const isPhoneLike = () =>
  window.matchMedia('(max-width: 760px)').matches &&
  (window.matchMedia('(pointer: coarse)').matches ||
   'ontouchstart' in window || navigator.maxTouchPoints > 0);
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isAndroid = () => /android/i.test(navigator.userAgent);
const installNagEligible = () =>
  !installSuppressedThisVisit && !atlasInstalled() && isPhoneLike();
function refreshInstallUI() {
  const show = installNagEligible();
  $('#installPill').classList.toggle('show', show);
  document.body.classList.toggle('install-nag', show);
  /* Only an actual install dismisses steps/chooser — desktop and
     tablet users open them explicitly without the phone pill. */
  if (atlasInstalled() || installSuppressedThisVisit) {
    $('#installSteps').hidden = true; closeInstallChooser();
  }
  /* Sidebar entry point to the chooser: offered on every device that
     is not already installed / inside the native or desktop app. */
  $('#installBtn').style.display =
    (atlasInstalled() || isDesktopShell()) ? 'none' : 'block';
}
/* Install chooser, rendered for THIS device (detectDevice):
   Android phone/tablet — web app vs full app APK; Android TV — full
   app emphasized (TVs can't really install web apps; sideload the
   APK), web option de-emphasized; Windows/Mac/Linux — web app vs
   desktop app (coming soon / in testing, disabled, no download
   link until real binaries are hosted). iPhone/iPad keep the
   existing Share/Siri flow and never see the chooser. */
function chooserOption({ id, tag, title, bullets, cta, href, dim, disabled }) {
  const el = document.createElement(href ? 'a' : 'button');
  el.className = 'chooser-option' + (dim ? ' dim' : '');
  if (id) el.id = id;
  if (href) { el.href = href; el.setAttribute('download', ''); }
  else el.type = 'button';
  if (disabled) {
    el.disabled = true;
    el.setAttribute('aria-disabled', 'true');
  }
  const add = (cls, text) => {
    const n = document.createElement('span');
    n.className = cls; n.textContent = text; el.appendChild(n);
  };
  if (tag) add('o-tag', tag);
  add('o-title', title);
  const ul = document.createElement('ul');
  for (const b of bullets) {
    const li = document.createElement('li');
    li.textContent = b; ul.appendChild(li);
  }
  el.appendChild(ul);
  add('o-cta', cta);
  return el;
}
function renderInstallChooser() {
  const d = detectDevice();
  const lede = $('#chooserLede'), opts = $('#chooserOptions'),
        note = $('#chooserNote');
  opts.innerHTML = '';
  $('#chooserPrivacy').textContent = VOICE_PRIVACY_TEXT;
  const webOption = dim => chooserOption({
    id: 'chooserWebBtn', dim,
    tag: dim ? 'Limited on TV' : 'Quick & simple',
    title: 'Install web app',
    bullets: dim
      ? ['Most TV browsers cannot install web apps',
         'This mostly just opens Atlas in the TV browser']
      : ['Same features as Atlas in your browser',
         'Installs instantly — no download file',
         'Updates automatically'],
    cta: 'Install web app'
  });
  if (d.os === 'android') {
    const tv = d.kind === 'android-tv';
    lede.textContent = tv
      ? 'On Android TV the full app is the real install — TVs usually ' +
        'cannot install web apps:'
      : 'Two ways to install Atlas on your ' + d.label +
        ' — pick the one you want:';
    const full = chooserOption({
      id: 'chooserApkLink', href: 'atlas.apk',
      tag: tv ? 'Recommended for TV' : 'Most powerful',
      title: 'Install full app',
      bullets: [
        tv ? 'The real TV install — no web-app install needed'
           : "Can be your " + (d.form === 'tablet' ? "tablet's" : "phone's") +
             ' default assistant',
        '“Hey Atlas” wake word anywhere — even with the screen locked',
        'Open apps by voice',
        'Message features coming soon'
      ],
      cta: 'Download full app (APK)'
    });
    if (tv) { opts.append(full, webOption(true)); }
    else { opts.append(webOption(false), full); }
    note.textContent = tv
      ? 'The full app downloads as an APK file. Open it with your TV ' +
        'file manager to sideload it, allowing installs from that app ' +
        'if your TV asks.'
      : 'The full app downloads as an APK file. Android may ask you ' +
        'to allow installing from your browser the first time.';
  } else if (isDesktopOS(d)) {
    lede.textContent = 'Two ways to install Atlas on ' + d.label +
      ' — pick the one you want:';
    opts.append(webOption(false), chooserOption({
      id: 'chooserDesktopLink', disabled: true, dim: true,
      tag: 'Coming soon — in testing',
      title: 'Desktop app',
      bullets: [
        'Choose always listening for “Hey Atlas”, or only while the app is open',
        'Lives in the background / system tray, ready when you are',
        'Wake Atlas by voice without keeping a browser tab open'
      ],
      cta: 'Coming soon — not available to download yet'
    }));
    note.textContent = 'The desktop app for ' + d.label + ' is still ' +
      'in testing, so there is no download yet. The web app is ' +
      'available now, needs no download file, and updates automatically.';
  } else {
    lede.textContent = 'Install Atlas as a web app on ' + d.label + ':';
    opts.append(webOption(false));
    note.textContent = 'The web app installs instantly and updates automatically.';
  }
}
function openInstallChooser() {
  renderInstallChooser();
  $('#installChooser').hidden = false;
}
function closeInstallChooser() {
  const c = $('#installChooser');
  if (c) c.hidden = true;
}
function showInstallSteps() {
  const steps = $('#installSteps');
  const d = detectDevice();
  steps.textContent = d.os === 'ios'
    ? 'On iPhone/iPad: tap the Share button in Safari, then tap \u201cAdd to Home Screen\u201d, then \u201cAdd\u201d.'
    : d.kind === 'android-tv'
    ? 'Most TV browsers cannot install web apps \u2014 download the full app (APK) from the install options instead and sideload it with your TV file manager.'
    : isDesktopOS(d)
    ? 'In Chrome or Edge on ' + d.label + ': click the install icon at the right end of the address bar, or open the browser menu and choose \u201cInstall Atlas AI\u201d / \u201cApps \u2192 Install this site as an app\u201d.'
    : 'In Chrome: tap the \u22ee menu (top right), then tap \u201cInstall app\u201d \u2014 or \u201cAdd to Home screen\u201d if that is what it shows.';
  steps.hidden = false;
}
/* Entry point for the pill, chat reminders, and sidebar button.
   Android + desktop OS: per-device chooser first. iPhone/iPad and
   anything else: the existing web install flow, unchanged. Inside
   the native/desktop app there is nothing to install. */
function runInstallFlow() {
  if (isNativeApp() || isDesktopShell()) return;
  const d = detectDevice();
  if (!atlasInstalled() && (d.os === 'android' || isDesktopOS(d))) {
    openInstallChooser(); return;
  }
  return runWebInstallFlow();
}
async function runWebInstallFlow() {
  if (!installPrompt) { showInstallSteps(); return; }
  const promptEvent = installPrompt;
  installPrompt = null; /* a captured prompt can only be used once */
  try {
    promptEvent.prompt();
    const choice = await promptEvent.userChoice;
    if (choice && choice.outcome === 'accepted') {
      /* appinstalled will confirm; stop asking meanwhile */
      installSuppressedThisVisit = true;
      $('#installBtn').style.display = 'none';
      refreshInstallUI();
      return;
    }
  } catch (e) { /* fall through to manual steps */ }
  /* Declined or prompt unavailable/throttled: show the manual way.
     The pill and chat reminders keep asking until installed. */
  showInstallSteps();
  refreshInstallUI();
}
function installMsgCount() {
  try { return parseInt(localStorage.getItem(INSTALL_MSG_COUNT_KEY), 10) || 0; }
  catch (e) { return 0; }
}
/* Called from send() for each user message. Returns the new count
   when eligible (phone + not installed), else 0. */
function noteInstallNagMessage() {
  if (!installNagEligible()) return 0;
  const n = installMsgCount() + 1;
  try { localStorage.setItem(INSTALL_MSG_COUNT_KEY, String(n)); } catch (e) {}
  return n;
}
async function maybeInstallReminder(chat) {
  if (!installNagEligible()) return null;
  const msg = { role: 'system', kind: 'install-reminder',
    text: 'Quick reminder: install Atlas as an app and it opens full ' +
          'screen from your home screen, one tap away.' };
  pushMessage(chat, msg);
  if (chat.id === chatState.activeId) await renderMessage(msg);
  return msg;
}
window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault(); installPrompt = e;
  if (!atlasInstalled() && !isDesktopShell())
    $('#installBtn').style.display = 'block';
  refreshInstallUI();
});
window.addEventListener('appinstalled', () => {
  installPrompt = null;
  try {
    localStorage.setItem(INSTALLED_KEY, '1');
    localStorage.removeItem(INSTALL_MSG_COUNT_KEY);
  } catch (e) {}
  $('#installBtn').style.display = 'none';
  refreshInstallUI();
});
$('#installBtn').addEventListener('click', runInstallFlow);
$('#installPill').addEventListener('click', runInstallFlow);
$('#chooserOptions').addEventListener('click', e => {
  const opt = e.target.closest('.chooser-option');
  if (!opt) return;
  closeInstallChooser();
  /* Download links (APK / desktop app): let the download happen,
     just dismiss the sheet. Web-app button: run the PWA flow. */
  if (opt.id === 'chooserWebBtn') runWebInstallFlow();
});
$('#chooserClose').addEventListener('click', closeInstallChooser);
$('#installChooser').addEventListener('click', e => {
  if (e.target === e.currentTarget) closeInstallChooser(); /* backdrop tap */
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') closeInstallChooser();
});
window.addEventListener('resize', refreshInstallUI);
try {
  window.matchMedia('(display-mode: standalone)')
    .addEventListener('change', refreshInstallUI);
} catch (e) {}
refreshInstallUI();
if ('serviceWorker' in navigator)
  navigator.serviceWorker.register('sw.js').catch(() => {});

/* ---------- init ---------- */
paintModelPicker();
/* The native app's assistant invocation opens Atlas with #live in the
   URL — jump straight into the Live overlay, once, on load. */
let liveHashHandled = false;
function maybeOpenLiveFromHash() {
  if (liveHashHandled) return false;
  try {
    if (window.location.hash !== '#live') return false;
  } catch (e) { return false; }
  liveHashHandled = true;
  openLive();
  return true;
}
maybeShowListenChoice();
maybeOpenLiveFromHash();
dataReady.then(async () => {
  await renderMessages();
  showView('chat');
});

/* test hook */
window.__atlas = {
  answer, profile: () => profile, ready: dataReady,
  chats: () => chatState, newSideChat, switchChat, deleteChat,
  send, generateImage, imageGenPrompt,
  MODELS, currentModel, setModel, freeModelAnswer, paintModelPicker,
  openLive, closeLive, liveState: () => live.state, live,
  cleanForSpeech, pickBestVoice, speakText, stopSpeaking,
  deleteMessage, copyMessage, rollbackLearning,
  listFiles: () => fileStore.list(),
  webLookup, consensusAnswer, extractTopic, loadDictionary,
  availableModels, smartestModelId, resolveDefaultModelId,
  geminiAnswer, IMAGE_MODELS, currentImageModel, renderSettings,
  setGeminiKey, hasGeminiKey: () => !!getGeminiKey(), isBargeIn,
  kbCount: () => KB.length, dictCount: () => Object.keys(DICT).length || DICT_COUNT,
  saveFileRecord, recentTopics, exportData, importData, showView,
  atlasInstalled, isPhoneLike, installMsgCount, refreshInstallUI,
  isAndroid, isIOS, isNativeApp, runInstallFlow, runWebInstallFlow,
  openInstallChooser, closeInstallChooser, maybeOpenLiveFromHash,
  detectDevice, isDesktopShell, VOICE_PRIVACY_TEXT,
  listeningMode, setListeningMode, maybeShowListenChoice,
  startWakeListening, stopWakeListening, wakeListeningActive
};
