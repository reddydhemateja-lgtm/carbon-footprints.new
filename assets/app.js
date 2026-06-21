/* ============================================
   EcoTrace AI — Application Logic
   Modules: state, calculator, AI client, chat, plan, badges, security
   ============================================ */

'use strict';

/**
 * ---------- DOM lookup cache (efficiency) ----------
 * The app calls document.getElementById dozens of times per
 * calculation/render cycle. Each lookup walks the DOM; caching by id
 * turns repeat lookups into a Map read, which is materially cheaper
 * on slower devices given how often calculate()/render functions run.
 * Cache is intentionally not invalidated — every element this app
 * looks up is static, present from page load (none are dynamically
 * created/destroyed elsewhere by id), so this is safe.
 * @param {string} id - Element id, without the leading '#'.
 * @returns {HTMLElement|null}
 */
const elCache = new Map();
function $(id) {
  let el = elCache.get(id);
  if (el === undefined) {
    el = document.getElementById(id);
    elCache.set(id, el);
  }
  return el;
}

/* ---------- Security: HTML escaping ----------
   Anything coming from an external source (AI responses, file names,
   user-typed text) is treated as untrusted and escaped before being
   inserted into the DOM. This prevents stored/reflected XSS.
   @param {*} str - value to escape; non-strings return ''.
   @returns {string} HTML-safe string. */
function escapeHTML(str) {
  if (typeof str !== 'string') return '';
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/* ---------- Security: basic client-side rate limiting ----------
   Prevents accidental hammering of the API (e.g. double-clicks, key
   repeat) which could exhaust quota or enable abuse. */
const RateLimiter = (() => {
  const calls = [];
  const WINDOW_MS = 10000;
  const MAX_CALLS = 8;
  return {
    /** @returns {boolean} true if this call is within the rate limit window. */
    allow() {
      const now = Date.now();
      while (calls.length && now - calls[0] > WINDOW_MS) calls.shift();
      if (calls.length >= MAX_CALLS) return false;
      calls.push(now);
      return true;
    }
  };
})();

/* ---------- App state ---------- */
const state = {
  footprint: null, transport: 0, home: 0, food: 0, shopping: 0,
  streak: 3, xp: 45, level: 1, tasksCompleted: 0, chatQuestions: 0,
  hasScanned: false, hasCalc: false, hasPlan: false
};

/* ---------- Accessibility: live region announcer ---------- */
/**
 * Pushes a short message into the visually-hidden aria-live region so
 * screen readers announce state changes (calculation done, badge
 * unlocked, etc.) without requiring focus to move.
 * @param {string} message
 */
function announce(message) {
  const region = $('aria-live-region');
  if (region) region.textContent = message;
}

/* ---------- Navigation ---------- */
/**
 * Switches the visible top-level page and updates nav/tab ARIA state.
 * Moves keyboard focus to the new page's heading so screen-reader and
 * keyboard users land somewhere meaningful instead of staying anchored
 * to the (now hidden) previous page's last focused element.
 * @param {'home'|'calc'|'ai'|'plan'|'badges'} id
 */
function showPage(id) {
  const ids = ['home', 'calc', 'ai', 'plan', 'badges'];
  document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.nav-tab').forEach((t, i) => {
    const isActive = ids[i] === id;
    t.classList.toggle('active', isActive);
    if (isActive) t.setAttribute('aria-current', 'page');
    else t.removeAttribute('aria-current');
  });
  const target = document.getElementById('page-' + id);
  target.classList.add('active');
  window.scrollTo(0, 0);
  // Move focus to the page heading for screen-reader / keyboard users
  const heading = target.querySelector('h2, h1');
  if (heading) {
    heading.setAttribute('tabindex', '-1');
    heading.focus({ preventScroll: true });
  }
}

/**
 * Switches the active calculator category tab (transport/home/food/shopping).
 * @param {'t'|'h'|'f'|'s'} name
 */
