/**
 * Test: screen_share_guard.test.cjs
 * Validates that informational queries (specifically listing AI models) never trigger
 * screen sharing, and that explicit screen requests are strictly required.
 */
const assert = require('assert');

// Logic under test: refined isExplicitScreenShareIntent
function isExplicitScreenShareIntent(text, timestamp = 0, isScreenSharingActive = false) {
  if (!text || typeof text !== "string") return false;
  const clean = text.toLowerCase().trim();
  if (!clean) return false;

  // 1. Freshness check: if timestamp provided, request must have occurred within the last 30 seconds
  if (timestamp && Date.now() - timestamp > 30000) {
    return false;
  }

  // 2. Explicit negation or cancellation: e.g. "don't activate", "don't share", "stop sharing"
  if (/\b(?:don'?t|do\s+not|never|stop|disable|deactivate|turn\s+off|close|hide|cancel|won'?t)\s+(?:activate|start|share|look|see|analy[sz]e|open)?\s*(?:screen\s*shar(?:e|ing)|screen\s*vision|my\s+screen|the\s+screen|screen|it)\b/i.test(clean) ||
      /\bdon'?t\s+activate\b/i.test(clean) ||
      /\bno\s+screen\s*shar(?:e|ing)\b/i.test(clean) ||
      /\bstop\s+(?:sharing|screen\s*share|screen\s*vision)\b/i.test(clean) ||
      /\bwhy\s+(?:did\s+you|you)\s+turn(?:ed)?\s+it\s+on\b/i.test(clean)) {
    return false;
  }

  // 2.2. Strict Negative Blacklist: Informational Q&A, AI models, and email/calendar queries NEVER trigger screen share
  const isInformationalQuery = /\b(?:model|models|openai|deepseek|chatgpt|gpt|claude|gemini|llm|ai)\b/i.test(clean) ||
                               /\b(?:list|tell\s+me|explain|how\s+to|what\s+is|what\s+are|who\s+is|define|meaning|joke|weather)\b/i.test(clean) ||
                               /\b(?:email|emails|calendar|events|schedule|github|notification)\b/i.test(clean);

  const hasExplicitScreenKeyword = /\b(?:screen|screenshare|display|monitor)\b/i.test(clean);

  // If it's an informational query without explicit screen keywords, block immediately!
  if (isInformationalQuery && !hasExplicitScreenKeyword) {
    return false;
  }

  // 2.5. If screen sharing is ALREADY active, visual element clicking / inspection questions are permitted
  if (isScreenSharingActive) {
    if (/\b(?:click|open|tap|press|select|play)\b/i.test(clean) &&
        /\b(?:link|image|picture|photo|thumbnail|button|tab|video|result|element|card|item|first|second|third|\d+(?:st|nd|rd|th))\b/i.test(clean)) {
      return true;
    }
  }

  // 3. Screen keywords are MANDATORY to START screen share:
  if (!hasExplicitScreenKeyword) {
    return false;
  }

  // 4. Must match explicit request to ACTIVATE, SEE, or ANALYZE the screen:
  const isDirectPhrase = /\b(?:screen\s*vision|screen\s*shar(?:e|ing))\b/i.test(clean);

  const isActivateIntent = /\b(?:activate|start|turn\s+on|enable|begin|launch|open|resume)\s+(?:my\s+|the\s+|this\s+)?(?:screen(?:\s+shar(?:e|ing)|\s+vision)?|display|monitor)\b/i.test(clean) ||
                           /\b(?:share|shar(?:e|ing))\s+(?:my\s+|the\s+)?(?:screen|display|monitor)\b/i.test(clean) ||
                           /\b(?:screen\s+share\s+(?:on|start|activate))\b/i.test(clean);

  const isSeeIntent = /\b(?:look\s+at|take\s+a\s+look\s+at|have\s+a\s+look\s+at|see|check|view|watch|glance\s+at)\s+(?:what(?:'s|\s+is)\s+on\s+)?(?:my|the|this|current)?\s*(?:screen|display|monitor)\b/i.test(clean) ||
                      /\b(?:can\s+you\s+)?see\s+(?:what(?:'s|\s+is)\s+on\s+)?(?:my|the|this|current)?\s*(?:screen|display|monitor)\b/i.test(clean) ||
                      /\bwhat(?:'s|\s+is)\s+on\s+(?:my|the|this|current)?\s*(?:screen|display|monitor)\b/i.test(clean) ||
                      /\bshow\s+(?:you\s+)?(?:my|the)\s+screen\b/i.test(clean) ||
                      /\b(?:what\s+do\s+you\s+see|do\s+you\s+see)\s+(?:on\s+)?(?:my\s+screen|the\s+screen|screen|display|monitor)\b/i.test(clean);

  const isAnalyzeIntent = /\b(?:analy[sz]e|inspect|examine|read|scan|summarize|ocr|explain)\s+(?:what(?:'s|\s+is)\s+on\s+)?(?:my|the|this|current|whole|entire)?\s*(?:screen|display|monitor|window)\b/i.test(clean) ||
                          /\bexplain\s+(?:what(?:'s|\s+is)\s+on\s+)(?:my|the|this|current)?\s*(?:screen|display|monitor)\b/i.test(clean) ||
                          /\bcheck\s+(?:my|the|this)?\s*screen\s+for\b/i.test(clean);

  return isDirectPhrase || isActivateIntent || isSeeIntent || isAnalyzeIntent;
}

// Suite 1: Informational queries MUST return false
console.log('--- Test Suite 1: Informational Queries Blocked ---');
const blockedQueries = [
  "Friday, list the available OpenAI and DeepSeek models.",
  "list the available OpenAI and DeepSeek models",
  "what models are available for OpenAI?",
  "list all models",
  "why you turned it on",
  "why did you turn it on",
  "tell me what DeepSeek is",
  "explain quantum computing",
  "what is the weather today?",
  "check my unread emails"
];

for (const q of blockedQueries) {
  const result = isExplicitScreenShareIntent(q, Date.now(), false);
  assert.strictEqual(result, false, `Expected query to be BLOCKED: "${q}"`);
  console.log(`  ✓ Blocked: "${q}"`);
}

// Suite 2: Explicit screen requests MUST return true
console.log('\n--- Test Suite 2: Explicit Screen Requests Allowed ---');
const allowedQueries = [
  "Friday, share screen",
  "turn on screen share",
  "start screen share",
  "activate screen vision",
  "can you see my screen?",
  "look at my screen and tell me what you see",
  "what is on my screen right now?",
  "analyze my screen",
  "read my screen"
];

for (const q of allowedQueries) {
  const result = isExplicitScreenShareIntent(q, Date.now(), false);
  assert.strictEqual(result, true, `Expected query to be ALLOWED: "${q}"`);
  console.log(`  ✓ Allowed: "${q}"`);
}

// Suite 3: Negations and cancellations MUST return false
console.log('\n--- Test Suite 3: Negations Blocked ---');
const negationQueries = [
  "don't share screen",
  "turn off screen vision",
  "stop sharing",
  "stop screen share",
  "hide screen"
];

for (const q of negationQueries) {
  const result = isExplicitScreenShareIntent(q, Date.now(), false);
  assert.strictEqual(result, false, `Expected negation to be BLOCKED: "${q}"`);
  console.log(`  ✓ Negated: "${q}"`);
}

console.log('\nAll screen share guard unit tests passed successfully!');
