const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const cp = require('node:child_process');

// CRITICAL SAFEGUARD: Intercept all exec calls so no real shutdown/restart can EVER run during tests
const executedCommands = [];
cp.exec = (cmd, ...args) => {
  executedCommands.push(cmd);
  const cb = args.find(a => typeof a === 'function');
  if (cb) cb(null, '', '');
  return {};
};

describe('Power Actions Confirmation (Shutdown/Restart Confirmation vs Immediate Lock)', () => {
  const serverPath = path.join(__dirname, '../resources/app/dist/server.cjs');
  const desktopAgentPath = path.join(__dirname, '../resources/app/services/desktop_agent_service.cjs');

  it('desktop_agent_service.cjs rejects unconfirmed shutdown with requires_confirmation', async () => {
    const { tools } = require(desktopAgentPath);
    const beforeCount = executedCommands.length;
    const result = await tools.executePowerAction({ action: 'shutdown' });
    assert.equal(result.ok, false);
    assert.equal(result.requires_confirmation, true);
    assert.match(result.result, /are you sure/i);
    // Verify shutdown command was NOT dispatched
    assert.equal(executedCommands.length, beforeCount);
  });

  it('desktop_agent_service.cjs rejects unconfirmed restart with requires_confirmation', async () => {
    const { tools } = require(desktopAgentPath);
    const beforeCount = executedCommands.length;
    const result = await tools.executePowerAction({ action: 'restart' });
    assert.equal(result.ok, false);
    assert.equal(result.requires_confirmation, true);
    assert.match(result.result, /are you sure/i);
    // Verify restart command was NOT dispatched
    assert.equal(executedCommands.length, beforeCount);
  });

  it('desktop_agent_service.cjs executes lock immediately without requiring confirmation', async () => {
    const { tools } = require(desktopAgentPath);
    const beforeCount = executedCommands.length;
    const result = await tools.executePowerAction({ action: 'lock' });
    assert.equal(result.ok, true);
    assert.match(result.result, /locked/i);
    // LockWorkStation was called
    assert.equal(executedCommands.some(c => c.includes('LockWorkStation')), true);
  });

  it('desktop_agent_service.cjs executes shutdown only when confirmed is true', async () => {
    const { tools } = require(desktopAgentPath);
    const result = await tools.executePowerAction({ action: 'shutdown', confirmed: true });
    assert.equal(result.ok, true);
    assert.match(result.result, /Shutting down/i);
    assert.equal(executedCommands.some(c => c.includes('shutdown /s')), true);
  });

  it('server.cjs system prompt mandates confirmation for shutdown and restart but immediate lock', () => {
    const content = fs.readFileSync(serverPath, 'utf8');
    assert.doesNotMatch(content, /shutdown.*execute immediately without asking for confirmation/i);
    assert.match(content, /Are you sure you want to shut down your PC/i);
    assert.match(content, /Are you sure you want to restart/i);
    assert.match(content, /lock.*immediately/i);
  });

  it('server.cjs function call handler blocks unconfirmed shutdown and restart', () => {
    const content = fs.readFileSync(serverPath, 'utf8');
    assert.match(content, /confirmation_required|requires_confirmation/i);
    assert.match(content, /args\.confirmed/);
  });
});
