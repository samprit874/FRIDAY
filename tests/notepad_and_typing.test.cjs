const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');
const gui = require('../resources/app/services/gui_automation_engine.cjs');
const appLauncher = require('../resources/app/services/app_launcher.cjs');
const { TaskSequenceEngine, splitCompoundCommand } = require('../resources/app/services/task_sequence_engine.cjs');

describe('Notepad Launch & Typing Engine', () => {
  it('gui.typeText successfully types text via FastType without Access is denied', async () => {
    const res = await gui.typeText('Hello test typing', false);
    assert.equal(res.success, true);
    assert.ok(!res.stdout?.includes('Access is denied'), 'Must not fail with Access is denied');
    assert.ok(!res.error?.includes('Access is denied'), 'Must not fail with Access is denied');
  });

  it('gui.sendHotkey successfully sends hotkeys without Access is denied', async () => {
    const res = await gui.sendHotkey('enter');
    assert.equal(res.success, true);
    assert.ok(!res.stdout?.includes('Access is denied'), 'Must not fail with Access is denied');
  });

  it('appLauncher resolves notepad and launches or focuses it', async () => {
    const resolved = appLauncher.resolveApplication('notepad');
    assert.ok(resolved, 'Should resolve notepad');
    assert.equal(resolved.name, 'Notepad');

    const launchRes = await appLauncher.launchApplication('Notepad');
    assert.equal(launchRes.ok, true);
    assert.equal(launchRes.app, 'Notepad');
  });

  it('splitCompoundCommand splits complex notepad typing prompts correctly', () => {
    const steps = splitCompoundCommand('open notepad and type required context on the demand of user');
    assert.deepEqual(steps, ['open notepad', 'type required context on the demand of user']);

    const steps2 = splitCompoundCommand('open notepad and write meeting notes for tomorrow');
    assert.deepEqual(steps2, ['open notepad', 'write meeting notes for tomorrow']);
  });

  it('TaskSequenceEngine executes notepad open and typing sequence smoothly', async () => {
    const engine = new TaskSequenceEngine();
    const res = await engine.executeSequence([
      'open notepad',
      'type automated test note'
    ]);

    assert.equal(res.success, true);
    assert.equal(res.completedSteps, 2);
    assert.equal(res.results[0].status, 'completed');
    assert.equal(res.results[1].status, 'completed');
    assert.equal(res.results[1].result.action, 'type');
  });

  it('server.cjs protects against unauthorized auto-closing of Notepad and windows', () => {
    const serverPath = path.join(__dirname, '../resources/app/dist/server.cjs');
    const content = fs.readFileSync(serverPath, 'utf8');

    assert.ok(content.includes('!userExplicitClose || (lastLaunch && Date.now() - lastLaunch < 15000)'), 'Must block closeWindow when not explicitly requested');
    assert.ok(content.includes('Fast-pathing notepad typing goal to TaskSequenceEngine'), 'Must fast-path notepad typing to prevent 1-minute freeze');
    assert.ok(content.includes('import_child_process.execFile(fastWindowPath, ["focus", targetApp]'), 'Must focus target application before typing');
  });
});