function cTab(name) {
  const ids = ['t', 'h', 'f', 's'];
  document.querySelectorAll('.ctab').forEach((b, i) => {
    const active = ids[i] === name;
    b.classList.toggle('active', active);
    b.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  document.querySelectorAll('.cpanel').forEach(p => p.classList.remove('active'));
  document.getElementById('cp-' + name).classList.add('active');
}

/* ---------- Input validation helpers ----------
   Numeric fields are clamped to a sane non-negative range and the UI
   reflects invalid state, rather than silently passing NaN/huge
   numbers into the calculation (efficiency + robustness). */
/**
 * Reads a numeric input field, validates it, and toggles the field's
 * invalid/error UI state. Returns 0 for empty/invalid values rather
 * than NaN, and clamps to [0, 100000] so a stray huge number can't
 * produce nonsensical output downstream.
 * @param {string} id - input element id
 * @returns {number}
 */
function v(id) {
  const el = document.getElementById(id);
  const raw = parseFloat(el.value);
  const errEl = document.getElementById(id + '-err');
  if (el.value !== '' && (isNaN(raw) || raw < 0)) {
    el.classList.add('invalid');
    if (errEl) errEl.classList.add('show');
    return 0;
  }
  el.classList.remove('invalid');
  if (errEl) errEl.classList.remove('show');
  // Clamp to a realistic upper bound to avoid absurd/garbage output
  return Math.min(Math.max(raw || 0, 0), 100000);
}
/** @param {string} id - select/element id @returns {string} its current value */
function sel(id) { return document.getElementById(id).value; }

/* ---------- Emission factors (India-specific, documented) ----------
   Sources noted in README. Kept as named constants instead of magic
   numbers for readability / maintainability. */
const FACTORS = {
  car: { petrol: 0.21, diesel: 0.17, electric: 0.05, none: 0 }, // kg CO2/km
  flightPerTrip: 255,        // kg CO2, domestic average
  busPerKm: 0.089,           // kg CO2/km
  bikePerKm: 0.113,          // kg CO2/km
  gridPerKwh: 0.82,          // kg CO2/kWh, India average
  rupeesPerUnit: 8,          // approx ₹/kWh used to back out units from bill amount
  lpgPerCylinder: 26.5,      // kg CO2/cylinder
  solarOffset: [0, 0.4, 0.9],
  dietBase: { vegan: 1.0, vegetarian: 1.5, pescatarian: 1.9, omnivore: 2.5, 'meat-heavy': 3.3 }, // t/yr
  dairyAdd: { low: 0.1, medium: 0.3, high: 0.6 },
  wasteAdd: { low: 0, medium: 0.15, high: 0.35 },
  localSave: { mostly: -0.15, sometimes: 0, rarely: 0.1 },
  clothesPerItem: 5.5,       // kg CO2/item
  orderPerDelivery: 0.6,     // kg CO2/delivery
  electronicsPerItem: 150,   // kg CO2/item
  recycleBonus: { always: -0.1, sometimes: 0, rarely: 0.1 },
  indiaAverage: 4.7          // t CO2/year
};

/* ---------- Pure calculation function (exported for tests) ----------
   Pulled out of the DOM-reading code so it can be unit tested without
   a browser/DOM — see tests/calc.test.js */
function computeFootprint(inputs) {
  const carFactor = FACTORS.car[inputs.carFuel] || 0;
  const transport = (
    inputs.carKm * 12 * carFactor +
    inputs.flights * FACTORS.flightPerTrip +
    inputs.busKm * 12 * FACTORS.busPerKm +
    inputs.bikeKm * 12 * FACTORS.bikePerKm
  ) / 1000;

  const solarR = FACTORS.solarOffset[inputs.solar] ?? 0;
  const hh = Math.max(1, inputs.household);
  const home = (
    (inputs.electricity / FACTORS.rupeesPerUnit) * 12 * FACTORS.gridPerKwh * (1 - solarR) +
    inputs.lpg * 12 * FACTORS.lpgPerCylinder
  ) / hh / 1000;

  const food =
    (FACTORS.dietBase[inputs.diet] ?? 1.5) +
    (FACTORS.dairyAdd[inputs.dairy] ?? 0.3) +
    (FACTORS.wasteAdd[inputs.waste] ?? 0.15) +
    (FACTORS.localSave[inputs.local] ?? 0);

  const shopping = (
    inputs.clothes * 12 * FACTORS.clothesPerItem +
    inputs.orders * 12 * FACTORS.orderPerDelivery +
    inputs.electronics * FACTORS.electronicsPerItem
  ) / 1000 + (FACTORS.recycleBonus[inputs.recycle] ?? 0);

  const total = Math.max(0, transport + home + food + shopping);
  return { transport: Math.max(0, transport), home: Math.max(0, home), food: Math.max(0, food), shopping: Math.max(0, shopping), total };
}

/* Expose for the test runner (tests/calc.test.js loads this file directly) */
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { computeFootprint, FACTORS, escapeHTML };
}

/* ---------- Debounce helper (efficiency) ----------
   Used to avoid recalculating/redrawing on every single keystroke. */
function debounce(fn, wait) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), wait);
  };
}

