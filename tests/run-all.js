#!/usr/bin/env node
/**
 * EcoTrace AI — runs every test file under tests/ in sequence.
 * Usage: node tests/run-all.js
 * Exits non-zero if any suite fails, so it's CI-friendly.
 */

const { execSync } = require('child_process');
const path = require('path');

const suites = ['calc.test.js', 'ai-proxy.test.js'];
let anyFailed = false;

for (const suite of suites) {
  console.log(`\n${'='.repeat(50)}`);
  console.log(`Running ${suite}`);
  console.log('='.repeat(50));
  try {
    execSync(`node ${path.join(__dirname, suite)}`, { stdio: 'inherit' });
  } catch (e) {
    anyFailed = true;
  }
}

console.log(`\n${'='.repeat(50)}`);
console.log(anyFailed ? 'SOME SUITES FAILED' : 'ALL SUITES PASSED');
console.log('='.repeat(50));

if (anyFailed) process.exit(1);
