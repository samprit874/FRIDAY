/* ===========================================================================
 * FRIDAY 2.0 — Phase 1 Test: Health Check & Recovery Manager Subsystem
 * ---------------------------------------------------------------------------
 * Validates healthy mock services, rogue process rejection, missing binaries,
 * malformed configuration parsing, database SELECT 1 execution, strict SemVer
 * validation, strict SPA structural invariants (zero weak JSON fallbacks),
 * zero credential leakage from rogue services, and comprehensive secret scrubbing.
 * ========================================================================= */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');
const {
  runHealthCheck,
  verifyDesktopAgentSignature,
  verifyMemoryBackupSignature,
  verifyBackendServerSignature,
  validateConfigFile,
  validateDatabase
} = require('../services/health_check.cjs');
const {
  FAILURE_CATEGORIES,
  classifyFailure,
  handleFailure,
  recordCrashDiagnostic,
  redactSecrets
} = require('../services/recovery_manager.cjs');

function makeTempDir(prefix = 'friday_health_test_') {
  const dir = path.join(os.tmpdir(), `${prefix}${Date.now()}_${crypto.randomBytes(4).toString('hex')}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

test('Health Check - Healthy Mock Services: Accurate FRIDAY signatures return ok', async () => {
  // Spin up a mock HTTP server providing valid signatures
  const mockServer = http.createServer((req, res) => {
    if (req.url === '/agent/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        status: 'ok',
        agent: 'FRIDAY Desktop Agent',
        version: '1.0.0',
        tool_count: 58
      }));
    } else if (req.url === '/backup/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        sourceFile: 'C:\\AppData\\FRIDAY\\memories.json',
        backupDir: 'D:\\data\\memories',
        pid: 15112,
        uptime: 200
      }));
    } else if (req.url === '/server/') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<!DOCTYPE html><html><head><title>FRIDAY</title><script type="module" src="/assets/index-BQZJz5n6.js"></script></head><body><div id="friday-desktop"></div></body></html>');
    } else {
      res.writeHead(404);
      res.end();
    }
  });

  await new Promise((resolve) => mockServer.listen(0, '127.0.0.1', resolve));

  try {
    const agentRes = verifyDesktopAgentSignature({
      ok: true,
      statusCode: 200,
      json: { status: 'ok', agent: 'FRIDAY Desktop Agent', version: '1.0.0', tool_count: 58 }
    });
    assert.equal(agentRes.status, 'ok');
    assert.equal(agentRes.agent, 'FRIDAY Desktop Agent');

    const backupRes = verifyMemoryBackupSignature({
      ok: true,
      statusCode: 200,
      json: { ok: true, sourceFile: 'memories.json', backupDir: 'data', pid: 15112, uptime: 200 }
    });
    assert.equal(backupRes.status, 'ok');

    const serverRes = verifyBackendServerSignature({
      ok: true,
      statusCode: 200,
      body: '<!DOCTYPE html><html><head><title>FRIDAY</title><script type="module" src="/assets/index-BQZJz5n6.js"></script></head><body><div id="friday-desktop"></div></body></html>'
    });
    assert.equal(serverRes.status, 'ok');
  } finally {
    mockServer.close();
  }
});

test('Health Check - Backend Identity: HTTP 200 containing "FRIDAY" from a rogue server is rejected', () => {
  // 1. Rogue server returning trivial <html>FRIDAY</html>
  const rogueTrivial = verifyBackendServerSignature({
    ok: true,
    statusCode: 200,
    body: '<html>\nFRIDAY\n</html>'
  });
  assert.equal(rogueTrivial.status, 'unhealthy');
  assert.equal(rogueTrivial.error, 'ROGUE_PROCESS');

  // 2. Rogue server returning deceptive title without Vite asset / DOM structural markers
  const rogueDeceptive = verifyBackendServerSignature({
    ok: true,
    statusCode: 200,
    body: '<!DOCTYPE html><html><head><title>FRIDAY</title></head><body>Generic Server</body></html>'
  });
  assert.equal(rogueDeceptive.status, 'unhealthy');
  assert.equal(rogueDeceptive.error, 'ROGUE_PROCESS');

  // 3. Rogue server returning fake JSON payloads (e.g. sessions: [] or agent: "FRIDAY Fake")
  const rogueJsonSessions = verifyBackendServerSignature({
    ok: true,
    statusCode: 200,
    json: { sessions: [], ok: true }
  });
  assert.equal(rogueJsonSessions.status, 'unhealthy');
  assert.equal(rogueJsonSessions.error, 'ROGUE_PROCESS');

  const rogueJsonAgent = verifyBackendServerSignature({
    ok: true,
    statusCode: 200,
    json: { agent: 'FRIDAY Fake', ok: true }
  });
  assert.equal(rogueJsonAgent.status, 'unhealthy');
  assert.equal(rogueJsonAgent.error, 'ROGUE_PROCESS');

  // 4. Genuine FRIDAY SPA structure passes
  const validSpa = verifyBackendServerSignature({
    ok: true,
    statusCode: 200,
    body: '<!DOCTYPE html><html><head><title>FRIDAY</title><script type="module" src="/assets/index-BQZJz5n6.js"></script></head><body><div id="friday-desktop"></div></body></html>'
  });
  assert.equal(validSpa.status, 'ok');
});

test('Health Check - Desktop Agent Version: Strictly validates SemVer 2.0.0 and rejects pseudo-semver', () => {
  // 1. Genuine SemVer versions pass
  for (const validVer of ['1.0.0', '0.2.1', '2.0.0-beta.1', '1.0.0+20130313144700']) {
    const res = verifyDesktopAgentSignature({
      ok: true,
      statusCode: 200,
      json: { status: 'ok', agent: 'FRIDAY Desktop Agent', version: validVer, tool_count: 58 }
    });
    assert.equal(res.status, 'ok');
    assert.equal(res.version, validVer);
  }

  // 2. Pseudo-semver strings that previously slipped by must now be rejected
  for (const invalidVer of ['1.0.0garbage', '1.0.0AAAAAAAA', '1.0.0.whatever', 'v1.0.0', '1.0', 'not-a-version']) {
    const res = verifyDesktopAgentSignature({
      ok: true,
      statusCode: 200,
      json: { status: 'ok', agent: 'FRIDAY Desktop Agent', version: invalidVer, tool_count: 58 }
    });
    assert.equal(res.status, 'unhealthy');
    assert.equal(res.error, 'ROGUE_PROCESS');
  }
});

test('Health Check - Service Signatures: Forged-but-partial signatures are rejected as ROGUE_PROCESS', () => {
  // 1. Desktop Agent with forged tool count (e.g. 999999)
  const rogueCount = verifyDesktopAgentSignature({
    ok: true,
    statusCode: 200,
    json: { status: 'ok', agent: 'FRIDAY Desktop Agent', version: '1.0.0', tool_count: 999999 }
  });
  assert.equal(rogueCount.status, 'unhealthy');
  assert.equal(rogueCount.error, 'ROGUE_PROCESS');

  // 2. Desktop Agent missing semver version
  const rogueNoVersion = verifyDesktopAgentSignature({
    ok: true,
    statusCode: 200,
    json: { status: 'ok', agent: 'FRIDAY Desktop Agent', tool_count: 58 }
  });
  assert.equal(rogueNoVersion.status, 'unhealthy');
  assert.equal(rogueNoVersion.error, 'ROGUE_PROCESS');

  // 3. Memory Backup missing pid
  const rogueNoPid = verifyMemoryBackupSignature({
    ok: true,
    statusCode: 200,
    json: { ok: true, sourceFile: 'memories.json', backupDir: 'data' }
  });
  assert.equal(rogueNoPid.status, 'unhealthy');
  assert.equal(rogueNoPid.error, 'ROGUE_PROCESS');

  // 4. Memory Backup with non-memories sourceFile
  const rogueWrongSource = verifyMemoryBackupSignature({
    ok: true,
    statusCode: 200,
    json: { ok: true, sourceFile: 'passwords.txt', backupDir: 'data', pid: 123, uptime: 5 }
  });
  assert.equal(rogueWrongSource.status, 'unhealthy');
  assert.equal(rogueWrongSource.error, 'ROGUE_PROCESS');
});

test('Health Check - Adversarial Secret Leak Defense: Rogue service payloads with credentials never leak into health report', async () => {
  // Rogue payloads returning arbitrary credentials
  const rogueAgentPayload = {
    status: 'unrecognized_status',
    password: 'SUPER_SECRET_AGENT_PASSWORD_123',
    token: 'AGENT_SECRET_TOKEN_ABC',
    api_key: 'AIzaSyD-AGENT-GOOGLE-KEY-999',
    authorization: 'Bearer AGENT_AUTHORIZATION_SECRET',
    cookie: 'AGENT_COOKIE_SESSION_XYZ',
    secret: 'AGENT_TOP_SECRET_PAYLOAD'
  };

  const rogueBackupPayload = {
    ok: false,
    password: 'SUPER_SECRET_BACKUP_PASSWORD_456',
    token: 'BACKUP_SECRET_TOKEN_DEF',
    api_key: 'AIzaSyD-BACKUP-GOOGLE-KEY-888',
    authorization: 'Bearer BACKUP_AUTHORIZATION_SECRET',
    cookie: 'BACKUP_COOKIE_SESSION_UVW',
    secret: 'BACKUP_TOP_SECRET_PAYLOAD'
  };

  // 1. Direct Signature Verifier Leak Checks
  const agentSig = verifyDesktopAgentSignature({ ok: true, statusCode: 200, json: rogueAgentPayload });
  const backupSig = verifyMemoryBackupSignature({ ok: true, statusCode: 200, json: rogueBackupPayload });

  const agentSigStr = JSON.stringify(agentSig);
  const backupSigStr = JSON.stringify(backupSig);

  // Assert verifier details only contain fixed safe strings and zero secret values
  assert.equal(agentSigStr.includes('SUPER_SECRET_AGENT_PASSWORD_123'), false);
  assert.equal(agentSigStr.includes('AGENT_SECRET_TOKEN_ABC'), false);
  assert.equal(agentSigStr.includes('AIzaSyD-AGENT-GOOGLE-KEY-999'), false);
  assert.equal(agentSigStr.includes('AGENT_AUTHORIZATION_SECRET'), false);
  assert.equal(agentSigStr.includes('AGENT_COOKIE_SESSION_XYZ'), false);
  assert.equal(agentSigStr.includes('AGENT_TOP_SECRET_PAYLOAD'), false);

  assert.equal(backupSigStr.includes('SUPER_SECRET_BACKUP_PASSWORD_456'), false);
  assert.equal(backupSigStr.includes('BACKUP_SECRET_TOKEN_DEF'), false);
  assert.equal(backupSigStr.includes('AIzaSyD-BACKUP-GOOGLE-KEY-888'), false);
  assert.equal(backupSigStr.includes('BACKUP_AUTHORIZATION_SECRET'), false);
  assert.equal(backupSigStr.includes('BACKUP_COOKIE_SESSION_UVW'), false);
  assert.equal(backupSigStr.includes('BACKUP_TOP_SECRET_PAYLOAD'), false);

  // 2. Full runHealthCheck against mock rogue HTTP services
  const mockRogueServer = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    if (req.url === '/agent') {
      res.end(JSON.stringify(rogueAgentPayload));
    } else if (req.url === '/backup') {
      res.end(JSON.stringify(rogueBackupPayload));
    } else {
      res.end(JSON.stringify({ evil_secret: 'EVIL_VALUE' }));
    }
  });

  await new Promise((resolve) => mockRogueServer.listen(0, '127.0.0.1', resolve));
  const port = mockRogueServer.address().port;

  try {
    const tempDir = makeTempDir();
    try {
      fs.mkdirSync(path.join(tempDir, 'electron'), { recursive: true });
      fs.mkdirSync(path.join(tempDir, 'dist'), { recursive: true });
      fs.writeFileSync(path.join(tempDir, 'electron', 'main.cjs'), '// main', 'utf8');
      fs.writeFileSync(path.join(tempDir, 'dist', 'server.cjs'), '// server', 'utf8');
      fs.writeFileSync(path.join(tempDir, 'package.json'), '{}', 'utf8');

      const fullReport = await runHealthCheck({
        appRoot: tempDir,
        checkServices: true,
        desktopAgentUrl: `http://127.0.0.1:${port}/agent`,
        backupUrl: `http://127.0.0.1:${port}/backup`,
        serverUrl: `http://127.0.0.1:${port}/server`,
        dbPath: path.join(tempDir, 'nonexistent.sqlite')
      });

      const reportJson = JSON.stringify(fullReport);

      // Verify ZERO rogue credentials leaked into any field of the entire health report
      assert.equal(reportJson.includes('SUPER_SECRET_AGENT_PASSWORD_123'), false);
      assert.equal(reportJson.includes('AGENT_SECRET_TOKEN_ABC'), false);
      assert.equal(reportJson.includes('AIzaSyD-AGENT-GOOGLE-KEY-999'), false);
      assert.equal(reportJson.includes('AGENT_AUTHORIZATION_SECRET'), false);
      assert.equal(reportJson.includes('AGENT_COOKIE_SESSION_XYZ'), false);
      assert.equal(reportJson.includes('AGENT_TOP_SECRET_PAYLOAD'), false);

      assert.equal(reportJson.includes('SUPER_SECRET_BACKUP_PASSWORD_456'), false);
      assert.equal(reportJson.includes('BACKUP_SECRET_TOKEN_DEF'), false);
      assert.equal(reportJson.includes('AIzaSyD-BACKUP-GOOGLE-KEY-888'), false);
      assert.equal(reportJson.includes('BACKUP_AUTHORIZATION_SECRET'), false);
      assert.equal(reportJson.includes('BACKUP_COOKIE_SESSION_UVW'), false);
      assert.equal(reportJson.includes('BACKUP_TOP_SECRET_PAYLOAD'), false);
      assert.equal(reportJson.includes('EVIL_VALUE'), false);
    } finally {
      try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}
    }
  } finally {
    mockRogueServer.close();
  }
});

