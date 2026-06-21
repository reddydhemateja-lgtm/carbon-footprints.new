/**
 * EcoTrace AI — Unit tests for the AI proxy's translation logic
 *
 * Run with: node tests/ai-proxy.test.js
 * No dependencies, no network calls, no Lambda runtime required — these
 * tests exercise the two pure functions extracted from the serverless
 * handler (buildGroqPayload, extractResponseText) directly.
 */

const path = require('path');
const { buildGroqPayload, extractResponseText } = require(path.join(__dirname, '..', 'netlify', 'functions', 'ai-proxy.js'));

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed++;
    console.log(`  ✗ ${name}`);
    console.log(`    ${err.message}`);
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message || 'Assertion failed');
}

console.log('\nEcoTrace AI — ai-proxy translation tests\n');
console.log('buildGroqPayload()');

test('plain text message uses the text model', () => {
  const result = buildGroqPayload({ messages: [{ role: 'user', content: 'Hello' }] });
  assert(result.model === 'llama-3.3-70b-versatile', `expected text model, got ${result.model}`);
});

test('a message containing an image part switches to the vision model', () => {
  const result = buildGroqPayload({
    messages: [{
      role: 'user',
      content: [
        { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } },
        { type: 'text', text: 'What is this?' }
      ]
    }]
  });
  assert(result.model === 'meta-llama/llama-4-scout-17b-16e-instruct', `expected vision model, got ${result.model}`);
});

test('system prompt is prepended as a system-role message', () => {
  const result = buildGroqPayload({ system: 'Be helpful.', messages: [{ role: 'user', content: 'Hi' }] });
  assert(result.messages[0].role === 'system', 'first message should be the system message');
  assert(result.messages[0].content === 'Be helpful.', 'system message content should match input');
});

test('no system prompt means no system message is added', () => {
  const result = buildGroqPayload({ messages: [{ role: 'user', content: 'Hi' }] });
  assert(result.messages.every(m => m.role !== 'system'), 'should not inject a system message when none was given');
  assert(result.messages.length === 1, 'should have exactly the one user message');
});

test('Anthropic-style image part is translated to Groq image_url format', () => {
  const result = buildGroqPayload({
    messages: [{
      role: 'user',
      content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'ZmFrZWRhdGE=' } }]
    }]
  });
  const imgPart = result.messages[0].content[0];
  assert(imgPart.type === 'image_url', 'translated part should be type image_url');
  assert(imgPart.image_url.url === 'data:image/jpeg;base64,ZmFrZWRhdGE=', `unexpected data URL: ${imgPart.image_url.url}`);
});

test('text parts within a multi-part message pass through unchanged', () => {
  const result = buildGroqPayload({
    messages: [{ role: 'user', content: [{ type: 'text', text: 'Describe this image' }] }]
  });
  assert(result.messages[0].content[0].type === 'text', 'text part type should be preserved');
  assert(result.messages[0].content[0].text === 'Describe this image', 'text content should be preserved');
});

test('plain string content (no array) passes through unchanged', () => {
  const result = buildGroqPayload({ messages: [{ role: 'user', content: 'just a string' }] });
  assert(result.messages[0].content === 'just a string', 'string content should not be altered or wrapped');
});

test('max_tokens is capped at 1024 even if a larger value is requested', () => {
  const result = buildGroqPayload({ messages: [{ role: 'user', content: 'hi' }], max_tokens: 50000 });
  assert(result.max_tokens === 1024, `expected cap of 1024, got ${result.max_tokens}`);
});

test('max_tokens defaults to 400 when not provided', () => {
  const result = buildGroqPayload({ messages: [{ role: 'user', content: 'hi' }] });
  assert(result.max_tokens === 400, `expected default of 400, got ${result.max_tokens}`);
});

test('a missing image media_type falls back to image/jpeg', () => {
  const result = buildGroqPayload({
    messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', data: 'xyz' } }] }]
  });
  assert(result.messages[0].content[0].image_url.url.startsWith('data:image/jpeg;base64,'), 'should default to image/jpeg when media_type is missing');
});

console.log('\nextractResponseText()');

test('extracts the assistant message text from a normal Groq response', () => {
  const result = extractResponseText({
    choices: [{ message: { role: 'assistant', content: 'Here is your insight.' } }]
  });
  assert(result.content[0].type === 'text', 'should wrap as a text content block');
  assert(result.content[0].text === 'Here is your insight.', 'should extract the message content verbatim');
});

test('returns an empty string (not a crash) when choices is missing', () => {
  const result = extractResponseText({});
  assert(result.content[0].text === '', 'missing choices should yield empty text, not throw');
});

test('returns an empty string when choices is an empty array', () => {
  const result = extractResponseText({ choices: [] });
  assert(result.content[0].text === '', 'empty choices array should yield empty text, not throw');
});

test('handles a fully malformed/null response object without throwing', () => {
  const result = extractResponseText(null);
  assert(result.content[0].text === '', 'null input should yield empty text, not throw');
});

console.log(`\n${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