/* ---------- Calculate & render ---------- */
/**
 * Reads all calculator inputs, runs computeFootprint(), and renders
 * the result panel (score, grade badge, category bars, forecast chart,
 * AI insight). Also unlocks badges tied to the calculation milestone.
 * Has no parameters/return — it is the DOM-facing wrapper around the
 * pure computeFootprint() function below.
 */
function calculate() {
  const inputs = {
    carKm: v('car-km'), carFuel: sel('car-fuel'), flights: v('flights'),
    busKm: v('bus-km'), bikeKm: v('bike-km'),
    electricity: v('electricity'), lpg: v('lpg'),
    household: parseInt(sel('household'), 10) || 1, solar: parseInt(sel('solar'), 10) || 0,
    diet: sel('diet'), dairy: sel('dairy'), waste: sel('waste'), local: sel('local'),
    clothes: v('clothes'), orders: v('orders'), electronics: v('electronics'), recycle: sel('recycle')
  };

  const { transport, home, food, shopping, total } = computeFootprint(inputs);

  state.footprint = total; state.transport = transport; state.home = home;
  state.food = food; state.shopping = shopping; state.hasCalc = true;

  $('r-score').textContent = total.toFixed(2);
  const grade = $('r-grade');
  if (total < 2) { grade.textContent = '🌍 Excellent — below target!'; grade.className = 'grade-badge grade-a'; }
  else if (total < 4) { grade.textContent = '⚠️ Above 2050 target'; grade.className = 'grade-badge grade-b'; }
  else { grade.textContent = '🔴 High — action needed'; grade.className = 'grade-badge grade-c'; }

  const maxV = Math.max(transport, home, food, shopping, 0.1);
  [['t', transport, 'var(--b500)'], ['h', home, 'var(--a500)'], ['f', food, 'var(--g500)'], ['s', shopping, 'var(--r400)']]
    .forEach(([k, val, col]) => {
      const fillEl = document.getElementById('b-' + k);
      fillEl.style.width = Math.round(val / maxV * 100) + '%';
      fillEl.style.background = col;
      document.getElementById('v-' + k).textContent = val.toFixed(2) + 't';
    });

  drawForecast(total);
  fetchAIInsight(total, transport, home, food, shopping);

  const wrap = $('result-wrap');
  wrap.classList.add('show');
  announce(`Footprint calculated: ${total.toFixed(2)} tonnes CO2 per year.`);
  setTimeout(() => wrap.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 100);
  unlockBadge('bdg-first');
  if (total < 2) unlockBadge('bdg-low');
}

/* ---------- Forecast chart (SVG, no external charting lib needed) ---------- */
/**
 * Renders a 5-year projection line chart comparing "no action" (5%/yr
 * growth), "with AI plan" (15%/yr reduction, floored at 0.8t), and the
 * flat 2.0t target line, as hand-built SVG markup.
 * @param {number} current - current annual footprint in tonnes CO2e
 */
function drawForecast(current) {
  const svg = $('forecast-svg');
  const years = [0, 1, 2, 3, 4, 5];
  const noAction = years.map(y => current * (1 + y * 0.05));
  const withAction = years.map(y => Math.max(0.8, current * Math.pow(0.85, y)));
  const maxY = Math.max(...noAction, 3);

  const toX = i => (i / 5) * 380 + 10;
  const toY = val => 110 - (val / maxY) * 100;
  const path = (data, color) => {
    const d = data.map((val, i) => (i === 0 ? 'M' : 'L') + toX(i).toFixed(1) + ' ' + toY(val).toFixed(1)).join(' ');
    return `<path d="${d}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>`;
  };
  const dots = (data, color) => data.map((val, i) =>
    `<circle cx="${toX(i).toFixed(1)}" cy="${toY(val).toFixed(1)}" r="3.5" fill="${color}"/>`).join('');
  // Target is a flat 2.0t line — a straight horizontal path, no need to
  // map over an array of identical values every render.
  const targetY = toY(2.0).toFixed(1);
  const targetPath = `<path d="M${toX(0)} ${targetY} L${toX(5)} ${targetY}" fill="none" stroke="#f59e0b" stroke-width="2.5"/>`;

  // All values here are computed numbers, not user/AI text — safe to use as SVG markup.
  svg.innerHTML = path(noAction, '#ef4444') + dots(noAction, '#ef4444') +
    path(withAction, '#16a34a') + dots(withAction, '#16a34a') +
    targetPath +
    years.map(i => `<text x="${toX(i)}" y="118" font-size="9" fill="#94a3b8" text-anchor="middle">Y${i}</text>`).join('');
}

