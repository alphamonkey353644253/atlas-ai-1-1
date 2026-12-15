'use strict';
/* Atlas Library (Wave 3) — pure local helpers, no deps, no network, no secrets.
   Browser: window.AtlasLibrary. Node: module.exports.
   Safety rails baked in: people in photos are NEVER identified by face
   (Atlas only asks the user who they are and stores the user's own labels),
   clipboard codes are confirm-first and never auto-submitted, line* voice
   files are never deletable, and archive suggestions never touch
   banking/email/communication/Play Store/system apps. */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.AtlasLibrary = api;
})(typeof window !== 'undefined' ? window : null, function () {
  const DAY = 86400000;
  let seq = 0;
  const uid = (p, opts) => (opts && opts.id) || (p + '-' + (++seq).toString(36) + '-' + Date.now().toString(36));
  const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, Number(n) || 0));
  const norm = s => String(s == null ? '' : s).trim().toLowerCase().replace(/\s+/g, ' ');
  const clone = o => JSON.parse(JSON.stringify(o == null ? null : o));
  const basename = p => String(p || '').split(/[\\/]/).pop() || '';

  /* ---------------- subjects / auto-folder ---------------- */
  const SUBJECT_KEYWORDS = {
    history: ['history', 'civil war', 'ancient', 'rome', 'egypt', 'president', 'war', 'century', 'empire', 'revolution'],
    math: ['math', 'algebra', 'geometry', 'fraction', 'equation', 'multiply', 'division', 'triangle', 'angle', 'graph'],
    science: ['science', 'chemistry', 'biology', 'physics', 'atom', 'cell', 'experiment', 'planet', 'energy', 'element'],
    english: ['english', 'essay', 'grammar', 'poem', 'poetry', 'novel', 'paragraph', 'vocabulary', 'reading'],
    geography: ['geography', 'map', 'continent', 'capital city', 'river', 'mountain', 'country', 'ocean'],
    coding: ['code', 'coding', 'python', 'javascript', 'program', 'computer', 'robot', 'arduino'],
    music: ['music', 'song', 'piano', 'guitar', 'melody', 'rhythm', 'chord'],
    sketch: ['sketch', 'drawing', 'doodle', 'draw', 'art', 'painting', 'comic'],
  };
  const SUBJECTS = Object.keys(SUBJECT_KEYWORDS).concat(['other']);
  function classifySubject(input) {
    const text = norm(typeof input === 'string' ? input
      : [input && input.title, input && input.text, ((input && input.tags) || []).join(' ')].join(' '));
    let best = 'other', bestScore = 0; const scores = {};
    for (const [subject, words] of Object.entries(SUBJECT_KEYWORDS)) {
      scores[subject] = words.reduce((n, w) => n + (text.includes(w) ? 1 : 0), 0);
      if (scores[subject] > bestScore) { best = subject; bestScore = scores[subject]; }
    }
    return { subject: best, score: bestScore, scores,
      folder: 'Library/' + best[0].toUpperCase() + best.slice(1) };
  }
  const autoFolder = input => classifySubject(input).folder;

  /* ---------------- document vs sketch ---------------- */
  function classifyDocumentVsSketch(input) {
    input = input || {};
    const mime = norm(input.mime || input.type || '');
    const title = norm(input.title || ''), text = String(input.text || '');
    const reasons = [];
    if (mime.startsWith('audio/') || /\.(mp3|wav|m4a|ogg)$/.test(title)) return { kind: 'audio', confidence: 0.95, reasons: ['audio type'] };
    if (/\.(pdf|docx?|txt|md)$/.test(title) || mime.includes('pdf') || mime.startsWith('text/'))
      return { kind: 'document', confidence: 0.9, reasons: ['document type'] };
    let doc = 0, sketch = 0;
    const words = input.wordCount != null ? input.wordCount : (text ? text.split(/\s+/).filter(Boolean).length : 0);
    if (words >= 40) { doc += 2; reasons.push(words + ' words of text'); }
    else if (words > 0 && words < 10) { sketch += 1; reasons.push('very little text'); }
    if ((input.strokeCount || 0) >= 20) { sketch += 2; reasons.push(input.strokeCount + ' pen strokes'); }
    if (input.hasHandwriting) { sketch += 1; reasons.push('handwriting strokes'); }
    if (input.hasPrintedText) { doc += 2; reasons.push('printed text detected'); }
    if (/sketch|doodle|drawing|draw/.test(title)) { sketch += 2; reasons.push('title says sketch/drawing'); }
    if (/homework|worksheet|essay|notes|report/.test(title)) { doc += 1; reasons.push('title sounds like schoolwork'); }
    if (mime.startsWith('image/') && doc === 0 && sketch === 0)
      return { kind: 'photo', confidence: 0.6, reasons: ['image with no text/stroke signals'] };
    const kind = sketch > doc ? 'sketch' : 'document';
    const total = doc + sketch;
    return { kind, confidence: total ? Math.round(100 * Math.max(doc, sketch) / total) / 100 : 0.5, reasons };
  }

  /* ---------------- library item model ---------------- */
  const KINDS = ['document', 'sketch', 'photo', 'audio', 'note', 'other'];
  function createLibraryItem(input, opts) {
    input = typeof input === 'string' ? { title: input } : (input || {});
    const cls = classifyDocumentVsSketch(input);
    const kind = KINDS.includes(input.kind) ? input.kind : cls.kind;
    const subj = input.subject && SUBJECTS.includes(input.subject)
      ? { subject: input.subject, folder: 'Library/' + input.subject[0].toUpperCase() + input.subject.slice(1) }
      : classifySubject(input);
    // A sketch with no subject signal belongs with sketches, not "Other".
    const folder = kind === 'sketch' && subj.subject === 'other' ? 'Library/Sketch' : subj.folder;
    const subject = kind === 'sketch' && subj.subject === 'other' ? 'sketch' : subj.subject;
    return { id: uid('lib', opts), title: String(input.title || 'Untitled').trim(), kind, subject, folder,
      tags: (input.tags || []).map(String), text: String(input.text || ''),
      people: clone(input.people || []), // user-provided labels only, never face ID
      rating: input.rating || null, sizeBytes: Number(input.sizeBytes) || 0,
      path: input.path || null, createdAt: (opts && opts.now) || input.createdAt || Date.now() };
  }
  function addToLibrary(library, item) {
    const list = (library || []).slice();
    if (list.some(i => i.id === item.id)) return list;
    list.push(item); return list;
  }
  function searchLibrary(library, query) {
    const q = norm(query);
    if (!q) return (library || []).slice();
    return (library || []).filter(i => norm([i.title, i.subject, i.kind, (i.tags || []).join(' '), i.text].join(' ')).includes(q));
  }
  function groupByFolder(library) {
    const out = {};
    for (const i of library || []) (out[i.folder] = out[i.folder] || []).push(i);
    return out;
  }

  /* ---------------- homework / sticky checklist ---------------- */
  function createSticky(text, opts) {
    return { id: uid('sticky', opts), kind: 'sticky', text: String(text || ''), done: false,
      color: (opts && opts.color) || 'yellow', createdAt: (opts && opts.now) || Date.now() };
  }
  function homeworkStickyChecklist(text) {
    const items = [];
    for (const raw of String(text || '').split(/\n+/)) {
      const line = raw.replace(/^[-*•\s]+/, '').replace(/^\[\s?[x ]?\]\s*/i, '').trim();
      if (!line) continue;
      const m = line.match(/^([A-Za-z][A-Za-z ]{1,24}):\s*(.+)$/);
      items.push({ id: 'sticky-' + (items.length + 1), subject: m ? m[1].trim() : 'General',
        text: m ? m[2].trim() : line, done: /^\[x\]/i.test(raw.trim()), color: 'yellow' });
    }
    return stickyProgress({ items });
  }
  function stickyProgress(checklist) {
    const items = (checklist && checklist.items) || [];
    const done = items.filter(i => i.done).length;
    return { items, total: items.length, done,
      percent: items.length ? Math.round(100 * done / items.length) : 0,
      allDone: items.length > 0 && done === items.length };
  }
  function toggleSticky(checklist, id) {
    return stickyProgress({ items: ((checklist && checklist.items) || [])
      .map(i => i.id === id ? Object.assign({}, i, { done: !i.done }) : i) });
  }

  /* ---------------- people in photo: ask-who, NEVER facial ID ---------------- */
  function peopleInPhotoFlow(item, detectedCount) {
    const count = detectedCount != null ? detectedCount : ((item && item.people) || []).length;
    if (!count) return { step: 'done', prompt: null, people: clone((item && item.people) || []),
      neverFacialId: true, canIdentifyFaces: false };
    return { step: 'ask-who', count,
      prompt: 'I can see ' + count + (count === 1 ? ' person' : ' people') +
        ' in this photo. I don\'t identify faces — who is in it? You can also skip.',
      options: ['Tell Atlas who', 'Skip'], neverFacialId: true, canIdentifyFaces: false };
  }
  function answerPeopleInPhoto(item, names) {
    // Stores ONLY names the user typed, tagged as user-provided.
    const people = (Array.isArray(names) ? names : [names]).map(n => String(n).trim()).filter(Boolean)
      .map(name => ({ name, source: 'user-provided' }));
    return Object.assign({}, item, { people });
  }
  const skipPeopleInPhoto = item => Object.assign({}, item, { people: clone((item && item.people) || []), peopleSkipped: true });

  /* ---------------- rating: desk / drawing ---------------- */
  function scoreFrom(metrics, weights) {
    let total = 0, wsum = 0; const parts = {};
    for (const [k, w] of Object.entries(weights)) {
      const v = clamp(metrics && metrics[k], 0, 10); // metrics are 0..10
      parts[k] = v; total += v * w; wsum += w;
    }
    return { score: Math.round(10 * total / wsum), parts }; // 0..100
  }
  const gradeFor = s => s >= 90 ? 'A' : s >= 80 ? 'B' : s >= 70 ? 'C' : s >= 60 ? 'D' : 'keep practicing';
  function rateDesk(metrics) {
    const { score, parts } = scoreFrom(metrics, { organization: 3, clearSpace: 3, lighting: 2, clutterFree: 2 });
    const tips = [];
    if (parts.clutterFree < 6) tips.push('Clear the clutter — a tidy desk makes homework easier to start.');
    if (parts.clearSpace < 6) tips.push('Make a clear space in the middle for your notebook.');
    if (parts.lighting < 6) tips.push('Add a lamp or move closer to a window.');
    if (parts.organization < 6) tips.push('Give pencils/books one home spot so they stop wandering.');
    if (!tips.length) tips.push('Nice setup — keep it like this!');
    return { kind: 'desk', score, grade: gradeFor(score), parts, feedback: tips.join(' '), tips };
  }
  function rateDrawing(metrics) {
    const { score, parts } = scoreFrom(metrics,
      { lineConfidence: 2, proportion: 2, shading: 2, detail: 2, composition: 2 });
    const tips = [];
    if (parts.lineConfidence < 6) tips.push('Try longer, braver lines instead of short scratchy ones.');
    if (parts.proportion < 6) tips.push('Check sizes against each other — heads vs bodies, doors vs people.');
    if (parts.shading < 6) tips.push('Pick one light direction and shade the opposite sides.');
    if (parts.detail < 6) tips.push('Add small details: textures, background, facial expression.');
    if (parts.composition < 6) tips.push('Move the main subject off-center and fill the empty corners.');
    if (!tips.length) tips.push('Strong drawing — sign it and date it!');
    return { kind: 'drawing', score, grade: gradeFor(score), parts, feedback: tips.join(' '), tips };
  }

  /* ---------------- photo edit ops (descriptors / params only) ---------------- */
  const PHOTO_FILTERS = ['none', 'bw', 'sepia', 'vivid', 'warm', 'cool', 'invert'];
  function photoEditOp(op, params) {
    params = params || {};
    switch (op) {
      case 'crop': {
        const c = { x: clamp(params.x, 0, 1), y: clamp(params.y, 0, 1),
          width: clamp(params.width == null ? 1 : params.width, 0.01, 1),
          height: clamp(params.height == null ? 1 : params.height, 0.01, 1) };
        if (c.x + c.width > 1) c.width = 1 - c.x;
        if (c.y + c.height > 1) c.height = 1 - c.y;
        return { op, params: c, ok: true };
      }
      case 'filter':
        return PHOTO_FILTERS.includes(params.name)
          ? { op, params: { name: params.name, strength: clamp(params.strength == null ? 1 : params.strength, 0, 1) }, ok: true }
          : { op, ok: false, error: 'Unknown filter. Try: ' + PHOTO_FILTERS.join(', ') };
      case 'annotate':
        return params.text ? { op, params: { text: String(params.text),
          x: clamp(params.x, 0, 1), y: clamp(params.y, 0, 1), color: params.color || '#ffffff' }, ok: true }
          : { op, ok: false, error: 'Annotation needs text.' };
      case 'rotate': return { op, params: { degrees: ((Number(params.degrees) || 0) % 360 + 360) % 360 }, ok: true };
      case 'adjust': return { op, params: { brightness: clamp(params.brightness, -1, 1),
        contrast: clamp(params.contrast, -1, 1), saturation: clamp(params.saturation, -1, 1) }, ok: true };
      default: return { op, ok: false, error: 'Unknown photo op: ' + op };
    }
  }
  function photoEditPlan(ops) {
    const plan = (ops || []).map(o => photoEditOp(o.op, o.params));
    return { ops: plan, ok: plan.every(o => o.ok), errors: plan.filter(o => !o.ok).map(o => o.error) };
  }

  /* ---------------- audio edit ops (descriptors; voice = clone-lite) ---------------- */
  const AUDIO_EFFECTS = ['echo', 'reverb', 'pitch', 'speed', 'reverse', 'normalize', 'robot', 'chipmunk', 'deep'];
  function audioEditOp(op, params) {
    params = params || {};
    if (op === 'trim') {
      const start = Math.max(0, Number(params.startSec) || 0);
      const end = params.endSec == null ? null : Math.max(start, Number(params.endSec) || 0);
      if (end != null && end <= start) return { op, ok: false, error: 'Trim end must be after start.' };
      return { op, params: { startSec: start, endSec: end }, ok: true };
    }
    if (op === 'effect' || op === 'voice-clip') {
      const name = params.name || params.effect;
      if (!AUDIO_EFFECTS.includes(name)) return { op, ok: false, error: 'Unknown effect. Try: ' + AUDIO_EFFECTS.join(', ') };
      const out = { op, ok: true, params: { name, amount: clamp(params.amount == null ? 0.5 : params.amount, 0, 1) } };
      if (op === 'voice-clip') { // fun effects on your own clip — NOT voice cloning
        out.label = 'clone-lite (fun effect on your own voice clip, not a voice clone)';
        out.isVoiceClone = false;
      }
      return out;
    }
    if (op === 'volume') return { op, params: { gainDb: clamp(params.gainDb, -24, 24) }, ok: true };
    return { op, ok: false, error: 'Unknown audio op: ' + op };
  }
  function audioEditPlan(ops) {
    const plan = (ops || []).map(o => audioEditOp(o.op, o.params));
    return { ops: plan, ok: plan.every(o => o.ok), errors: plan.filter(o => !o.ok).map(o => o.error) };
  }

  /* ---------------- QR / barcode payloads ---------------- */
  function parseQrPayload(text) {
    const s = String(text || '').trim();
    if (!s) return { type: 'empty', raw: s };
    let m;
    if (/^https?:\/\//i.test(s)) return { type: 'url', url: s, raw: s, askBeforeOpening: true };
    if ((m = s.match(/^WIFI:(.*)$/i))) {
      const fields = {};
      for (const part of m[1].split(';')) { const i = part.indexOf(':'); if (i > 0) fields[part.slice(0, i).toUpperCase()] = part.slice(i + 1); }
      return { type: 'wifi', ssid: fields.S || '', security: fields.T || 'open',
        hasPassword: !!fields.P, askBeforeJoining: true, raw: 'WIFI:…(password hidden)' };
    }
    if ((m = s.match(/^tel:(.+)$/i))) return { type: 'phone', number: m[1], raw: s, askBeforeCalling: true };
    if ((m = s.match(/^mailto:([^?]+)(?:\?(.*))?$/i))) return { type: 'email', address: m[1], raw: s };
    if ((m = s.match(/^smsto:([^:]+):?(.*)$/i))) return { type: 'sms', number: m[1], message: m[2] || '', raw: s, askBeforeSending: true };
    if ((m = s.match(/^geo:(-?[\d.]+),(-?[\d.]+)/i))) return { type: 'geo', lat: parseFloat(m[1]), lng: parseFloat(m[2]), raw: s };
    if (/^\d{8,14}$/.test(s)) return Object.assign({ type: 'barcode' }, parseBarcode(s), { raw: s });
    return { type: 'text', text: s, raw: s };
  }
  function parseBarcode(code) {
    const digits = String(code || '').replace(/[\s-]/g, '');
    if (!/^\d+$/.test(digits)) return { format: 'unknown', valid: false, code: digits };
    const formats = { 8: 'EAN-8', 12: 'UPC-A', 13: 'EAN-13', 14: 'GTIN-14' };
    const format = formats[digits.length] || 'numeric';
    if (!formats[digits.length]) return { format, valid: false, code: digits };
    // EAN/UPC check digit: weights alternate 3,1 from the right (excluding check).
    let sum = 0;
    for (let i = digits.length - 2, w = 3; i >= 0; i--, w = w === 3 ? 1 : 3) sum += (+digits[i]) * w;
    const check = (10 - (sum % 10)) % 10;
    return { format, code: digits, valid: check === +digits[digits.length - 1],
      isBook: digits.startsWith('978') || digits.startsWith('979') };
  }

  /* ---------------- clipboard OTP: confirm-first, never auto-submit ---------------- */
  function clipboardOtpHelper(text, opts) {
    opts = opts || {};
    const m = String(text || '').match(/(?<!\d)(\d{4,8})(?!\d)/);
    if (!m) return { found: false, action: 'none', autoSubmit: false, neverAutoSubmit: true };
    const code = m[1];
    if (!opts.confirmed) return { found: true, action: 'ask-confirm', autoSubmit: false, neverAutoSubmit: true,
      masked: '•'.repeat(code.length - 2) + code.slice(-2), length: code.length,
      prompt: 'Found a ' + code.length + '-digit code on your clipboard. Paste it? Atlas never submits codes for you.' };
    return { found: true, action: 'ready-to-paste', code, autoSubmit: false, neverAutoSubmit: true,
      prompt: 'Ready — you paste it and press submit yourself.' };
  }

  /* ---------------- storage rules ---------------- */
  const isProtectedLineFile = pathOrName => /^line/i.test(basename(pathOrName && pathOrName.path || pathOrName));
  function canDeleteFile(file) {
    const name = basename(file && file.path || file);
    if (isProtectedLineFile(file))
      return { allowed: false, protected: true, name,
        reason: '"' + name + '" is a protected line* voice file — never delete these.' };
    return { allowed: true, protected: false, name, reason: 'Not protected.' };
  }
  const NEVER_ARCHIVE = ['banking', 'email', 'communication', 'play store', 'system'];
  const NEVER_ARCHIVE_HINTS = ['bank', 'gmail', 'outlook', 'mail', 'messages', 'whatsapp', 'messenger',
    'play store', 'settings', 'phone', 'camera', 'photos'];
  function archiveCandidates(apps, now, opts) {
    now = now == null ? Date.now() : now;
    const max = opts && opts.max != null ? opts.max : 15;
    const eligible = [], excluded = [];
    for (const app of apps || []) {
      const category = norm(app.category || ''), name = norm(app.name || '');
      const lastUsed = app.lastUsedAt != null ? app.lastUsedAt : (app.lastUsedDaysAgo != null ? now - app.lastUsedDaysAgo * DAY : null);
      const unusedDays = lastUsed == null ? null : Math.floor((now - lastUsed) / DAY);
      if (NEVER_ARCHIVE.includes(category) || NEVER_ARCHIVE_HINTS.some(h => name.includes(h)))
        excluded.push({ app, reason: 'Never archive banking/email/communication/Play Store/system apps.' });
      else if (unusedDays == null || unusedDays <= 365)
        excluded.push({ app, reason: 'Used within the last year.' });
      else eligible.push(Object.assign({}, app, { unusedDays }));
    }
    eligible.sort((a, b) => b.unusedDays - a.unusedDays);
    return { candidates: eligible.slice(0, max), overflow: eligible.slice(max), excluded,
      max, rule: 'Unused > 1 year, max ' + max + ', never banking/email/communication/Play Store/system.' };
  }

  /* ---------------- knows-about-you (editable) + zip export manifest ---------------- */
  function createKnowsAboutYou(entries) {
    return { entries: (entries || []).map(e => typeof e === 'string'
      ? { id: uid('know'), text: e } : { id: e.id || uid('know'), text: String(e.text || '') }) };
  }
  function addKnow(knows, text) {
    return { entries: ((knows && knows.entries) || []).concat([{ id: uid('know'), text: String(text || '') }]) };
  }
  function removeKnow(knows, idOrText) {
    return { entries: ((knows && knows.entries) || []).filter(e => e.id !== idOrText && e.text !== idOrText) };
  }
  function editKnow(knows, id, text) {
    return { entries: ((knows && knows.entries) || []).map(e => e.id === id ? Object.assign({}, e, { text: String(text) }) : e) };
  }
  function zipExportManifest(input) {
    input = input || {};
    const items = input.items || [];
    const knows = input.knowsAboutYou && input.knowsAboutYou.entries ? input.knowsAboutYou
      : createKnowsAboutYou(input.knowsAboutYou || []);
    const files = items.map(i => ({ path: (i.folder || 'Library/Other') + '/' + basename(i.path || i.title || 'untitled'),
      title: i.title, kind: i.kind, subject: i.subject, sizeBytes: Number(i.sizeBytes) || 0,
      protected: isProtectedLineFile(i.path || i.title) }));
    for (const f of input.aiFiles || [])
      files.push({ path: 'AI Files/' + basename(f.path || f.name || f), title: basename(f.path || f.name || f),
        kind: 'ai-file', sizeBytes: Number(f.sizeBytes) || 0, protected: isProtectedLineFile(f.path || f.name || f) });
    files.push({ path: 'AI Files/knows-about-you.json', title: 'knows-about-you.json', kind: 'knows-about-you',
      sizeBytes: JSON.stringify(knows).length, protected: false });
    const folders = {};
    for (const f of files) { const d = f.path.split('/').slice(0, -1).join('/'); (folders[d] = folders[d] || []).push(f.path); }
    return { format: 'atlas-zip-export-1', exportedAt: input.exportedAt || Date.now(),
      folders, files, totalFiles: files.length,
      totalBytes: files.reduce((n, f) => n + f.sizeBytes, 0),
      protectedFiles: files.filter(f => f.protected).map(f => f.path),
      knowsAboutYou: { path: 'AI Files/knows-about-you.json', entries: clone(knows.entries), editable: true } };
  }

  return { DAY, SUBJECTS, SUBJECT_KEYWORDS, KINDS, PHOTO_FILTERS, AUDIO_EFFECTS, NEVER_ARCHIVE,
    classifySubject, autoFolder, classifyDocumentVsSketch, createLibraryItem, addToLibrary,
    searchLibrary, groupByFolder, createSticky, homeworkStickyChecklist, stickyProgress, toggleSticky,
    peopleInPhotoFlow, answerPeopleInPhoto, skipPeopleInPhoto, rateDesk, rateDrawing,
    photoEditOp, photoEditPlan, audioEditOp, audioEditPlan, parseQrPayload, parseBarcode,
    clipboardOtpHelper, isProtectedLineFile, canDeleteFile, archiveCandidates,
    createKnowsAboutYou, addKnow, removeKnow, editKnow, zipExportManifest };
});