test('Health Check - Aggregation: Required backend server offline changes overall health to unhealthy', async () => {
  const tempDir = makeTempDir();
  try {
    fs.mkdirSync(path.join(tempDir, 'electron'), { recursive: true });
    fs.mkdirSync(path.join(tempDir, 'dist'), { recursive: true });
    fs.mkdirSync(path.join(tempDir, 'bin'), { recursive: true });

    fs.writeFileSync(path.join(tempDir, 'electron', 'main.cjs'), '// main', 'utf8');
    fs.writeFileSync(path.join(tempDir, 'dist', 'server.cjs'), '// server', 'utf8');
    fs.writeFileSync(path.join(tempDir, 'package.json'), '{}', 'utf8');

    for (const b of [
      'FastAudio.exe', 'FastClick.exe', 'FastHUD.exe', 'FastKeys.exe',
      'FastOCR.exe', 'FastPixel.exe', 'FastProcess.exe', 'FastScreenCap.exe',
      'FastScroll.exe', 'FastType.exe', 'FastUIA.exe', 'FastWindow.exe'
    ]) {
      fs.writeFileSync(path.join(tempDir, 'bin', b), 'mock', 'utf8');
    }

    const dbPath = path.join(tempDir, 'friday_project_index.sqlite');
    const db = new DatabaseSync(dbPath);
    db.exec('CREATE TABLE dummy (id INTEGER);');
    db.close();

    // Backend server on non-existent port (offline)
    const report = await runHealthCheck({
      appRoot: tempDir,
      checkServices: true,
      serverUrl: 'http://127.0.0.1:59999/', // Offline backend
      desktopAgentUrl: 'http://127.0.0.1:59998/health',
      backupUrl: 'http://127.0.0.1:59997/health',
      dbPath
    });

    // Core backend server is required: if offline, overall status CANNOT be ok, must be unhealthy
    assert.equal(report.status, 'unhealthy');
    assert.equal(report.checks.services.backend_server_3000.status, 'offline');
  } finally {
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}
  }
});