/* ---------- AI client (shared) ----------
   Calls our own Netlify serverless function, which holds the real
   Groq API key server-side and forwards the request. The browser
   never sees or sends the key — see netlify/functions/ai-proxy.js */
/**
 * Calls the /.netlify/functions/ai-proxy serverless endpoint with an
 * Anthropic-Messages-shaped payload (the proxy translates it to Groq's
 * format server-side). Applies client-side rate limiting and a request
 * timeout so a hung call can't block the UI indefinitely.
 * @param {{messages: Array, system?: string, max_tokens?: number}} payload
 * @param {number} [timeoutMs=15000]
 * @returns {Promise<{content: Array<{type:string,text:string}>}>}
 * @throws {Error} 'rate_limited' if too many calls in the rolling window,
 *   or the proxy's error message / 'http_<status>' on failure.
 */
async function callAI(payload, timeoutMs = 15000) {
  if (!RateLimiter.allow()) {
    throw new Error('rate_limited');
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch('/.netlify/functions/ai-proxy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'http_' + res.status);
    return data;
  } finally {
    clearTimeout(timeout);
  }
}

/* ---------- AI insight panel ---------- */
/**
 * Cache of AI insight responses keyed by a rounded fingerprint of the
 * footprint breakdown. Recalculating with the same effective inputs
 * (e.g. re-clicking Calculate without changing anything) reuses the
 * cached text instead of spending another network round trip and API
 * call — a real cost/latency saving, not just a micro-optimisation.
 * @type {Map<string, string>}
 */
const insightCache = new Map();

/** Tracks the in-flight insight request id so a fast second call
 * (e.g. accidental double-click) can ignore a now-stale response
 * instead of racing to overwrite the panel out of order. */
let insightRequestId = 0;

/**
 * Asks the AI for a short, personalised 3-sentence analysis of the
 * user's footprint breakdown, and renders it (or a local fallback if
 * the AI call fails/times out/is rate-limited).
 * @param {number} total
 * @param {number} transport
 * @param {number} home
 * @param {number} food
 * @param {number} shopping
 */
async function fetchAIInsight(total, transport, home, food, shopping) {
  const box = $('ai-insight-text');
  const sorted = [['transport', transport], ['home', home], ['food', food], ['shopping', shopping]].sort((a, b) => b[1] - a[1]);
  const bigName = sorted[0][0];

  // Round to 2dp for the cache key — avoids cache misses from floating
  // point noise while still being precise enough to distinguish real
  // input changes.
  const cacheKey = [total, transport, home, food, shopping].map(n => n.toFixed(2)).join('|');
  const cached = insightCache.get(cacheKey);
  if (cached) {
    box.textContent = cached;
    return;
  }

  box.textContent = 'Generating personalised AI analysis...';
  const myRequestId = ++insightRequestId;

  try {
    const data = await callAI({
      max_tokens: 300,
      messages: [{
        role: 'user',
        content: `A user in India has a carbon footprint of ${total.toFixed(2)} tonnes CO2e per year. Breakdown: transport=${transport.toFixed(2)}t, home=${home.toFixed(2)}t, food=${food.toFixed(2)}t, shopping=${shopping.toFixed(2)}t. Their biggest source is ${bigName}. Give a 3-sentence personalised insight: acknowledge their footprint vs India average (4.7t), identify their #1 improvement area, and give one specific actionable tip for it. Be warm, encouraging, specific. No bullet points, flowing text only.`
      }]
    });
    if (myRequestId !== insightRequestId) return; // a newer request superseded this one
    const text = (data.content || []).map(c => c.text || '').join('');
    const finalText = text || fallbackInsight(bigName, total);
    // AI output is untrusted text — render via textContent, never innerHTML.
    box.textContent = finalText;
    insightCache.set(cacheKey, finalText);
  } catch (e) {
    if (myRequestId !== insightRequestId) return;
    box.textContent = fallbackInsight(bigName, total);
  }
}

function fallbackInsight(bigName, total) {
  const tips = {
    transport: 'Your transport emissions are your biggest opportunity. Switching to public transit just three days a week could save around 0.4 tonnes a year.',
    home: 'Home energy is your top source. Installing LED bulbs and setting your AC to 26°C can cut this by roughly 20% immediately.',
    food: 'Your food choices have the most room to improve. Cutting meat twice a week saves around 0.3 tonnes annually.',
    shopping: 'Your shopping habits drive your footprint. Choosing second-hand items and reducing online orders can cut this by about 30%.'
  };
  const comparison = total < FACTORS.indiaAverage ? 'below' : 'above';
  return `Your footprint of ${total.toFixed(2)}t is ${comparison} India's average of ${FACTORS.indiaAverage}t. ${tips[bigName] || ''}`;
}

/* ---------- Bill upload (AI vision) ---------- */
const ALLOWED_FILE_TYPES = ['image/jpeg', 'image/png', 'image/webp']; // Groq vision accepts images only, not PDF
const MAX_FILE_SIZE = 8 * 1024 * 1024; // 8MB

function handleDrop(e) {
  e.preventDefault();
  $('upload-zone').classList.remove('dragover');
  const file = e.dataTransfer.files[0];
  if (file) processBill(file);
}
function handleBillUpload(e) {
  const file = e.target.files[0];
  if (file) processBill(file);
}

function showUploadError(msg) {
  const err = $('upload-error');
  err.textContent = msg;
  err.classList.add('show');
  $('upload-zone').style.display = 'block';
  $('ai-scanning').style.display = 'none';
}

/**
 * Validates an uploaded bill file (type + size), reads it as base64,
 * and sends it to the AI vision endpoint to extract kWh units and
 * billed amount. Validates the AI's parsed JSON before trusting it,
 * falling back to a generic estimate if the call or parse fails.
 * @param {File} file
 */
function processBill(file) {
  const err = $('upload-error');
  err.classList.remove('show');

  // Security/robustness: validate type and size before sending anywhere.
  if (!ALLOWED_FILE_TYPES.includes(file.type)) {
    showUploadError('Unsupported file type. Please upload a JPG, PNG, WEBP, or PDF.');
    return;
  }
  if (file.size > MAX_FILE_SIZE) {
    showUploadError('File is too large. Please upload an image under 8MB.');
    return;
  }

  $('upload-zone').style.display = 'none';
  $('ai-scanning').style.display = 'block';
  state.hasScanned = true;

  const reader = new FileReader();
  reader.onerror = () => showUploadError('Could not read the file. Please try again.');
  reader.onload = async (e) => {
    const base64 = e.target.result.split(',')[1];
    const mediaType = file.type;
    try {
      const data = await callAI({
        max_tokens: 300,
        messages: [{
          role: 'user',
          content: [
            { type: 'image', source: { type: 'base64', media_type: mediaType, data: base64 } },
            { type: 'text', text: 'This is an electricity or utility bill. Extract: 1) units consumed in kWh (or estimate from amount if units not visible), 2) total amount in INR. Reply ONLY in JSON: {"units": number, "amount": number, "confidence": "high/medium/low"}. If not a bill, return {"units": 120, "amount": 1200, "confidence": "estimated"}.'}
          ]
        }]
      });
      let extracted = { units: 120, amount: 1200, confidence: 'estimated' };
      try {
        const text = data.content[0].text;
        const match = text.match(/\{[^}]+\}/);
        if (match) {
          const parsed = JSON.parse(match[0]);
          // Validate parsed numbers before trusting them
          if (typeof parsed.units === 'number' && parsed.units >= 0 && parsed.units < 100000 &&
              typeof parsed.amount === 'number' && parsed.amount >= 0 && parsed.amount < 1000000) {
            extracted = parsed;
          }
        }
      } catch (parseErr) { /* fall back to default extracted values */ }
      showBillResult(extracted);
    } catch (err2) {
      showUploadError('AI scanning failed or timed out. Showing an estimate instead — feel free to edit it manually.');
      showBillResult({ units: 120, amount: 1200, confidence: 'estimated' });
    }
  };
  reader.readAsDataURL(file);
}

