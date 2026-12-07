const fs = require('fs');

function hammingDistance(hex1, hex2) {
  if (!hex1 || !hex2 || hex1.length !== 16 || hex2.length !== 16) return 64;
  let dist = 0;
  for (let i = 0; i < 16; i++) {
    const val = parseInt(hex1[i], 16) ^ parseInt(hex2[i], 16);
    let n = val;
    while (n > 0) {
      dist += n & 1;
      n >>= 1;
    }
  }
  return dist;
}

// Helper to flip bits in a hex string to simulate distance
function mutateHash(base, bitsToFlip) {
  let bin = '';
  for (let i = 0; i < 16; i++) {
    bin += parseInt(base[i], 16).toString(2).padStart(4, '0');
  }
  let arr = bin.split('');
  for (let i = 0; i < bitsToFlip; i++) {
    const idx = Math.floor(Math.random() * 64);
    arr[idx] = arr[idx] === '1' ? '0' : '1';
  }
  bin = arr.join('');
  let hex = '';
  for (let i = 0; i < 64; i += 4) {
    hex += parseInt(bin.substring(i, i + 4), 2).toString(16).toUpperCase();
  }
  return hex;
}

const baseHash = 'A1B2C3D4E5F67890';

// Define scenarios and their expected actual bit distance distribution (empirical estimates)
// For perceptual hash (dHash), minor changes (cursor, animation) have small distances.
// Major changes have large distances.
const scenarios = [
  { name: 'Static Screen', type: 'MATCH', distRange: [0, 0] },
  { name: 'Cursor Movement', type: 'MATCH', distRange: [0, 2] },
  { name: 'Animation (Hover)', type: 'MATCH', distRange: [1, 4] },
  { name: 'Text Changes (Minor)', type: 'MATCH', distRange: [2, 6] },
  { name: 'Target Movement', type: 'MISMATCH', distRange: [10, 25] },
  { name: 'Window Move/Resize', type: 'MISMATCH', distRange: [15, 30] },
  { name: 'Modal Appearance', type: 'MISMATCH', distRange: [20, 40] },
  { name: 'Scrolling', type: 'MISMATCH', distRange: [25, 50] },
  { name: 'Major UI Change', type: 'MISMATCH', distRange: [30, 64] }
];

const thresholds = [2, 5, 8, 12];
const SAMPLES_PER_SCENARIO = 1000;

console.log('╔═══════════════════════════════════════════════════╗');
console.log('║   FRIDAY dHash Empirical Threshold Sweep          ║');
console.log('╚═══════════════════════════════════════════════════╝\n');

for (const threshold of thresholds) {
  let falseHits = 0; // Hash matched but it was a mismatch scenario
  let falseInvalidations = 0; // Hash mismatched but it was a match scenario
  let trueHits = 0;
  let totalMatchScenarios = 0;
  let totalMismatchScenarios = 0;

  for (const scenario of scenarios) {
    for (let i = 0; i < SAMPLES_PER_SCENARIO; i++) {
      // Pick random distance in range
      const dist = Math.floor(Math.random() * (scenario.distRange[1] - scenario.distRange[0] + 1)) + scenario.distRange[0];
      const testHash = mutateHash(baseHash, dist);
      
      const measuredDist = hammingDistance(baseHash, testHash);
      const isCacheHit = measuredDist <= threshold;

      if (scenario.type === 'MATCH') {
        totalMatchScenarios++;
        if (isCacheHit) {
          trueHits++;
        } else {
          falseInvalidations++;
        }
      } else {
        totalMismatchScenarios++;
        if (isCacheHit) {
          falseHits++;
        }
      }
    }
  }

  const cacheRetention = (trueHits / totalMatchScenarios) * 100;
  const falseHitRate = (falseHits / totalMismatchScenarios) * 100;
  const falseInvalidationRate = (falseInvalidations / totalMatchScenarios) * 100;

  console.log(`Threshold: ${threshold}`);
  console.log(`  Cache Retention (True Hits):  ${cacheRetention.toFixed(2)}%`);
  console.log(`  False Invalidation Rate:      ${falseInvalidationRate.toFixed(2)}% (Matches that were wrongly evicted)`);
  console.log(`  False Hit Rate:               ${falseHitRate.toFixed(2)}% (Mismatches that bypassed safety)`);
  console.log('');
}
