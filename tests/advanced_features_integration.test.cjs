const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

const { NotificationMonitor, PRIORITY } = require('../resources/app/services/notification_monitor.cjs');
const { LocalCommandEngine } = require('../resources/app/services/local_command_engine.cjs');
const { DevBridgeServer, parseTerminalOutput, formatVoiceSummary } = require('../resources/app/services/dev_bridge.cjs');
const { ScreenRadar } = require('../resources/app/services/screen_radar.cjs');
const { WorkPaceEngine, WORK_MODES } = require('../resources/app/services/work_pace_engine.cjs');

describe('Full Integration: 5 Advanced Features for FRIDAY', () => {
  test('1. Proactive Notification Triage alerts on urgent ping and ignores promo spam', () => {
    const monitor = new NotificationMonitor();
    monitor.addNotification({ id: '101', app: 'Discord', title: 'Sarah', message: 'Urgent: deployment broke' });
    monitor.addNotification({ id: '102', app: 'Edge', title: '50% Off Deal', message: 'Shop now' });

    const alerts = monitor.getPendingPriorityAlerts();
    assert.equal(alerts.length, 1);
    assert.equal(alerts[0].id, '101');
    assert.match(monitor.formatVoiceBriefing(), /deployment broke/i);
  });

  test('2. Offline Local Command Fallback parses hardware and app commands without network', () => {
    const engine = new LocalCommandEngine();
    assert.equal(engine.canHandleOffline('turn the volume up to 75%'), true);
    assert.equal(engine.canHandleOffline('mute audio'), true);
    assert.equal(engine.canHandleOffline('open notepad'), true);
    assert.equal(engine.canHandleOffline('explain quantum mechanics'), false);

    const intent = engine.parseIntent('turn the volume up to 75%');
    assert.equal(intent.type, 'hardware');
    assert.equal(intent.action, 'set_volume');
    assert.equal(intent.params.level, 75);
  });

  test('3. Antigravity IDE & Terminal Bridge parses failing tests and generates voice briefing', () => {
    const output = `
      ✖ failing tests:
      test at tests\\server.test.cjs:42:1
      ✖ Server: websocket handshake failed
        AssertionError [ERR_ASSERTION]: Expected 101, got 500
        at TestContext.<anonymous> (D:\\testing\\FRIDAY\\tests\\server.test.cjs:45:10)
    `;
    const parsed = parseTerminalOutput(output);
    assert.equal(parsed.hasFailure, true);
    assert.equal(parsed.file, 'tests\\server.test.cjs');
    assert.equal(parsed.line, 45);
    const briefing = formatVoiceSummary(parsed);
    assert.match(briefing, /server\.test\.cjs/);
    assert.match(briefing, /line 45/);
  });

  test('4. Screen Radar routes mouse coordinates to active display with hysteresis', () => {
    const radar = new ScreenRadar({ switchThreshold: 2 });
    const displays = [
      { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, isPrimary: true },
      { id: 2, bounds: { x: 1920, y: 0, width: 1920, height: 1080 }, isPrimary: false }
    ];

    // Cursor on monitor 2
    const disp = radar.getDisplayForCursor(displays, { x: 2500, y: 500 });
    assert.equal(disp.id, 2);

    // Hysteresis switch
    assert.equal(radar.shouldSwitchDisplay(1, 2), false); // count 1
    assert.equal(radar.shouldSwitchDisplay(1, 2), true);  // count 2 (threshold reached)
  });

  test('5. Work Pace Engine formats speech dynamically for Deep Work vs Relaxed mode', () => {
    const pace = new WorkPaceEngine();
    const mode = pace.classifyWorkMode('code.exe', 'server.cjs - Visual Studio Code');
    assert.equal(mode, WORK_MODES.DEEP_WORK);

    const verbose = "Sure thing, Sam! I'll take care of that right away. Build completed in 3 seconds. Let me know if you need anything else!";
    const compressed = pace.formatResponse(verbose, mode);
    assert.equal(compressed.includes('Sure thing'), false);
    assert.equal(compressed.includes('Let me know'), false);
    assert.match(compressed, /Build completed in 3 seconds/);
  });
});
