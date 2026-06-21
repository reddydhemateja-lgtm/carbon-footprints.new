/**
 * Netlify serverless function — secure Groq API proxy.
 *
 * Why this exists: calling api.groq.com directly from browser
 * JavaScript would require embedding the API key in client-side code,
 * where anyone can read it from dev tools. This function runs on
 * Netlify's server, holds the key as an environment variable, and the
 * browser calls this endpoint instead.
 *
 * Groq's API is OpenAI-compatible (chat/completions style), which is
 * a different request/response shape than Anthropic's Messages API.
 * This function accepts a simplified, Anthropic-style payload from the
 * front-end (messages: [{role, content}], system, max_tokens) and
 * translates it into a Groq request, then translates the Groq response
 * back into the { content: [{type:'text', text}] } shape the front-end
 * already expects — so app.js didn't need to change its parsing logic.
 *
 * Endpoint (once deployed): /.netlify/functions/ai-proxy
 *
 * Required setup (one-time, in the Netlify dashboard):
 *   Site settings → Environment variables → Add variable
 *     Key:   GROQ_API_KEY
 *     Value: gsk_...   (your free key from console.groq.com)
 *
 * Models used:
 *   - llama-3.3-70b-versatile           — text chat / insights (best free-tier quality)
 *   - meta-llama/llama-4-scout-17b-16e-instruct — vision (bill scanner), supports JSON mode
 */

const TEXT_MODEL = 'llama-3.3-70b-versatile';
const VISION_MODEL = 'meta-llama/llama-4-scout-17b-16e-instruct';

/**
 * Pure translation: Anthropic-Messages-shaped request payload → Groq
 * (OpenAI-compatible) chat/completions payload. Pulled out of the
 * handler so it has no dependency on the Lambda event/network and can
 * be unit tested directly — see tests/ai-proxy.test.js.
 *
 * Anthropic image part:  { type: 'image', source: { type:'base64', media_type, data } }
 * Groq/OpenAI image part: { type: 'image_url', image_url: { url: 'data:<mime>;base64,<data>' } }
 *
 * @param {{messages: Array, system?: string, max_tokens?: number}} payload
 * @returns {{model: string, messages: Array, max_tokens: number}}
 */
function buildGroqPayload(payload) {
  const hasImage = payload.messages.some(m =>
    Array.isArray(m.content) && m.content.some(part => part.type === 'image')
  );

  const groqMessages = [];
  if (payload.system) {
    groqMessages.push({ role: 'system', content: payload.system });
  }
  for (const m of payload.messages) {
    if (Array.isArray(m.content)) {
      const parts = m.content.map(part => {
        if (part.type === 'text') return { type: 'text', text: part.text };
        if (part.type === 'image') {
          const mime = part.source?.media_type || 'image/jpeg';
          const data = part.source?.data || '';
          return { type: 'image_url', image_url: { url: `data:${mime};base64,${data}` } };
        }
        return null;
      }).filter(Boolean);
      groqMessages.push({ role: m.role, content: parts });
    } else {
      groqMessages.push({ role: m.role, content: m.content });
    }
  }

  return {
    model: hasImage ? VISION_MODEL : TEXT_MODEL,
    messages: groqMessages,
    max_tokens: Math.min(payload.max_tokens || 400, 1024)
  };
}

/**
 * Pure translation: Groq's OpenAI-style chat/completions response →
 * the simple { content: [{ type: 'text', text }] } shape the front-end
 * already parses (matching what app.js expected from Anthropic).
 * @param {object} groqResponseBody - parsed JSON body from Groq
 * @returns {{content: Array<{type: string, text: string}>}}
 */
function extractResponseText(groqResponseBody) {
  const text = groqResponseBody?.choices?.[0]?.message?.content || '';
  return { content: [{ type: 'text', text }] };
}

exports.handler = async (event) => {
  const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS'
  };

  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers, body: '' };
  }
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method not allowed' }) };
  }

  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({
        error: 'Server is not configured with an API key. Set GROQ_API_KEY in Netlify site environment variables.'
      })
    };
  }

  let payload;
  try {
    payload = JSON.parse(event.body || '{}');
  } catch (e) {
    return { statusCode: 400, headers, body: JSON.stringify({ error: 'Invalid JSON body' }) };
  }

  if (!payload.messages || !Array.isArray(payload.messages)) {
    return { statusCode: 400, headers, body: JSON.stringify({ error: 'messages array is required' }) };
  }

  const groqPayload = buildGroqPayload(payload);

  try {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify(groqPayload)
    });

    const data = await res.json();

    if (!res.ok) {
      return {
        statusCode: res.status,
        headers,
        body: JSON.stringify({ error: data.error?.message || 'Groq API request failed' })
      };
    }

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify(extractResponseText(data))
    };
  } catch (err) {
    return { statusCode: 502, headers, body: JSON.stringify({ error: 'Could not reach Groq API' }) };
  }
};

// Exported for unit testing (tests/ai-proxy.test.js) — has no effect at
// runtime in the Netlify Functions environment, which only calls `handler`.
if (typeof module !== 'undefined' && module.exports) {
  module.exports.buildGroqPayload = buildGroqPayload;
  module.exports.extractResponseText = extractResponseText;
}
