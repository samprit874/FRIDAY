/**
 * Test: screen_share_guard_v2.test.cjs
 * Comprehensive validation for screen sharing guard logic:
 * 1. Checks implementation directly from dist/server.cjs.
 * 2. Conceptual, pricing, and tricky follow-up questions must NEVER trigger screen sharing.
 * 3. Questions without explicit screen keywords ('screen', 'display', 'monitor') must NEVER trigger screen sharing.
 * 4. Stale intents (> 7 seconds) must NEVER trigger screen sharing.
 * 5. Fresh explicit screen requests ('share screen', 'look at my screen') are correctly allowed.
 * 6. Checks verified flag in dist/server.cjs and dist/index.html.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const serverSrc = fs.readFileSync(path.join(__dirname, '../dist/server.cjs'), 'utf8');
const indexHtml = fs.readFileSync(path.join(__dirname, '../dist/index.html'), 'utf8');

// Extract isExplicitScreenShareIntent directly from dist/server.cjs
const fnMatch = serverSrc.match(/function isExplicitScreenShareIntent\([\s\S]*?\n\}/);
if (!fnMatch) {
  throw new Error('Could not extract isExplicitScreenShareIntent from dist/server.cjs');
}
const isExplicitScreenShareIntent = new Function(fnMatch[0] + '; return isExplicitScreenShareIntent;')();

console.log('--- Test Suite 1: Conceptual & Pricing Questions Blocked ---');
const blockedConceptualAndPricing = [
  "are all of these models free ? ",
  "are all of these models free?",
  "is deepseek free to use?",
  "how much do these models cost?",
  "are any of these models open source?",
  "why is deepseek r1 so good?",
  "can you explain quantum entanglement?",
  "what is the difference between gpt-4o and deepseek-v3?",
  "how does backpropagation work in neural networks?",
  "give me a tricky riddle",
  "Friday, list the available OpenAI and DeepSeek models.",
  "why you turned it on",
  "why did you turn it on",
  "what is the price of openai api?",
  "tell me a joke about AI"
];

for (const q of blockedConceptualAndPricing) {
  const res = isExplicitScreenShareIntent(q, Date.now());
  assert.strictEqual(res, false, `Expected query to be BLOCKED: "${q}"`);
  console.log(`  ✓ Blocked: "${q}"`);
}

console.log('\n--- Test Suite 2: Empty, Null, Stale, or Non-Screen Inputs Blocked ---');
const blockedGeneral = [
  "",
  "   ",
  null,
  undefined,
  "hello friday",
  "how are you doing today?",
  "open youtube",
  "play some music",
  "what time is it?"
];

for (const q of blockedGeneral) {
  const res = isExplicitScreenShareIntent(q, Date.now());
  assert.strictEqual(res, false, `Expected input to be BLOCKED: "${q}"`);
  console.log(`  ✓ Blocked empty/general: "${q}"`);
}

console.log('\n--- Test Suite 3: Explicit Screen Directives Allowed ---');
const allowedScreenDirectives = [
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

for (const q of allowedScreenDirectives) {
  const res = isExplicitScreenShareIntent(q, Date.now());
  assert.strictEqual(res, true, `Expected directive to be ALLOWED: "${q}"`);
  console.log(`  ✓ Allowed: "${q}"`);
}

console.log('\n--- Test Suite 4: Negations Blocked ---');
const negations = [
  "don't share screen",
  "stop sharing",
  "stop screen share",
  "turn off screen vision",
  "hide screen"
];

for (const q of negations) {
  const res = isExplicitScreenShareIntent(q, Date.now());
  assert.strictEqual(res, false, `Expected negation to be BLOCKED: "${q}"`);
  console.log(`  ✓ Negated: "${q}"`);
}

console.log('\n--- Test Suite 5: 7-Second Freshness Window ---');
const freshTime = Date.now() - 3000; // 3 seconds ago
const staleTime = Date.now() - 8000; // 8 seconds ago
assert.strictEqual(isExplicitScreenShareIntent("Friday, share screen", freshTime), true, "Fresh (3s) directive must be ALLOWED");
assert.strictEqual(isExplicitScreenShareIntent("Friday, share screen", staleTime), false, "Stale (8s) directive must be BLOCKED");
console.log('  ✓ Fresh directive (3s ago): ALLOWED');
console.log('  ✓ Stale directive (8s ago): BLOCKED');

console.log('\n--- Test Suite 6: Verified Handshake in server.cjs & index.html ---');
assert(serverSrc.includes('clientWs.send(JSON.stringify({ type: "startScreenShare", verified: true }));'), 'server.cjs must send verified: true');
console.log('  ✓ server.cjs sends verified: true on startScreenShare');

assert(indexHtml.includes('if (parsed.verified !== true)'), 'index.html must verify verified: true before startScreenShare');
console.log('  ✓ index.html rejects unverified startScreenShare messages');

assert(serverSrc.includes('resolveCurrentVoiceTurn'), 'server.cjs must have resolveCurrentVoiceTurn to avoid race conditions');
console.log('  ✓ server.cjs has centralized resolveCurrentVoiceTurn');

console.log('\nAll 6 test suites passed 100% cleanly!');
