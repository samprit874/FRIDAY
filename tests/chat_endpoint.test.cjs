const http = require('http');
const assert = require('assert');
const { spawn } = require('child_process');
const path = require('path');

function checkServerReady(port = 3000, maxAttempts = 30, interval = 500) {
  return new Promise((resolve) => {
    let attempts = 0;
    const check = () => {
      attempts++;
      const req = http.get({ hostname: '127.0.0.1', port, path: '/api/skills' }, (res) => {
        res.resume();
        resolve(true);
      });
      req.on('error', () => {
        if (attempts >= maxAttempts) {
          resolve(false);
        } else {
          setTimeout(check, interval);
        }
      });
    };
    check();
  });
}

function makeRequest(options, postData, timeoutMs = 60000) {
  return new Promise((resolve, reject) => {
    const req = http.request({ ...options, timeout: timeoutMs }, (res) => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        resolve({ statusCode: res.statusCode, headers: res.headers, body: data });
      });
    });
    req.on('timeout', () => {
      req.destroy(new Error(`Request timed out after ${timeoutMs}ms`));
    });
    req.on('error', reject);
    if (postData) {
      req.write(postData);
    }
    req.end();
  });
}

async function runTests() {
  let serverProcess = null;
  const isAlreadyRunning = await checkServerReady(3000, 2, 200);

  if (!isAlreadyRunning) {
    console.log('Starting Friday server for testing...');
    const serverPath = path.resolve(__dirname, '../resources/app/dist/server.cjs');
    serverProcess = spawn(process.execPath, [serverPath], {
      stdio: ['ignore', 'inherit', 'inherit'],
      detached: false
    });

    const ready = await checkServerReady(3000, 40, 500);
    if (!ready) {
      if (serverProcess) {
        try { process.kill(serverProcess.pid); } catch (_) {}
      }
      console.error('Timed out waiting for server to start');
      process.exit(1);
    }
  }

  const cleanup = () => {
    if (serverProcess) {
      try {
        if (process.platform === 'win32') {
          require('child_process').execSync(`taskkill /pid ${serverProcess.pid} /T /F`, { stdio: 'ignore' });
        } else {
          serverProcess.kill('SIGKILL');
        }
      } catch (_) {}
      serverProcess = null;
    }
  };

  process.on('SIGINT', () => { cleanup(); process.exit(1); });
  process.on('SIGTERM', () => { cleanup(); process.exit(1); });
  process.on('exit', cleanup);

  try {
    console.log('Testing POST /api/chat streaming endpoint...');

    // Test 1: Standard question streaming chat request
    const postData = JSON.stringify({
      message: "What is quantum computing?",
      model: "nova-3",
      effort: "Medium"
    });

    const res = await makeRequest({
      hostname: '127.0.0.1',
      port: 3000,
      path: '/api/chat',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(postData)
      }
    }, postData);

    assert.strictEqual(res.statusCode, 200, `Expected status 200, got ${res.statusCode}`);
    assert.ok(res.headers['content-type'].includes('text/event-stream'), 'Content-Type should be text/event-stream');
    assert.ok(res.body.includes('"type":"vibe"'), 'Should stream vibe reaction');
    assert.ok(res.body.includes('"reaction":"💡"'), 'Should detect question vibe emoji 💡');
    assert.ok(res.body.includes('"type":"thought_step"'), 'Should stream thought steps');
    assert.ok(res.body.includes('"step":"Reading the question"'), 'Should include Reading the question');
    assert.ok(res.body.includes('"type":"token"'), 'Should stream response tokens');
    assert.ok(res.body.includes('"token":') && res.body.includes('"content":'), 'Should stream both token and content keys');
    assert.ok(!res.body.includes('[Error:'), `Response tokens should not contain [Error: - body: ${res.body}`);
    assert.ok(res.body.includes('"type":"done"'), 'Should stream done completion');
    console.log('✓ Standard question test passed (vibe, thought_step, token without [Error:, done)');

    // Test 2: Praise vibe reaction and Extra effort steps
    const praiseData = JSON.stringify({
      message: "Thank you so much, awesome work!",
      model: "nova-3",
      effort: "Extra"
    });
    const praiseRes = await makeRequest({
      hostname: '127.0.0.1',
      port: 3000,
      path: '/api/chat',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(praiseData)
      }
    }, praiseData);
    assert.strictEqual(praiseRes.statusCode, 200);
    assert.ok(praiseRes.body.includes('"type":"vibe"'));
    assert.ok(praiseRes.body.includes('"reaction":"🔥"') || praiseRes.body.includes('"reaction":"❤️"'));
    assert.ok(praiseRes.body.includes('"step":"Searching your notes & memory"'), 'Extra effort should include searching notes & memory');
    assert.ok(praiseRes.body.includes('"type":"token"'), 'Should stream tokens for praise query');
    assert.ok(praiseRes.body.includes('"token":') && praiseRes.body.includes('"content":'), 'Should stream both token and content keys for praise');
    assert.ok(!praiseRes.body.includes('[Error:'), `Praise query tokens should not contain [Error: - body: ${praiseRes.body}`);
    assert.ok(praiseRes.body.includes('"type":"done"'), 'Should stream done completion');
    console.log('✓ Praise vibe and Extra effort test passed');

    // Test 3: Memory & Identity Test (Must respond cleanly without crashing)
    const memoryData = JSON.stringify({
      message: "What is my name?",
      effort: "Low"
    });
    const memoryRes = await makeRequest({
      hostname: '127.0.0.1',
      port: 3000,
      path: '/api/chat',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(memoryData)
      }
    }, memoryData);
    assert.strictEqual(memoryRes.statusCode, 200);
    assert.ok(memoryRes.body.includes('"type":"token"'));
    console.log('✓ Memory & User Identity endpoint test passed');

    // Test 4: Validation on missing message
    const invalidData = JSON.stringify({ message: "" });
    const invalidRes = await makeRequest({
      hostname: '127.0.0.1',
      port: 3000,
      path: '/api/chat',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(invalidData)
      }
    }, invalidData);
    assert.strictEqual(invalidRes.statusCode, 400, `Expected status 400 on empty message, got ${invalidRes.statusCode}`);
    console.log('✓ Missing message validation test passed');

    console.log('✓ /api/chat streaming test passed');
    cleanup();
    process.exit(0);
  } catch (err) {
    console.error('Test failed:', err.message);
    cleanup();
    process.exit(1);
  }
}

runTests();