test('Health Check - Missing Binary: Controlled degraded status without crashing', async () => {
  const tempDir = makeTempDir();
  try {
    // Create bare minimum files but omit binaries
    fs.mkdirSync(path.join(tempDir, 'electron'), { recursive: true });
    fs.mkdirSync(path.join(tempDir, 'dist'), { recursive: true });
    fs.mkdirSync(path.join(tempDir, 'bin'), { recursive: true });

    fs.writeFileSync(path.join(tempDir, 'electron', 'main.cjs'), '// main', 'utf8');
    fs.writeFileSync(path.join(tempDir, 'dist', 'server.cjs'), '// server', 'utf8');
    fs.writeFileSync(path.join(tempDir, 'package.json'), '{}', 'utf8');

    const report = await runHealthCheck({
      appRoot: tempDir,
      checkServices: false,
      dbPath: path.join(tempDir, 'nonexistent.sqlite')
    });

    assert.equal(report.status, 'degraded');
    assert.equal(report.checks.binaries['bin/FastClick.exe'].exists, false);
    assert.equal(report.checks.binaries['bin/FastClick.exe'].status, 'missing');
  } finally {
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}
  }
});

test('Health Check - Malformed Configuration: Controlled failure without throwing uncaught errors', () => {
  const tempDir = makeTempDir();
  try {
    const malformedJson = path.join(tempDir, 'settings.json');
    fs.writeFileSync(malformedJson, '{ invalid json content !!!', 'utf8');

    const res = validateConfigFile(malformedJson, 'settings.json');
    assert.equal(res.exists, true);
    assert.equal(res.status, 'malformed');
    assert.equal(typeof res.error, 'string');
  } finally {
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}
  }
});

