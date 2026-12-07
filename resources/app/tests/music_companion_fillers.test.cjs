const assert = require('assert');
const fs = require('fs');
const path = require('path');

console.log("=== Testing Music Command Companion Fillers & Zero-Delay Voice Dispatch ===");

const serverPath = path.resolve(__dirname, '../dist/server.cjs');
const serverContent = fs.readFileSync(serverPath, 'utf8');

// Test 1: getCommandCompanionFiller includes user requested variations including "Ummmmm, hold a sec..."
assert(
  serverContent.includes("Ummmmm, hold a sec..."),
  "getCommandCompanionFiller must include 'Ummmmm, hold a sec...' filler phrase"
);
console.log("✔ Test 1 passed: getCommandCompanionFiller includes 'Ummmmm, hold a sec...'");

// Test 2: playMusic sends companion filler tool response immediately before playAndVerify in background
const playMusicMatch = serverContent.match(/isSpotifyRequest \|\| isGeneralMusicQuery[\s\S]*?session\.sendToolResponse\(\{[\s\S]*?spokenFiller[\s\S]*?mediaController\.playAndVerify/);
assert(
  playMusicMatch !== null,
  "playMusic must send tool response with spokenFiller immediately before invoking mediaController.playAndVerify in background"
);
console.log("✔ Test 2 passed: playMusic dispatches companion filler immediately before background playAndVerify");

// Test 3: mediaControl for play/resume/start dispatches companion filler immediately before background playAndVerify
const mediaControlMatch = serverContent.match(/action === "play" \|\| action === "resume" \|\| action === "start"[\s\S]*?session\.sendToolResponse\(\{[\s\S]*?spokenFiller[\s\S]*?mediaController\.playAndVerify/);
assert(
  mediaControlMatch !== null,
  "mediaControl must send tool response with spokenFiller immediately before invoking mediaController.playAndVerify in background"
);
console.log("✔ Test 3 passed: mediaControl play/resume dispatches companion filler immediately before background playAndVerify");

// Test 4: YouTube Music and other services also dispatch immediate filler
assert(
  serverContent.includes('getCommandCompanionFiller("playing", `"${query || \'music\'}" on YouTube Music`)'),
  "playMusic YouTube Music branch must dispatch companion filler immediately"
);
console.log("✔ Test 4 passed: YouTube Music dispatches companion filler immediately");

console.log("\nAll Music Command Companion Filler tests passed successfully!");
