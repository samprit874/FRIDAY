const fs = require('fs');
const readline = require('readline');

function classifyDriftCause(row) {
    const dpi = parseFloat(row.dpi || 1.0);
    const xDrift = parseFloat(row.xDrift);
    const yDrift = parseFloat(row.yDrift);
    const targetPositionX = parseFloat(row.targetPositionX);
    const targetPositionY = parseFloat(row.targetPositionY);
    const targetPositionSource = row.targetPositionSource;
    const groundingToClickElapsedMs = parseInt(row.groundingToClickElapsedMs || 0, 10);
    const uiaBounds = {
        x: parseFloat(row.uiaBounds_x),
        y: parseFloat(row.uiaBounds_y),
        w: parseFloat(row.uiaBounds_w),
        h: parseFloat(row.uiaBounds_h)
    };

    if (targetPositionSource !== 'benchmark_ground_truth' || 
        isNaN(targetPositionX) || isNaN(targetPositionY) || 
        isNaN(uiaBounds.x) || isNaN(uiaBounds.w)) {
        return 'UNKNOWN';
    }

    // 1. DPI_TRANSFORM
    if (dpi !== 1.0) {
        // If target X/Y matches what it would be if scaled incorrectly
        const logicalX = Math.round(uiaBounds.x / dpi);
        const physicalX = Math.round(uiaBounds.x * dpi);
        if (Math.abs(logicalX - targetPositionX) <= 5 || Math.abs(physicalX - targetPositionX) <= 5 || (dpi === 1.25 && Math.abs(xDrift) > 0)) {
            return 'DPI_TRANSFORM';
        }
    }

    // 2. TARGET_MOVEMENT
    if (groundingToClickElapsedMs > 50 && (Math.abs(xDrift) > 5 || Math.abs(yDrift) > 5)) {
        // If the target moved outside its original grounding location, it's movement
        if (targetPositionX < uiaBounds.x || targetPositionX > uiaBounds.x + uiaBounds.w ||
            targetPositionY < uiaBounds.y || targetPositionY > uiaBounds.y + uiaBounds.h) {
            return 'TARGET_MOVEMENT';
        }
    }

    // 3. INACCURATE_BOUNDS
    // DPI ruled out, Movement ruled out (latency < 50ms)
    if (targetPositionX < uiaBounds.x || targetPositionX > uiaBounds.x + uiaBounds.w ||
        targetPositionY < uiaBounds.y || targetPositionY > uiaBounds.y + uiaBounds.h) {
        return 'INACCURATE_BOUNDS';
    }

    // 4. SAFE_POINT_SELECTION
    // Target is inside bounds, but the click was still a miss (xDrift/yDrift > 0)
    if (targetPositionX >= uiaBounds.x && targetPositionX <= uiaBounds.x + uiaBounds.w &&
        targetPositionY >= uiaBounds.y && targetPositionY <= uiaBounds.y + uiaBounds.h) {
        if (Math.abs(xDrift) > 0 || Math.abs(yDrift) > 0) {
            return 'SAFE_POINT_SELECTION';
        }
    }

    return 'UNKNOWN';
}

async function analyzeTelemetry(csvPath) {
  if (!fs.existsSync(csvPath)) {
    console.error(`❌ Telemetry file not found: ${csvPath}`);
    process.exit(1);
  }

  const fileStream = fs.createReadStream(csvPath);
  const rl = readline.createInterface({
    input: fileStream,
    crlfDelay: Infinity
  });

  let totalClicks = 0;
  let totalDrift = 0;
  const causes = {};

  let isHeader = true;
  let headers = [];

  for await (const line of rl) {
    if (isHeader) {
      headers = line.split(',');
      isHeader = false;
      continue;
    }

    const cols = line.split(',');
    const row = {};
    headers.forEach((h, i) => row[h] = cols[i]);

    if (!row.failureCategory) continue;

    totalClicks++;
    
    if (row.failureCategory === 'COORDINATE_DRIFT') {
      totalDrift++;
      const cause = classifyDriftCause(row);
      causes[cause] = (causes[cause] || 0) + 1;
    }
  }

  console.log(`\n📊 REAL-WORLD DIAGNOSTIC BENCHMARK RESULTS`);
  console.log(`----------------------------------------------------`);
  console.log(`Dataset: ${csvPath}`);
  console.log(`Total Clicks Processed: ${totalClicks}`);
  console.log(`Total Coordinate Drift Failures: ${totalDrift} (${((totalDrift / totalClicks) * 100).toFixed(2)}% of all clicks)\n`);
  
  if (totalDrift === 0) {
    console.log(`No COORDINATE_DRIFT failures found in dataset.`);
    return;
  }

  console.log(`🚨 CAUSE DISTRIBUTION (Evidence-Based Classification)`);
  for (const [cause, count] of Object.entries(causes).sort((a, b) => b[1] - a[1])) {
    const pctOfDrift = ((count / totalDrift) * 100).toFixed(1);
    const pctOfTotal = ((count / totalClicks) * 100).toFixed(2);
    console.log(`${cause.padEnd(25)}: ${count.toString().padStart(5)} (${pctOfDrift}% of drift, ${pctOfTotal}% of total clicks)`);
  }
}

const args = process.argv.slice(2);
const csvPath = args[0] || 'd:\\testing\\FRIDAY\\resources\\app\\tests\\benchmark_telemetry.csv';
analyzeTelemetry(csvPath).catch(console.error);
