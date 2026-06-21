# 🌿 EcoTrace AI — Smart Carbon Footprint Tracker

> **Challenge 3 Submission** — Design a solution that helps individuals understand, track, and reduce their carbon footprint through simple actions and personalized insights.

![EcoTrace AI](https://img.shields.io/badge/AI--Powered-Groq%20%2B%20Llama-green?style=for-the-badge)
![Tests](https://img.shields.io/badge/Tests-29%20passing-brightgreen?style=for-the-badge)
![Status](https://img.shields.io/badge/Status-Live-brightgreen?style=for-the-badge)

**🔗 Live Demo:** [carbonfootprintscal.netlify.app](https://carbonfootprintscal.netlify.app/)
**💼 LinkedIn Post:** [View on LinkedIn](https://www.linkedin.com/posts/doddannagari-hemateja-2b2332386_carbonfootprint-aiforgood-climateaction-ugcPost-7473738284783792128-jHvg/)
**💻 GitHub:** [reddydhemateja-lgtm/carbon-footprints](https://github.com/reddydhemateja-lgtm/carbon-footprints)

---

## 🚀 What is EcoTrace AI?

EcoTrace AI is an AI-powered personal carbon coach for individuals in India. It helps people **understand** where their emissions come from, **track** their footprint across four life categories, and **reduce** it through a personalised AI-generated action plan.

---

## 📁 Project Structure

```
carbon-footprints/
├── index.html              # Semantic HTML — no inline scripts/handlers
├── netlify.toml             # Netlify build config (functions + routing)
├── assets/
│   ├── style.css             # All styling, including accessibility states and utility classes
│   └── app.js                 # Application logic, calculation engine, AI client
├── netlify/
│   └── functions/
│       └── ai-proxy.js        # Serverless function — keeps the API key server-side
├── tests/
│   ├── calc.test.js          # Unit tests for the calculation engine (zero dependencies)
│   ├── ai-proxy.test.js      # Unit tests for the AI request/response translation logic
│   └── run-all.js            # Runs every test file in one command
├── sample-bill.html          # Sample bill for testing the AI bill scanner
└── README.md
```

The app was deliberately split into separate HTML/CSS/JS files (rather than one large file) so that logic, styling, and markup are independently readable, reviewable, and testable.

---

## ✅ Testing

The carbon-calculation engine is pulled out into a pure function, `computeFootprint()`, with no DOM dependency, and the AI proxy's request/response translation logic is similarly extracted into pure functions, `buildGroqPayload()` and `extractResponseText()`. Neither needs a browser or a live network call to test — both run directly under plain Node.

```bash
node tests/run-all.js        # runs both suites, 29 tests total
node tests/calc.test.js      # calculation engine only (15 tests)
node tests/ai-proxy.test.js  # AI proxy translation logic only (14 tests)
```

**29 tests, all passing**, covering:

- Correctness of each emission category (transport, home, food, shopping)
- Edge cases: zero input, divide-by-zero protection (household size), unknown/garbage enum values
- Non-negative output guarantees, even when reduction bonuses stack up
- Linear scaling checks (e.g. doubling car km doubles transport emissions)
- The `escapeHTML()` security helper, including real XSS payloads (`<script>`, `onerror` attribute injection)
- AI request translation: text vs. vision model selection, system-prompt handling, Anthropic→Groq image format conversion, `max_tokens` capping
- AI response parsing: normal responses, missing/empty/null response shapes (no crashes on malformed API output)

```
==================================================
Running calc.test.js
==================================================

EcoTrace AI — test suite

computeFootprint()
  ✓ returns zero footprint for all-zero, baseline inputs
  ✓ transport scales linearly with car km for a fixed fuel type
  ✓ electric vehicles produce less transport emissions than petrol for same distance
  ✓ solar offset reduces home emissions
  ✓ larger household divides home emissions per person
  ✓ meat-heavy diet produces more food emissions than vegan
  ✓ household of zero does not cause divide-by-zero (clamped to 1)
  ✓ unknown/garbage enum values fall back to sane defaults instead of NaN
  ✓ negative-leaning inputs never push total below zero
  ✓ flights add a fixed per-trip amount to transport
  ✓ total equals the sum of the four category values

escapeHTML() — XSS-prevention helper
  ✓ escapes <script> tags
  ✓ escapes attribute-breaking quotes
  ✓ leaves plain text unchanged in meaning
  ✓ handles non-string input without throwing

15 passed, 0 failed

==================================================
Running ai-proxy.test.js
==================================================

EcoTrace AI — ai-proxy translation tests

buildGroqPayload()
  ✓ plain text message uses the text model
  ✓ a message containing an image part switches to the vision model
  ✓ system prompt is prepended as a system-role message
  ✓ no system prompt means no system message is added
  ✓ Anthropic-style image part is translated to Groq image_url format
  ✓ text parts within a multi-part message pass through unchanged
  ✓ plain string content (no array) passes through unchanged
  ✓ max_tokens is capped at 1024 even if a larger value is requested
  ✓ max_tokens defaults to 400 when not provided
  ✓ a missing image media_type falls back to image/jpeg

extractResponseText()
  ✓ extracts the assistant message text from a normal Groq response
  ✓ returns an empty string (not a crash) when choices is missing
  ✓ returns an empty string when choices is an empty array
  ✓ handles a fully malformed/null response object without throwing

14 passed, 0 failed

==================================================
ALL SUITES PASSED
==================================================
```

---

## 🔒 Security

- **API key never touches the browser** — all AI calls go through a Netlify serverless function (`netlify/functions/ai-proxy.js`) which holds the Groq key as a server-side environment variable. The client only ever talks to our own `/.netlify/functions/ai-proxy` endpoint.
- **Content-Security-Policy** meta tag restricting scripts to same-origin and network calls to same-origin only (the proxy function), blocking inline scripts.
- **No inline event handlers** (`onclick="..."`) anywhere in the HTML — all events are wired via `addEventListener` in `app.js`, which is both a CSP best practice and easier to audit.
- **All AI and user-generated text is rendered with `textContent`, never `innerHTML`** — this prevents stored/reflected XSS from a malicious or unexpected AI response or chat message. The one exception (static, hard-coded markup like the typing-indicator dots) is explicitly commented as such.
- **File upload validation** — the bill scanner checks MIME type against an allow-list and enforces an 8MB size cap before any data leaves the browser.
- **AI response validation** — when the bill scanner parses JSON back from the model, extracted numbers are range-checked before being trusted and written into the form.
- **Server-side guardrails** — the proxy function validates the request shape, caps `max_tokens`, and pins the model name, so it can't be abused as an open relay for arbitrary requests.
- **Basic client-side rate limiting** on AI calls to avoid accidental quota exhaustion from double-clicks or key repeat.
- **Input clamping** — every numeric field is parsed, validated as non-negative, and capped at a sane upper bound before entering the calculation, so malformed input can't produce nonsensical or exploitable output.

---

## ♿ Accessibility

- Semantic landmarks: `<nav>`, `<main>`, `<section>`, proper heading hierarchy (`h1`→`h3`)
- Skip-to-content link for keyboard users
- All interactive controls are real `<button>`/`<input>`/`<select>` elements — none are clickable `<div>`s
- Every form input has an associated `<label for="...">`
- Visible focus outlines (`:focus-visible`) on all interactive elements
- `aria-live` regions announce dynamic events (calculation complete, badge unlocked, bill scanned) to screen readers
- Tab panels use proper `role="tablist"` / `role="tab"` / `aria-selected` semantics
- Chart and icon-only elements have `role="img"` + descriptive `aria-label`, or `aria-hidden="true"` when purely decorative
- Respects `prefers-reduced-motion` and `prefers-contrast` media queries
- Drag-and-drop upload zone is also fully keyboard-operable (`tabindex`, `Enter`/`Space` support)

---

## ⚡ Efficiency

- Numeric input validation is **debounced** (200ms) so heavy work doesn't run on every keystroke
- AI calls use an `AbortController` timeout (15s) so a hung request can't block the UI indefinitely
- **AI insight responses are cached** by a fingerprint of the footprint breakdown — recalculating with unchanged inputs reuses the cached text instead of making another network/API call, and a stale in-flight request is ignored if a newer one supersedes it
- **DOM lookups are cached** (`$()` helper backed by a `Map`) since `calculate()`/render functions call `getElementById` dozens of times per cycle
- **Fonts load non-render-blocking** — the Google Fonts stylesheet is fetched at low priority (`media="print"`) and swapped to `media="all"` once the page is interactive, so first paint doesn't wait on an external font request
- The forecast chart is hand-drawn SVG (no charting library) — zero extra network weight, and the flat target line is built directly rather than mapped from a redundant array
- 30-day plan list items are built with DOM APIs in a single batch rather than repeated `innerHTML` writes
- Emission factors are defined once as named constants (`FACTORS`) instead of scattered magic numbers, so the calculation only does the arithmetic it needs

---

## 🧹 Code Quality

- Logic is separated by concern across three files: markup (`index.html`), presentation (`assets/style.css`), and behaviour (`assets/app.js`) — no inline `<script>` or `<style>` blocks, no inline event handlers
- The calculation engine and the AI proxy's translation logic are both pulled into small, named, pure functions with JSDoc comments explaining intent — not just what the code does, but why (e.g. why DOM lookups are cached, why insight responses are cached, why a request id guards against stale async responses)
- Repeated inline styling in the markup was extracted into a small set of named utility classes (`.u-card-title`, `.u-stat-tile`, `.u-section-wrap`, etc.) in `style.css`, so a visual tweak is a one-line change instead of a find-and-replace across the page
- Emission factors, badge IDs, and week-plan content are defined once as data (constants/arrays) rather than duplicated across functions
- Consistent naming: DOM ids are kebab-case, JS identifiers are camelCase, CSS custom properties follow a `--colorName-shade` convention throughout

---

## ✨ Key Features

### 📸 AI Bill Scanner
Upload a photo of your electricity bill — Llama 4 Scout (vision, via Groq) reads the units consumed and amount automatically.

### 📊 Carbon Calculator
Covers four major emission sources: 🚗 transport (car, flights, public transit, two-wheelers), 🏠 home energy (electricity, LPG, solar offset), 🥗 food & diet (diet type, dairy, waste, local sourcing), 🛍️ shopping (clothes, online orders, electronics, recycling).

### 🤖 AI Coach (Powered by Groq + Llama)
A real-time chat interface that knows your calculated footprint and gives India-specific, personalised advice, running on Groq's LPU inference for near-instant responses.

### ✨ Personalised AI Insights
After calculating, Llama 3.3 70B generates a short, specific analysis identifying your biggest emission source and one actionable tip.

### 🔮 5-Year Forecast Chart
Visual projection comparing your footprint trajectory with no action vs. following the AI plan, against the 2-tonne target.

### 📅 AI-Generated 30-Day Action Plan
A week-by-week action plan with checkboxes that award XP.

### 🏆 Gamification
8 unlockable achievement badges, an XP/level system, and streak tracking.

---

## 🛠️ Tech Stack

| Layer | Technology |
|---|---|
| Frontend | HTML5, CSS3, vanilla JavaScript (ES6+) — no framework, no build step |
| Backend | Netlify Functions (serverless, Node.js) — proxies Groq API calls securely |
| AI | Groq API — Llama 3.3 70B Versatile for chat/insights, Llama 4 Scout (vision) for bill scanning |
| Testing | Node's built-in `assert`-style harness, zero dependencies |
| Deployment | Netlify (static hosting + serverless functions) |
| Fonts | Google Fonts (Inter + Sora) |

---

## 🚀 Running Locally

```bash
git clone https://github.com/reddydhemateja-lgtm/carbon-footprints
cd carbon-footprints
node tests/run-all.js     # run all 29 tests
open index.html            # or double-click the file / use a local static server
```

> AI features (bill scanner, AI coach, AI insights) require the Netlify Functions setup below to work live. Locally without functions running, they'll show a friendly fallback message instead of an error.

---

## ☁️ Deployment & AI Setup (Netlify)

The app calls Groq through a **serverless function** (`netlify/functions/ai-proxy.js`) instead of calling the Groq API directly from the browser. This keeps the real API key on the server, where it can't be read from browser dev tools — calling the API directly from client-side JavaScript would otherwise expose the key to anyone who opens the page.

**One-time setup after deploying to Netlify:**

1. Get a free API key from [console.groq.com](https://console.groq.com/) (no credit card required) — Sign up → API Keys → Create API Key
2. In your Netlify site: **Site configuration → Environment variables → Add a variable**
   - Key: `GROQ_API_KEY`
   - Value: your key (starts with `gsk_...`)
3. Trigger a redeploy (Netlify → Deploys → Trigger deploy) so the function picks up the new variable
4. That's it — the AI Coach, AI Insights, and Bill Scanner will now work live

**Deploying:**
- Drag-and-drop: unzip the project and drag the **contents** (not the outer folder) into [netlify.com/drop](https://app.netlify.com/drop) — `index.html` must end up at the site root, not nested inside a subfolder
- Git-based (recommended, since it also deploys the function automatically): push this repo to GitHub, then in Netlify choose **Add new site → Import an existing project** and connect the repo. Netlify will read `netlify.toml` automatically and deploy both the static site and the function together.

> Drag-and-drop deploys do **not** include serverless functions — if you want the AI features live, use the Git-based deploy method so Netlify builds the `netlify/functions` folder too.

> **Why Groq?** Groq provides free, permanent API access (no credit card, no trial expiry) to open-weight models like Meta's Llama, running on Groq's custom LPU hardware for very low latency. This keeps the app fully functional at zero ongoing cost.

---

## 🌍 Emission Factors Used

| Source | Factor | Reference |
|---|---|---|
| India grid electricity | 0.82 kg CO₂/kWh | CEA India 2023 |
| Petrol car | 0.21 kg CO₂/km | IPCC / MoEFCC |
| Diesel car | 0.17 kg CO₂/km | IPCC |
| Electric vehicle | 0.05 kg CO₂/km | India grid adjusted |
| Domestic flight | ~255 kg CO₂/trip | ICAO average |
| LPG cylinder (14.2 kg) | 26.5 kg CO₂ | PCRA India |
| Bus / metro | 0.089 kg CO₂/km | IPCC |
| Petrol two-wheeler | 0.113 kg CO₂/km | ARAI India |

---

## 📊 India Context

| Metric | Value |
|---|---|
| Average Indian footprint | 4.7 t CO₂/year |
| Global average | 4.8 t CO₂/year |
| Paris Agreement target (2050) | 2.0 t CO₂/year |
| Reducible by lifestyle changes | ~30% |

---

## 👤 Author

**Doddannagari Hemateja**
[LinkedIn](https://www.linkedin.com/in/doddannagari-hemateja-2b2332386) • [GitHub](https://github.com/reddydhemateja-lgtm)

---

## 📄 License

MIT License — free to use, modify, and distribute.

---

*Built for Challenge 3 — Carbon Footprint Tracker*
*Submission deadline: Sun, Jun 21, 2026 11:59 PM IST*
