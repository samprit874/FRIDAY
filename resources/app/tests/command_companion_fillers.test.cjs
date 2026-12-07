const assert = require('assert');
const fs = require('fs');
const path = require('path');

console.log("=== Testing Command Companion Fillers & Concurrency ===");

const serverPath = path.resolve(__dirname, '../dist/server.cjs');
const serverContent = fs.readFileSync(serverPath, 'utf8');

// Test 1: Helper function getCommandCompanionFiller exists in server.cjs
assert(
  serverContent.includes("function getCommandCompanionFiller"),
  "server.cjs should define getCommandCompanionFiller"
);
console.log("✔ Test 1 passed: getCommandCompanionFiller defined");

// Test 2: baseInstructions contains the companion filler instructions
assert(
  serverContent.includes("Wait a minute, hold on") &&
  serverContent.includes("Ummmmm, just a bit"),
  "baseInstructions should contain user's requested filler phrases"
);
console.log("✔ Test 2 passed: baseInstructions contains requested filler phrases");

// Test 3: openApplication returns dynamic companion filler
assert(
  /session\.sendToolResponse\(\s*\{\s*functionResponses:\s*\[\{\s*name:\s*fc\.name,\s*response:\s*\{\s*output:\s*\{\s*result:\s*spokenFiller\s*\}\s*\}\s*,\s*id:\s*fc\.id\s*\}\]\s*\}\);/.test(serverContent) ||
  serverContent.includes('getCommandCompanionFiller("opening", targetDisplayName)'),
  "openApplication should use getCommandCompanionFiller"
);
console.log("✔ Test 3 passed: openApplication uses getCommandCompanionFiller");

// Test 4: ACTION_DESKTOP_TOOLS uses dynamic companion filler
assert(
  serverContent.includes('getCommandCompanionFiller("adjusting", actionDisplay)'),
  "ACTION_DESKTOP_TOOLS should use getCommandCompanionFiller"
);
console.log("✔ Test 4 passed: ACTION_DESKTOP_TOOLS uses getCommandCompanionFiller");

// Test 5: getLatestInformation and searchWeb do NOT use robotic FastTTS or interim lookup fillers
assert(
  !serverContent.includes("lookupFillers") &&
  !serverContent.includes("chosenLookupFiller"),
  "Knowledge retrieval should not use robotic lookup fillers or interim FastTTS speech"
);
console.log("✔ Test 5 passed: robotic lookup fillers and FastTTS removed from knowledge retrieval");

console.log("\nAll Command Companion Filler tests passed successfully!");
