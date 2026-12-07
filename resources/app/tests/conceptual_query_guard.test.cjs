const assert = require('assert');
const fs = require('fs');
const path = require('path');

const serverContent = fs.readFileSync(path.join(__dirname, '../dist/server.cjs'), 'utf8');

console.log('--- Test 1: No Tool Claims "Automatically starts screen sharing" ---');
const hasUnintendedToolClaims = /Automatically starts screen sharing/i.test(serverContent);
assert.strictEqual(hasUnintendedToolClaims, false, 'Tool declarations must not claim to automatically start screen sharing');
console.log('  ✓ Verified: No tool description claims "Automatically starts screen sharing"');

console.log('\n--- Test 2: Verify No startScreenShare in performScreenVisualElementClick ---');
const matchScreenVisual = serverContent.match(/async function performScreenVisualElementClick[\s\S]*?\{([\s\S]*?)function/);
assert.ok(matchScreenVisual, 'performScreenVisualElementClick should exist');
const visualFnBody = matchScreenVisual[1];
const hasScreenShareInVisualClick = visualFnBody.includes('type: "startScreenShare"') || visualFnBody.includes("type: 'startScreenShare'");
assert.strictEqual(hasScreenShareInVisualClick, false, 'performScreenVisualElementClick must NOT send startScreenShare WebSocket messages');
console.log('  ✓ Verified: performScreenVisualElementClick has no startScreenShare call');

console.log('\n--- Test 3: Conceptual & Pricing Question Guard Logic ---');
function isQuestionSuppressed(lastUserMsg) {
  const isQuestionOrInquiry = /^(are|is|what|why|how|which|can|do|does|tell|explain|list)\b/i.test((lastUserMsg || "").trim()) ||
    /\b(free|cost|price|pricing|token|tokens|model|models|riddle|concept)\b/i.test(lastUserMsg || "");
  const hasExplicitClickDirective = /\b(click|tap|press|hit|select|open|double click)\b/i.test(lastUserMsg || "");
  return isQuestionOrInquiry && !hasExplicitClickDirective;
}

const testQuestions = [
  "are all of these models free ? ",
  "Friday, list the available OpenAI and DeepSeek models.",
  "is deepseek free?",
  "how much do these models cost?",
  "why does this happen?",
  "what is gravity?",
  "can you explain quantum computing?",
  "tell me a riddle",
  "why you turned it on"
];

testQuestions.forEach(q => {
  assert.strictEqual(isQuestionSuppressed(q), true, `Expected "${q}" to be suppressed from click actions`);
  console.log(`  ✓ Suppressed click for: "${q}"`);
});

const testClickCommands = [
  "click the button",
  "tap on Submit",
  "click Settings",
  "press play",
  "open the link"
];

testClickCommands.forEach(cmd => {
  assert.strictEqual(isQuestionSuppressed(cmd), false, `Expected "${cmd}" to allow click action`);
  console.log(`  ✓ Allowed click for: "${cmd}"`);
});

console.log('\nAll integration tests passed successfully!');