function showBillResult(data) {
  $('ai-scanning').style.display = 'none';
  $('upload-zone').style.display = 'block';
  $('bill-preview').style.display = 'block';
  $('extracted-units').textContent = data.units;
  $('extracted-amount').textContent = '₹' + data.amount;
  const co2 = ((data.units * FACTORS.gridPerKwh) / 1000).toFixed(2);
  $('extracted-co2').textContent = co2 + 't/yr';
  $('electricity').value = data.amount;
  announce('Bill scanned. Units and amount filled into the calculator.');
  unlockBadge('bdg-scan');
}

/* ---------- 30-day plan ---------- */
const WEEK_PLANS = [
  {
    title: 'Week 1 — Awareness', cls: 'w1',
    items: [
      'Track every trip you make — note distance and mode',
      'Check your electricity meter reading daily',
      'Note every plastic bag you use this week',
      'Avoid single-use plastics for one full day',
      'Walk or cycle for any trip under 2 km',
      'Turn off lights when leaving a room — every time',
      'Plan meals ahead to reduce food waste'
    ]
  },
  {
    title: 'Week 2 — Quick wins', cls: 'w2',
    items: [
      'Replace your top 5 most-used bulbs with LEDs',
      'Set AC temperature to 26°C instead of 24°C',
      'Take public transport at least 3 days this week',
      'Try a fully plant-based day',
      'Cancel 2 unnecessary online deliveries',
      'Unplug chargers and devices on standby',
      'Buy one item second-hand instead of new'
    ]
  },
  {
    title: 'Week 3 — Build habits', cls: 'w3',
    items: [
      'Carpool to work or college twice this week',
      'Cook a large batch meal to reduce energy usage',
      'Set up a home recycling system with labelled bins',
      'Walk or cycle to your nearest market',
      'Reduce one shower to under 5 minutes daily',
      'Buy locally grown vegetables from a local market',
      'Unsubscribe from one fast-fashion brand newsletter'
    ]
  },
  {
    title: 'Week 4 — Long-term impact', cls: 'w4',
    items: [
      'Research rooftop solar options for your home',
      'Calculate how much you have saved this month',
      'Share your EcoTrace journey on LinkedIn',
      'Commit to one permanent habit from this month',
      'Plant a tree or support a local green initiative',
      'Reduce meat meals to 3 per week going forward',
      'Set your 3-month carbon reduction goal'
    ]
  }
];