test('Health Check - Database: Opens real SQLite fixture and verifies SELECT 1 non-destructively', () => {
  const tempDir = makeTempDir();
  try {
    const dbPath = path.join(tempDir, 'test_index.sqlite');
    const db = new DatabaseSync(dbPath);
    db.exec('CREATE TABLE test_items (id INTEGER PRIMARY KEY, name TEXT);');
    db.exec("INSERT INTO test_items (name) VALUES ('sample');");
    db.close();

    const res = validateDatabase(dbPath);
    assert.equal(res.status, 'ok');
    assert.equal(res.queryOk, true);
  } finally {
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}
  }
});

test('Recovery Manager - Structured Error Codes Dominate Classification', () => {
  // 1. Structured code dominates even if message is generic
  const secByCode = { code: 'SECURITY_VIOLATION', message: 'Something went wrong' };
  assert.equal(classifyFailure(secByCode), FAILURE_CATEGORIES.SECURITY_VIOLATION);

  const intByCode = { code: 'PROCESS_INTEGRITY_FAILURE', message: 'General fault' };
  assert.equal(classifyFailure(intByCode), FAILURE_CATEGORIES.PROCESS_INTEGRITY_FAILURE);

  const v2ByCode = { code: 'V2_SUBSYSTEM_FAILURE', message: 'Failed component' };
  assert.equal(classifyFailure(v2ByCode), FAILURE_CATEGORIES.V2_SUBSYSTEM_FAILURE);

  const taskByCode = { code: 'TASK_FAILURE', message: 'Failed component' };
  assert.equal(classifyFailure(taskByCode), FAILURE_CATEGORIES.TASK_FAILURE);

  // 2. Structured category dominates
  assert.equal(classifyFailure(new Error('error'), { category: 'SECURITY' }), FAILURE_CATEGORIES.SECURITY_VIOLATION);
  assert.equal(classifyFailure(new Error('error'), { category: 'INTEGRITY' }), FAILURE_CATEGORIES.PROCESS_INTEGRITY_FAILURE);
  assert.equal(classifyFailure(new Error('error'), { category: 'V2_SUBSYSTEM' }), FAILURE_CATEGORIES.V2_SUBSYSTEM_FAILURE);

  // 3. Fallback to message matching when no structured code is provided
  const secByMsg = new Error('Security rejection: Path traversal out of allowed directory');
  assert.equal(classifyFailure(secByMsg), FAILURE_CATEGORIES.SECURITY_VIOLATION);

  const intByMsg = new Error('baseline mismatch on server.cjs');
  assert.equal(classifyFailure(intByMsg), FAILURE_CATEGORIES.PROCESS_INTEGRITY_FAILURE);

  const v2ByMsg = new Error('WAL database connection failed');
  assert.equal(classifyFailure(v2ByMsg), FAILURE_CATEGORIES.V2_SUBSYSTEM_FAILURE);

  const taskByMsg = new Error('Button Submit not found on screen');
  assert.equal(classifyFailure(taskByMsg), FAILURE_CATEGORIES.TASK_FAILURE);
});

