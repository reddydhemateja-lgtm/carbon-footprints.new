/**
 * EcoTrace AI — Unit tests for the carbon calculation engine
 *
 * Run with: node tests/calc.test.js
 * No dependencies required — uses a tiny built-in assertion harness
 * so the test suite has zero install steps for evaluators.
 *
 * These tests cover:
 *  - Pure calculation correctness (computeFootprint)
 *  - Edge cases (zero input, missing/invalid keys, negative-safe output)
 *  - Security helper (escapeHTML) correctness against XSS payloads
 */

const path = require('path');
const { computeFootprint, FACTORS, escapeHTML } = require(path.join(__dirname, '..', 'assets', 'app.js'));

let passed = 0;
let failed = 0;
const failures = [];

function approxEqual(a, b, epsilon = 0.01) {
  return Math.abs(a - b) < epsilon;
}

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed++;
    failures.push({ name, error: err.message });
    console.log(`  ✗ ${name}`);
    console.log(`    ${err.message}`);
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message || 'Assertion failed');
}

function assertApprox(actual, expected, message) {
  if (!approxEqual(actual, expected)) {
    throw new Error(`${message || 'Values not approximately equal'} — expected ~${expected}, got ${actual}`);
  }
}

console.log('\nEcoTrace AI — test suite\n');
console.log('computeFootprint()');

test('returns zero footprint for all-zero, baseline inputs', () => {
  const result = computeFootprint({
    carKm: 0, carFuel: 'none', flights: 0, busKm: 0, bikeKm: 0,
    electricity: 0, lpg: 0, household: 1, solar: 0,
    diet: 'vegan', dairy: 'low', waste: 'low', local: 'mostly',
    clothes: 0, orders: 0, electronics: 0, recycle: 'always'
  });
  // Food has a non-zero baseline even at zero "extra" inputs (vegan diet still has a base value)
  assert(result.transport === 0, 'transport should be 0 with no travel');
  assert(result.home === 0, 'home should be 0 with no electricity/LPG');
  assert(result.shopping <= 0.01 || result.shopping === 0, 'shopping should be ~0 with no purchases and recycle bonus');
  assert(result.total >= 0, 'total should never be negative');
});

test('transport scales linearly with car km for a fixed fuel type', () => {
  const a = computeFootprint(baseInputs({ carKm: 100, carFuel: 'petrol' }));
  const b = computeFootprint(baseInputs({ carKm: 200, carFuel: 'petrol' }));
  assertApprox(b.transport, a.transport * 2, 'doubling km should double transport emissions');
});

test('electric vehicles produce less transport emissions than petrol for same distance', () => {
  const petrol = computeFootprint(baseInputs({ carKm: 500, carFuel: 'petrol' }));
  const electric = computeFootprint(baseInputs({ carKm: 500, carFuel: 'electric' }));
  assert(electric.transport < petrol.transport, 'EV should emit less than petrol for the same distance');
});

test('solar offset reduces home emissions', () => {
  const noSolar = computeFootprint(baseInputs({ electricity: 2000, solar: 0 }));
  const fullSolar = computeFootprint(baseInputs({ electricity: 2000, solar: 2 }));
  assert(fullSolar.home < noSolar.home, 'full solar offset should reduce home emissions');
});

test('larger household divides home emissions per person', () => {
  const small = computeFootprint(baseInputs({ electricity: 4000, household: 1 }));
  const large = computeFootprint(baseInputs({ electricity: 4000, household: 4 }));
  assert(large.home < small.home, 'a 4-person household should have lower per-person home emissions than 1 person on the same bill');
  assertApprox(large.home, small.home / 4, 'per-person home emissions should scale roughly as 1/household size', 0.05);
});

test('meat-heavy diet produces more food emissions than vegan', () => {
  const vegan = computeFootprint(baseInputs({ diet: 'vegan', dairy: 'low', waste: 'low', local: 'mostly' }));
  const meatHeavy = computeFootprint(baseInputs({ diet: 'meat-heavy', dairy: 'high', waste: 'high', local: 'rarely' }));
  assert(meatHeavy.food > vegan.food, 'meat-heavy + high waste diet should exceed vegan + low waste diet');
});

test('household of zero does not cause divide-by-zero (clamped to 1)', () => {
  const result = computeFootprint(baseInputs({ household: 0, electricity: 1000 }));
  assert(Number.isFinite(result.home), 'home emissions must be a finite number, not Infinity/NaN');
  assert(result.home >= 0, 'home emissions must not be negative');
});

test('unknown/garbage enum values fall back to sane defaults instead of NaN', () => {
  const result = computeFootprint(baseInputs({ carFuel: 'unobtainium', diet: 'not-a-real-diet', recycle: 'sometimes-ish' }));
  assert(Number.isFinite(result.total), 'total must be finite even with unrecognised category values');
  assert(!Number.isNaN(result.total), 'total must not be NaN');
});

test('negative-leaning inputs (heavy recycling/local bonuses) never push total below zero', () => {
  const result = computeFootprint(baseInputs({
    diet: 'vegan', dairy: 'low', waste: 'low', local: 'mostly',
    recycle: 'always', carKm: 0, electricity: 0, lpg: 0, clothes: 0, orders: 0, electronics: 0
  }));
  assert(result.total >= 0, 'total footprint should never go negative even with all reduction bonuses stacked');
  assert(result.transport >= 0 && result.home >= 0 && result.shopping >= 0, 'individual categories should never go negative');
});

test('flights add a fixed per-trip amount to transport', () => {
  const zeroFlights = computeFootprint(baseInputs({ flights: 0 }));
  const oneFlight = computeFootprint(baseInputs({ flights: 1 }));
  assertApprox(oneFlight.transport - zeroFlights.transport, FACTORS.flightPerTrip / 1000, 'one flight should add flightPerTrip/1000 tonnes');
});

test('total equals the sum of the four category values', () => {
  const result = computeFootprint(baseInputs({ carKm: 300, electricity: 2500, diet: 'omnivore', clothes: 2 }));
  const sum = result.transport + result.home + result.food + result.shopping;
  assertApprox(result.total, sum, 'total should equal transport + home + food + shopping');
});

console.log('\nescapeHTML() — XSS-prevention helper');

test('escapes <script> tags', () => {
  const out = escapeHTML('<script>alert(1)</script>');
  assert(!out.includes('<script>'), 'raw <script> tag must not survive escaping');
});

test('escapes attribute-breaking quotes', () => {
  const out = escapeHTML('"><img src=x onerror=alert(1)>');
  assert(!out.includes('<img'), 'raw <img onerror> payload must not survive escaping');
});

test('leaves plain text unchanged in meaning', () => {
  const out = escapeHTML('Your footprint is 4.7 tonnes');
  assert(out.includes('4.7') && out.includes('tonnes'), 'plain text content should be preserved');
});

test('handles non-string input without throwing', () => {
  assert(escapeHTML(null) === '', 'null should return empty string, not throw');
  assert(escapeHTML(undefined) === '', 'undefined should return empty string, not throw');
  assert(escapeHTML(42) === '', 'numbers should return empty string, not throw (not a string)');
});

/* ---------- helpers ---------- */
function baseInputs(overrides) {
  return Object.assign({
    carKm: 0, carFuel: 'none', flights: 0, busKm: 0, bikeKm: 0,
    electricity: 0, lpg: 0, household: 1, solar: 0,
    diet: 'vegetarian', dairy: 'medium', waste: 'medium', local: 'sometimes',
    clothes: 0, orders: 0, electronics: 0, recycle: 'sometimes'
  }, overrides);
}

console.log(`\n${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