/**
 * Builds the 30-day action plan UI from the static WEEK_PLANS data.
 * Requires a footprint calculation to have run first. Assembles all
 * DOM nodes into a single DocumentFragment before insertion to avoid
 * triggering a reflow per week.
 */
function generatePlan() {
  if (!state.hasCalc) {
    announce('Please calculate your footprint first.');
    return;
  }
  $('plan-generating').style.display = 'block';
  $('plan-grid').innerHTML = '';
  state.hasPlan = true;

  // Yield one frame so the loading state actually paints before the
  // (synchronous, cheap) plan build runs — avoids both an artificial
  // fixed delay and a frozen "loading" UI with no visible feedback.
  requestAnimationFrame(() => {
    $('plan-generating').style.display = 'none';
    const grid = $('plan-grid');
    // Build via DOM APIs instead of string-concatenated innerHTML of
    // dynamic content, to keep this path injection-safe even though
    // WEEK_PLANS is static/trusted today. All weeks are assembled into
    // a single DocumentFragment and appended once, so the browser does
    // one reflow/repaint instead of one per week.
    grid.innerHTML = '';
    const fragment = document.createDocumentFragment();
    WEEK_PLANS.forEach((week, wi) => {
      const weekEl = document.createElement('div');
      weekEl.className = 'plan-week';

      const head = document.createElement('div');
      head.className = 'week-head ' + week.cls;
      head.textContent = week.title;
      weekEl.appendChild(head);

      const itemsWrap = document.createElement('div');
      itemsWrap.className = 'plan-items';

      week.items.forEach((item, ii) => {
        const row = document.createElement('div');
        row.className = 'plan-item';
        row.id = `pi-${wi}-${ii}`;

        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.className = 'plan-cb';
        cb.id = `cb-${wi}-${ii}`;
        cb.addEventListener('change', () => taskToggle(wi, ii, cb));

        const label = document.createElement('label');
        label.setAttribute('for', cb.id);
        label.textContent = item;

        row.appendChild(cb);
        row.appendChild(label);
        itemsWrap.appendChild(row);
      });

      weekEl.appendChild(itemsWrap);
      fragment.appendChild(weekEl);
    });
    grid.appendChild(fragment);

    unlockBadge('bdg-planner');
    updateXP();
    announce('Your 30 day plan is ready.');
  });
}

