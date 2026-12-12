# Atlas AI

Atlas is a free, open-source AI assistant that runs in your browser — and as an
installable web app or a full Android app. It has its own built-in brain that
works offline, can use a free online model, or your own free Gemini API key.
No account, no tracking: your chats, notes, and learned facts stay on your
device.

**Try it live:**

- Cloudflare: https://atlas-ai-1-1.pages.dev/
- GitHub Pages: https://alphamonkey353644253.github.io/atlas-ai-1-1/
- Netlify (original): https://atlas-ai-1-1.netlify.app/

## Features

- **Chat with side chats** — main chat plus side chats, per-chat history,
  copy/delete messages, export/import your data as JSON.
- **Built-in brain (offline)** — a knowledge base of 1,100+ topics, a
  12,000-word dictionary, math (percent, conversions, sequences, algebra…),
  reasoning helpers, and learning: teach Atlas facts and it remembers them.
- **Free online model** — GPT-6 Luna via the Pollinations free API
  (rate-limited, ~1 reply/45 s), with automatic fallback to the built-in brain.
- **Bring your own Gemini key** — paste a free Google AI Studio key in
  Settings and Atlas uses Gemini Flash, including photo understanding. Your
  key is stored only on your device and never included in exports.
- **Voice** — mic input, spoken replies, and Atlas Live: a full-screen
  hands-free voice mode with barge-in ("stop", "wait", "hey Atlas").
- **"Hey Atlas" wake word** (Android full app) — real on-device keyword
  spotting: a tiny neural network listens for just that phrase, audio never
  leaves the phone until it triggers. Off by default, explicit opt-in.
- **Device commands** (Android full app) — open apps, open settings screens,
  take notes, and send messages through your default messaging app — always
  showing the exact recipient and final text for your confirmation first.
- **Images** — generate images (free Pollinations/Sana) and understand photos
  (on-device labeling + OCR, or Gemini vision with your key).
- **Files** — uploads and Atlas-created code/image files, stored locally.
- **Feed** — recent topics, news headlines, and project ideas.
- **Installable everywhere** — PWA install on phone/tablet/desktop, Android
  APK (`atlas.apk` in this repo) with default-assistant support and
  update-check on launch, Siri Shortcut steps for iPhone.

## How it works

Atlas is a static site — plain HTML/CSS/JavaScript, no build step, no server
of its own.

- `index.html` + `app.js` — the whole app.
- `kb.json` — the built-in knowledge base.
- `dictionary.json` — the lazy-loaded dictionary.
- `manifest.webmanifest` + `sw.js` + icons — PWA install/offline support.
- `atlas.apk` + `version.json` — Android full app and its update checker.
- `test/` — benchmark and test suites (see below).

**Answer chain:** built-in brain → dictionary → math → web lookup (Wikipedia
and other open sources, scored by cross-source agreement) → honest "I don't
know yet" plus the closest related info. Atlas never fabricates a fact to
look smart.

**Unknown-question log:** every question Atlas can't answer is saved locally
(Settings → "Questions Atlas couldn't answer"). Export it, and those topics
become knowledge in the next update. This is how Atlas grows: an improvement
loop benchmarks the real brain, patches the failure classes, re-tests, and
ships — repeat until it plateaus.

**Privacy:** Atlas does not save or share your voice data. Audio is only used
to interpret your request; your device/browser speech-recognition service
processes it to turn it into text, and Atlas itself stores nothing. Chats and
learning live in your browser's local storage.

## Run / fork / deploy your own

1. Fork this repo (or download it).
2. Serve the root folder with any static host — GitHub Pages, Cloudflare
   Pages, Netlify — or locally:
   `python3 -m http.server 8000` then open `http://localhost:8000/`.
3. That's it. No build, no dependencies, no API keys required. The free
   model, image generation, and web lookup work out of the box (rate limits
   apply); Gemini is optional bring-your-own-key.

The Android app is a WebView shell around the site plus native wake word,
assistant, and device-command bridges. `atlas.apk` here is ready to sideload;
it checks `version.json` on launch for updates.

## Tests

`test/benchmark_atlas.js` runs 250 cases against the real built-in brain
(facts, math, reasoning, dictionary, typos, unknown-honesty, learning,
commands) across tuning, held-out, and fresh-breadth sets. The suites in
`test/` cover the UI and features. GitHub Actions runs everything on every
push and fails if any benchmark set drops below 95%.

## Contributing

The most valuable contribution is knowledge: if Atlas couldn't answer
something, export your unknown-questions list from Settings and open an issue
with it — answered unknowns get folded into `kb.json`. Code contributions:
keep the no-build-step, works-offline, honest-unknown rules, and make sure
the benchmark and suites pass twice.

## Honest limits

- The built-in brain is matching + knowledge + inference, **not a large
  language model**. Open-ended reasoning and nuanced writing need the free
  model or Gemini.
- 100% answer coverage is impossible — infinite questions, future events,
  personal unknowns. Atlas aims to always respond usefully and admit what it
  doesn't know.
- Free services (Pollinations text/images) are rate-limited and can change.
- Wake word and device commands need the Android full app; a website can't
  be your default assistant, and iPhone can't replace Siri.

## Attribution & third-party licenses

Atlas's own code is MIT (see `LICENSE`). Third-party pieces keep their own
licenses:

- **openWakeWord** — wake-word pipeline/models. The framework is Apache 2.0;
  pre-trained wake-word models are **non-commercial use only** — if you fork
  Atlas for commercial use, train your own wake-word model.
- **Princeton WordNet** — dictionary definitions derive from WordNet 3.1
  glosses (WordNet license, free with attribution).
- **Pollinations** — free text model (GPT-6 Luna) and image generation
  (Sana) APIs; subject to their terms and rate limits.
- **TensorFlow.js + MobileNet** and **Tesseract.js** — on-device photo
  labeling and OCR, loaded from CDN (Apache 2.0).
- **Wikipedia / Simple Wikipedia / Wikidata / Wiktionary / DuckDuckGo /
  Free Dictionary API / Open Library** — web-lookup sources; content under
  their respective licenses (mostly CC BY-SA).

Made by Charlie. Fork it, learn from it, make your own Atlas.
