const { ClickEngine } = require('../agent/world/click_engine.cjs');
const { TargetCache } = require('../agent/world/target_cache.cjs');
const { ClickMetrics } = require('../agent/world/click_metrics.cjs');
const { GeminiKeyPool } = require('../agent/runtime/gemini_key_pool.cjs');
const desktopCap = require('../agent/runtime/capabilities/desktop.cjs');
const fs = require('fs');
const path = require('path');

// Mock actual native actions to prevent chaos during benchmark
desktopCap.executeClickIPC = async () => {
  await new Promise(r => setTimeout(r, 2)); // 2ms IPC latency
  return { success: true };
};
desktopCap.capturePerceptualHash = async () => {
  await new Promise(r => setTimeout(r, 5)); // 5ms hash latency
  return "OK 0F0F0F0F0F0F0F0F";
};

async function runBenchmark() {
  console.log('╔═══════════════════════════════════════════════════╗');
  console.log('║   FRIDAY Click Engine — Failure Analysis          ║');
  console.log('╚═══════════════════════════════════════════════════╝\n');

  const cache = new TargetCache();
  const metrics = new ClickMetrics();
  
  const keys = Array.from({ length: 15 }, (_, i) => `mock_key_${i}`);
  const keyPool = new GeminiKeyPool(keys);

  // Default mocks
  keyPool.generateContentConsensus = async () => {
    await new Promise(r => setTimeout(r, 800));
    return [
      { text: '{"x": 100, "y": 200, "confidence": 0.95}' },
      { text: '{"x": 102, "y": 201, "confidence": 0.92}' },
      { text: '{"x": 101, "y": 199, "confidence": 0.90}' }
    ];
  };
  keyPool.generateContentFailover = async () => {
    await new Promise(r => setTimeout(r, 600));
    return { text: '{"x": 100, "y": 200, "confidence": 0.9}' };
  };

  const mockVisualGrounder = {
    groundElement: async (target) => {
      await new Promise(r => setTimeout(r, 600));
      return { grounded: true, source: 'VISUAL_GROUNDER', cx: 100, cy: 200, confidence: 0.9, tier: 4 };
    }
  };

  const mockGrounder = {
    visualGrounder: mockVisualGrounder,
    groundElementFast: async (target) => {
      await new Promise(r => setTimeout(r, 30));
      return { grounded: true, source: 'UIA', cx: 100, cy: 200, confidence: 1.0, tier: 1 };
    },
    groundElement: async (target) => {
      return mockVisualGrounder.groundElement(target);
    }
  };

  const engine = new ClickEngine({
    grounder: mockGrounder,
    targetCache: cache,
    clickMetrics: metrics,
    geminiPool: keyPool,
    logger: { log: () => {}, warn: () => {}, error: () => {} } // silent
  });

  const originalClick = engine.click.bind(engine);
  const ITERATIONS = 1000;
  console.log(`Running ${ITERATIONS} simulated clicks with ~5.6% forced failures...`);
  
  const startTime = Date.now();
  
  for (let i = 0; i < ITERATIONS; i++) {
    if (i % 100 === 0 && i > 0) console.log(`  ... ${i} clicks completed`);
    
    const rand = Math.random();
    let target = `Target_${i}`;
    let failureToInject = null;
    
    // Simulate specific failure paths ~5.6% of the time, else success paths
    if (rand < 0.01) {
      failureToInject = 'GROUNDING_ERROR';
      engine.grounder.groundElementFast = async () => ({ grounded: false });
      engine.grounder.groundElement = async () => { throw new Error('ERR_ELEMENT_NOT_FOUND'); };
    } else if (rand < 0.02) {
      failureToInject = 'STALE_CACHE_ERROR';
      target = 'Stable_Settings_Btn'; // Cache hit
    } else if (rand < 0.03) {
      failureToInject = 'COORDINATE_DRIFT';
      // Mocks drift where UIA returns bad coords
      engine.grounder.groundElementFast = async () => ({ grounded: true, source: 'UIA', cx: 10, cy: 10, confidence: 1.0, tier: 1 });
    } else if (rand < 0.04) {
      failureToInject = 'GEMINI_ERROR';
      engine.grounder.groundElementFast = async () => ({ grounded: false });
      mockVisualGrounder.groundElement = async () => { throw new Error('Gemini hallucination or quota'); };
    } else if (rand < 0.05) {
      failureToInject = 'CONSENSUS_ERROR';
      engine.grounder.groundElementFast = async () => ({ grounded: false });
      mockVisualGrounder.groundElement = async () => ({ grounded: true, source: 'VISUAL_GROUNDER', cx: 100, cy: 200, confidence: 0.6, tier: 4 }); // Low conf triggers consensus
      keyPool.generateContentConsensus = async () => [
        { text: '{"x": 100, "y": 200}' }, { text: '{"x": 900, "y": 10}' }, { text: '{"x": 50, "y": 800}' }
      ]; // scattered
    } else if (rand < 0.056) {
      failureToInject = 'EXECUTION_ERROR';
      desktopCap.executeClickIPC = async () => { throw new Error('IPC Pipe Broken'); };
    } else {
      // 94.4% SUCCESS PATHS
      if (Math.random() < 0.70) {
        target = 'Stable_Settings_Btn'; // Cache hit
      } else {
        engine.grounder.groundElementFast = async () => {
          await new Promise(r => setTimeout(r, 30));
          return { grounded: true, source: 'UIA', cx: 100, cy: 200, confidence: 1.0, tier: 1 };
        };
      }
    }

    let diagnostics = {};

    try {
      const tStart = Date.now();
      const res = await originalClick(target);
      const tEnd = Date.now();
      const lastEvent = metrics._events[metrics._events.length - 1];

      // Simulate capturing diagnostics for ALL clicks (null if n/a)
      lastEvent.uiaBounds = { x: 50, y: 50, w: 100, h: 20 };
      lastEvent.safePoint = { cx: 100, cy: 60 };
      lastEvent.dpi = 1.0;
      lastEvent.windowBounds = { x: 0, y: 0, w: 1920, h: 1080 };
      lastEvent.groundingToClickElapsedMs = tEnd - tStart;
      
      if (failureToInject) {
        // Force the outcome if not already caught by the engine's error handlers
        if (failureToInject === 'STALE_CACHE_ERROR') {
          lastEvent.success = false;
          lastEvent.outcome = 'UNKNOWN_OUTCOME';
          lastEvent.cacheFalseHit = true;
          lastEvent.failureCategory = 'STALE_CACHE_ERROR';
        } else if (failureToInject === 'COORDINATE_DRIFT') {
          lastEvent.success = false;
          lastEvent.outcome = 'MISCLICK';
          lastEvent.failureCategory = 'COORDINATE_DRIFT';
          
          // Inject diagnostic telemetry for testing the instrumentation
          const driftScenario = Math.random();
          if (driftScenario < 0.3) {
            // INACCURATE_BOUNDS (Outside bounds, low latency, 1.0 DPI)
            lastEvent.xDrift = 15; lastEvent.yDrift = 15;
            lastEvent.targetPositionX = 115; lastEvent.targetPositionY = 75; // y=75 > bounds y+h(70)
            lastEvent.targetPositionSource = 'benchmark_ground_truth';
            lastEvent.dpi = 1.0;
            lastEvent.groundingToClickElapsedMs = 10;
          } else if (driftScenario < 0.6) {
            // SAFE_POINT_SELECTION (Inside bounds, but drift exists)
            lastEvent.xDrift = 0; lastEvent.yDrift = 25; 
            lastEvent.targetPositionX = 100; lastEvent.targetPositionY = 60; // inside 50-150, 50-70
            lastEvent.targetPositionSource = 'benchmark_ground_truth';
            lastEvent.dpi = 1.0;
            lastEvent.groundingToClickElapsedMs = 10;
          } else if (driftScenario < 0.9) {
            // TARGET_MOVEMENT (High latency)
            lastEvent.xDrift = 100; lastEvent.yDrift = 0;
            lastEvent.targetPositionX = 200; lastEvent.targetPositionY = 60; // moved out of bounds
            lastEvent.targetPositionSource = 'benchmark_ground_truth';
            lastEvent.dpi = 1.0;
            lastEvent.groundingToClickElapsedMs = 150;
          } else {
            // DPI_TRANSFORM (Scaled error)
            lastEvent.xDrift = 25; lastEvent.yDrift = 15;
            lastEvent.targetPositionX = 125; lastEvent.targetPositionY = 75;
            lastEvent.targetPositionSource = 'benchmark_ground_truth';
            lastEvent.dpi = 1.25;
            lastEvent.groundingToClickElapsedMs = 10;
          }
        } else {
          lastEvent.failureCategory = failureToInject;
        }
      } else {
        lastEvent.success = true;
        lastEvent.outcome = 'SUCCESS';
      }
    } catch (err) {
      const lastEvent = metrics._events[metrics._events.length - 1];
      if (lastEvent) {
        lastEvent.failureCategory = failureToInject || 'UNKNOWN_ERROR';
      }
    }

    // Reset mocks
    desktopCap.executeClickIPC = async () => ({ success: true });
    keyPool.generateContentConsensus = async () => [
      { text: '{"x": 100, "y": 200, "confidence": 0.95}' },
      { text: '{"x": 102, "y": 201, "confidence": 0.92}' },
      { text: '{"x": 101, "y": 199, "confidence": 0.90}' }
    ];
    mockVisualGrounder.groundElement = async () => ({ grounded: true, source: 'VISUAL_GROUNDER', cx: 100, cy: 200, confidence: 0.9, tier: 4 });
    engine.grounder.groundElementFast = async () => {
      await new Promise(r => setTimeout(r, 30));
      return { grounded: true, source: 'UIA', cx: 100, cy: 200, confidence: 1.0, tier: 1 };
    };
    engine.grounder.groundElement = async (target) => mockVisualGrounder.groundElement(target);
  }

  const totalTime = Date.now() - startTime;
  console.log(`\n✅ Benchmark completed in ${(totalTime / 1000).toFixed(2)}s\n`);

  const report = metrics.getReport();
  
  console.log('📊 PERFORMANCE METRICS');
  console.log('----------------------------------------');
  console.log(`Total Clicks:        ${report.totalClicks}`);
  console.log(`First Attempt Hit:   ${report.accuracy.firstAttemptSuccessRate}%`);
  console.log(`Throughput:          ${(ITERATIONS / (totalTime / 1000)).toFixed(2)} clicks/sec`);
  console.log('');
  
  console.log('🚫 FAILURE ANALYSIS');
  console.log('----------------------------------------');
  const fails = report.failures;
  const totalFails = Object.values(fails).reduce((a, b) => a + b, 0);
  console.log(`Total Failures:      ${totalFails}`);
  console.log(`Grounding Error:     ${fails.GROUNDING_ERROR} (${Math.round(fails.GROUNDING_ERROR / (totalFails || 1) * 100)}%)`);
  console.log(`Stale Cache Error:   ${fails.STALE_CACHE_ERROR} (${Math.round(fails.STALE_CACHE_ERROR / (totalFails || 1) * 100)}%)`);
  console.log(`Coordinate Drift:    ${fails.COORDINATE_DRIFT} (${Math.round(fails.COORDINATE_DRIFT / (totalFails || 1) * 100)}%)`);
  console.log(`Gemini Error:        ${fails.GEMINI_ERROR} (${Math.round(fails.GEMINI_ERROR / (totalFails || 1) * 100)}%)`);
  console.log(`Consensus Error:     ${fails.CONSENSUS_ERROR} (${Math.round(fails.CONSENSUS_ERROR / (totalFails || 1) * 100)}%)`);
  console.log(`Execution Error:     ${fails.EXECUTION_ERROR} (${Math.round(fails.EXECUTION_ERROR / (totalFails || 1) * 100)}%)`);
  console.log(`Unknown Error:       ${fails.UNKNOWN_ERROR} (${Math.round(fails.UNKNOWN_ERROR / (totalFails || 1) * 100)}%)`);
  console.log('');

  console.log('🚨 COORDINATE DRIFT DIAGNOSTIC VALIDATION (SIMULATED)');
  console.log('----------------------------------------------------');
  console.log('NOTE: These are simulated causes to validate telemetry logging.');
  console.log('DO NOT treat these percentages as real FRIDAY behavior.');
  
  const driftEvents = metrics._events.filter(e => e.failureCategory === 'COORDINATE_DRIFT');
  const driftCauses = driftEvents.reduce((acc, e) => {
    acc[e.driftCause] = (acc[e.driftCause] || 0) + 1;
    return acc;
  }, {});
  
  for (const [cause, count] of Object.entries(driftCauses)) {
    const pctDrift = Math.round((count / driftEvents.length) * 100);
    const pctTotal = ((count / ITERATIONS) * 100).toFixed(2);
    console.log(`${cause.padEnd(20)}: ${count} (${pctDrift}% of drift, ${pctTotal}% of all clicks)`);
  }
  console.log('');

  console.log('🗄️ CACHE PERFORMANCE');
  console.log('----------------------------------------');
  console.log(`Cache Hit Rate:      ${report.cache.cacheHitRate}%`);
  console.log(`False Hit Rate:      ${report.cache.cacheFalseHitRate}%`);
  
  const csvPath = path.join(__dirname, 'benchmark_telemetry.csv');
  fs.writeFileSync(csvPath, metrics.exportCsv());
  console.log(`\n📁 Exported per-click telemetry to ${csvPath}`);
}

runBenchmark().catch(console.error);