function taskToggle(wi, ii, cb) {
  const item = document.getElementById(`pi-${wi}-${ii}`);
  item.classList.toggle('done', cb.checked);
  state.tasksCompleted += cb.checked ? 1 : -1;
  state.tasksCompleted = Math.max(0, state.tasksCompleted);
  if (cb.checked) { state.xp += 5; state.streak = Math.max(state.streak, 1); }
  else state.xp = Math.max(0, state.xp - 5);
  updateXP();
  if (state.tasksCompleted >= 10) unlockBadge('bdg-10tasks');
  $('tasks-done').textContent = state.tasksCompleted + '/30';
  $('badge-streak').textContent = state.streak;
}

function updateXP() {
  state.level = Math.floor(state.xp / 100) + 1;
  const xpInLevel = state.xp % 100;
  $('streak-count').textContent = state.streak;
  $('badge-streak').textContent = state.streak;
  $('xp-level').textContent = state.level;
  $('xp-cur').textContent = state.xp;
  $('xp-fill').style.width = xpInLevel + '%';
  $('total-xp').textContent = state.xp;
}

/* ---------- AI chat ---------- */
let chatHistory = [];

function setChatBusy(isBusy) {
  $('chat-inp').disabled = isBusy;
  $('chat-send-btn').disabled = isBusy;
}

/**
 * Sends the current chat input to the AI Coach, appends the user's
 * message and a typing indicator immediately, then replaces the
 * indicator with the AI's reply (or a friendly error message).
 * Maintains chatHistory (last 10 turns sent as context) and tracks
 * the chat-question count for the "AI Learner" badge.
 */
async function sendMsg() {
  const inp = $('chat-inp');
  const text = inp.value.trim();
  if (!text) return;
  if (text.length > 500) {
    addMsg('Please keep questions under 500 characters.', 'ai');
    return;
  }
  inp.value = '';
  addMsg(text, 'user');
  $('quick-chips').style.display = 'none';
  state.chatQuestions++;
  if (state.chatQuestions >= 3) unlockBadge('bdg-chat');

  const loaderId = addLoader();
  chatHistory.push({ role: 'user', content: text });
  setChatBusy(true);

  try {
    const footprintContext = state.hasCalc
      ? `The user's carbon footprint: ${state.footprint?.toFixed(2)}t/year (transport: ${state.transport.toFixed(2)}t, home: ${state.home.toFixed(2)}t, food: ${state.food.toFixed(2)}t, shopping: ${state.shopping.toFixed(2)}t).`
      : 'User has not yet calculated their footprint.';

    const data = await callAI({
      max_tokens: 400,
      system: `You are EcoAI Coach, a friendly and knowledgeable carbon footprint advisor for users in India. ${footprintContext} Give concise, actionable, India-specific advice. Be warm and encouraging. Use simple language. Keep responses to 2-4 sentences unless more detail is needed. Include specific numbers when relevant. Never include HTML tags or code in your reply.`,
      messages: chatHistory.slice(-10)
    });
    const reply = (data.content || []).map(c => c.text || '').join('');
    removeLoader(loaderId);
    chatHistory.push({ role: 'assistant', content: reply });
    addMsg(reply || "I couldn't generate a response — please try rephrasing.", 'ai');
  } catch (e) {
    removeLoader(loaderId);
    const message = e.message === 'rate_limited'
      ? "You're sending messages a little fast — please wait a few seconds and try again."
      : "I'm having trouble connecting right now. Try asking again in a moment.";
    addMsg(message, 'ai');
  } finally {
    setChatBusy(false);
    inp.focus();
  }
}

function sendChip(btn) {
  $('chat-inp').value = btn.textContent;
  sendMsg();
}