test('Recovery Manager - Proportional Policy Decisions', () => {
  const taskHandled = handleFailure(FAILURE_CATEGORIES.TASK_FAILURE);
  assert.equal(taskHandled.actionTaken, 'TASK_FAILED_RUNTIME_PRESERVED');
  assert.equal(taskHandled.shouldHaltProcess, false);

  const v2Handled = handleFailure(FAILURE_CATEGORIES.V2_SUBSYSTEM_FAILURE);
  assert.equal(v2Handled.actionTaken, 'V2_DISABLED_V1_PRESERVED');
  assert.equal(v2Handled.shouldHaltProcess, false);

  const secHandled = handleFailure(FAILURE_CATEGORIES.SECURITY_VIOLATION);
  assert.equal(secHandled.actionTaken, 'OPERATION_BLOCKED_SECURITY_TRIPPED');

  const intHandled = handleFailure(FAILURE_CATEGORIES.PROCESS_INTEGRITY_FAILURE);
  assert.equal(intHandled.actionTaken, 'PROCESS_INTEGRITY_HALT');
  assert.equal(intHandled.shouldHaltProcess, true);
});

test('Recovery Manager - Comprehensive Secret Redaction: Key normalization and value scrubbing', () => {
  const secretGoogleKey = 'AIzaSyD-fakeKey1234567890abcdefghijklm';
  const secretDiscordToken = ['OTk5OTk5OTk5OTk5OTk5OTk5', 'XXXXXX', 'YYYYYYYYYYYYYYYYYYYYYYYYYYY'].join('.');
  const secretJwt = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.doNotLeakThisSignature1234567890';
  const rawMsg = `Failed with key ${secretGoogleKey}, JWT ${secretJwt} and Discord token ${secretDiscordToken} with password "mysecretpass123"`;

  const scrubbedStr = redactSecrets(rawMsg);
  assert.equal(scrubbedStr.includes(secretGoogleKey), false);
  assert.equal(scrubbedStr.includes(secretDiscordToken), false);
  assert.equal(scrubbedStr.includes(secretJwt), false);
  assert.equal(scrubbedStr.includes('mysecretpass123'), false);

  // Test normalized credential keys (api_key, api-key, authorization, client_secret, etc.)
  const sensitiveCredentialPayload = {
    apiKey: 'secret_1',
    api_key: 'secret_2',
    'api-key': 'secret_3',
    API_KEY: 'secret_4',
    authorization: 'Bearer token_5',
    auth: 'Basic credentials_6',
    credential: 'cred_value',
    credentials: { subKey: 'sub_cred' },
    access_token: 'tok_access',
    refresh_token: 'tok_refresh',
    client_secret: 'sec_client',
    private_key: '-----BEGIN RSA PRIVATE KEY-----\nMIIE...\n-----END RSA PRIVATE KEY-----',
    cookie: 'sessionid=abcdef',
    session: 'sess_123456',
    password: 'superSecretPassword',
    user: 'Sam',
    safeData: 42,
    nested: {
      deepApiKey: 'nested_secret',
      'deep-auth-token': 'nested_auth',
      safeChild: true
    }
  };

  const scrubbedObj = redactSecrets(sensitiveCredentialPayload);

  // Assert ALL sensitive keys are redacted regardless of naming convention
  assert.equal(scrubbedObj.apiKey, '[REDACTED]');
  assert.equal(scrubbedObj.api_key, '[REDACTED]');
  assert.equal(scrubbedObj['api-key'], '[REDACTED]');
  assert.equal(scrubbedObj.API_KEY, '[REDACTED]');
  assert.equal(scrubbedObj.authorization, '[REDACTED]');
  assert.equal(scrubbedObj.auth, '[REDACTED]');
  assert.equal(scrubbedObj.credential, '[REDACTED]');
  assert.equal(scrubbedObj.credentials, '[REDACTED]');
  assert.equal(scrubbedObj.access_token, '[REDACTED]');
  assert.equal(scrubbedObj.refresh_token, '[REDACTED]');
  assert.equal(scrubbedObj.client_secret, '[REDACTED]');
  assert.equal(scrubbedObj.private_key, '[REDACTED]');
  assert.equal(scrubbedObj.cookie, '[REDACTED]');
  assert.equal(scrubbedObj.session, '[REDACTED]');
  assert.equal(scrubbedObj.password, '[REDACTED]');
  assert.equal(scrubbedObj.nested.deepApiKey, '[REDACTED]');
  assert.equal(scrubbedObj.nested['deep-auth-token'], '[REDACTED]');

  // Non-sensitive fields are preserved
  assert.equal(scrubbedObj.user, 'Sam');
  assert.equal(scrubbedObj.safeData, 42);
  assert.equal(scrubbedObj.nested.safeChild, true);
});
