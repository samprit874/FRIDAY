/* ===========================================================================
 * FRIDAY 2.0 — Unit Test: Hosted Sandboxed Shell (Astra §9)
 * ========================================================================= */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const os = require('os');

process.env.FRIDAY_RUNTIME = 'v2';

const { HostedShell } = require('../services/hosted_shell.cjs');

test('HostedShell: Executes shell command and captures output', async () => {
  const shell = new HostedShell({ logger: { log: () => {} } });

  const res = await shell.executeCommand('powershell -Command "Write-Output \'SHELL_TEST_OK\'"');
  assert.equal(res.success, true);
  assert.equal(res.exitCode, 0);
  assert.match(res.stdout, /SHELL_TEST_OK/);
});

test('HostedShell: Persists working directory state across sequential commands', async () => {
  const shell = new HostedShell({
    initialCwd: path.resolve(__dirname),
    logger: { log: () => {} }
  });

  const initialCwd = shell.getCwd();
  assert.equal(initialCwd, path.resolve(__dirname));

  // Change to parent directory
  const cdRes = await shell.executeCommand('cd ..');
  assert.equal(cdRes.success, true);
  assert.equal(shell.getCwd(), path.resolve(__dirname, '..'));

  // Subsequent command should execute in the new cwd
  const pwdRes = await shell.executeCommand('cd');
  assert.equal(pwdRes.cwd, path.resolve(__dirname, '..'));
});

test('HostedShell: Strictly blocks destructive attacks', async () => {
  const shell = new HostedShell({ logger: { log: () => {} } });

  await assert.rejects(
    shell.executeCommand('rm -rf /'),
    /Command blocked by Security Policy/
  );

  await assert.rejects(
    shell.executeCommand('format c:'),
    /Command blocked by Security Policy/
  );
});