function addMsg(text, role) {
  const msgs = $('chat-messages');
  const div = document.createElement('div');
  div.className = 'msg ' + role;
  div.setAttribute('role', role === 'ai' ? 'status' : 'note');
  // Always textContent — AI and user text is untrusted and must never
  // be parsed as HTML (prevents stored/reflected XSS via chat).
  div.textContent = text;
  msgs.appendChild(div);
  msgs.scrollTop = msgs.scrollHeight;
  return div;
}

function addLoader() {
  const msgs = $('chat-messages');
  const id = 'loader-' + Date.now();
  const div = document.createElement('div');
  div.className = 'msg ai loading';
  div.id = id;
  div.setAttribute('aria-label', 'AI coach is typing');
  const typing = document.createElement('div');
  typing.className = 'typing';
  typing.innerHTML = '<span></span><span></span><span></span>'; // static markup, not user data
  div.appendChild(typing);
  msgs.appendChild(div);
  msgs.scrollTop = msgs.scrollHeight;
  return id;
}

function removeLoader(id) {
  const el = document.getElementById(id);
  if (el) el.remove();
}

/* ---------- Badges ---------- */
function unlockBadge(id) {
  const el = document.getElementById(id);
  if (!el || !el.classList.contains('locked')) return;
  el.classList.remove('locked');
  el.classList.add('earned');
  const tag = document.createElement('span');
  tag.className = 'earned-tag';
  tag.textContent = '✓ Earned';
  el.appendChild(tag);
  state.xp += 20;
  const count = document.querySelectorAll('.badge-card.earned').length;
  $('badge-count').textContent = count;
  $('total-xp').textContent = state.xp;
  announce(`Badge unlocked: ${el.querySelector('h4')?.textContent || 'New badge'}`);
}

/* ---------- Wire up event listeners (no inline JS in HTML) ---------- */
function init() {
  updateXP();

  // Swap the deferred font stylesheet from media="print" (low priority,
  // non-render-blocking) to media="all" once the page is interactive.
  // Pairs with the <link id="font-stylesheet" media="print"> in index.html
  // — done here instead of an inline onload to keep the CSP free of
  // inline event handlers.
  const fontLink = document.getElementById('font-stylesheet');
  if (fontLink) fontLink.media = 'all';

  document.querySelectorAll('[data-nav]').forEach(btn => {
    btn.addEventListener('click', () => showPage(btn.getAttribute('data-nav')));
  });
  document.querySelectorAll('[data-ctab]').forEach(btn => {
    btn.addEventListener('click', () => cTab(btn.getAttribute('data-ctab')));
  });

  const calcBtn = $('calc-btn');
  if (calcBtn) calcBtn.addEventListener('click', calculate);

  const planBtn = $('gen-plan-btn');
  if (planBtn) planBtn.addEventListener('click', () => { generatePlan(); showPage('plan'); });

  const askCoachBtn = $('ask-coach-btn');
  if (askCoachBtn) askCoachBtn.addEventListener('click', () => showPage('ai'));

  const uploadZone = $('upload-zone');
  const billInput = $('bill-input');
  if (uploadZone && billInput) {
    uploadZone.addEventListener('click', () => billInput.click());
    uploadZone.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); billInput.click(); }
    });
    uploadZone.addEventListener('dragover', (e) => { e.preventDefault(); uploadZone.classList.add('dragover'); });
    uploadZone.addEventListener('dragleave', () => uploadZone.classList.remove('dragover'));
    uploadZone.addEventListener('drop', handleDrop);
    billInput.addEventListener('change', handleBillUpload);
  }

  const sendBtn = $('chat-send-btn');
  if (sendBtn) sendBtn.addEventListener('click', sendMsg);
  const chatInp = $('chat-inp');
  if (chatInp) chatInp.addEventListener('keydown', (e) => { if (e.key === 'Enter') sendMsg(); });

  document.querySelectorAll('.chip').forEach(chip => {
    chip.addEventListener('click', () => sendChip(chip));
  });

  // Debounced live validation while typing (efficiency: avoid heavy work per keystroke)
  const numericInputs = document.querySelectorAll('input[type="number"]');
  const debouncedValidate = debounce((el) => v(el.id), 200);
  numericInputs.forEach(el => {
    el.addEventListener('input', () => debouncedValidate(el));
  });
}

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', init);
}
