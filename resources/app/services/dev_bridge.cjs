/**
 * dev_bridge.cjs
 * Antigravity IDE & Terminal Bridge for FRIDAY.
 * 
 * Provides an IPC bridge between Friday and developer environments (Antigravity IDE,
 * VS Code, Terminal sessions) to parse test execution, extract stack traces, and deliver
 * spoken failure briefings.
 */

const http = require('http');
const { WebSocketServer } = require('ws');

function parseTerminalOutput(output) {
  if (!output || typeof output !== 'string') {
    return { hasFailure: false, passedCount: 0, failedCount: 0 };
  }

  const result = {
    hasFailure: false,
    failingTest: null,
    file: null,
    line: null,
    error: null,
    passedCount: 0,
    failedCount: 0
  };

  // Node test runner counts: "ℹ pass 10", "ℹ fail 1"
  const passMatch = output.match(/ℹ\s+pass\s+(\d+)/i);
  if (passMatch) result.passedCount = parseInt(passMatch[1], 10);

  const failMatch = output.match(/ℹ\s+fail\s+(\d+)/i);
  if (failMatch) {
    result.failedCount = parseInt(failMatch[1], 10);
    if (result.failedCount > 0) result.hasFailure = true;
  }

  // Explicit failure indicator: "✖ failing tests" or "✖ <testName>"
  if (/✖\s+failing\s+tests/i.test(output) || result.failedCount > 0) {
    result.hasFailure = true;

    // Test name: ✖ <testName> (skipping header "✖ failing tests:")
    const testNameMatch = output.match(/✖\s+(?!failing\s+tests)([^(\r\n]+?)(?:\s+\([\d.]+m?s\))?[\r\n]/i);
    if (testNameMatch) {
      result.failingTest = testNameMatch[1].trim();
    }

    // Error message: AssertionError [...]: <message> or Error: <message>
    const errorMatch = output.match(/(?:AssertionError.*?:|Error:)\s*([^\r\n]+)/);
    if (errorMatch) {
      result.error = errorMatch[1].trim();
    }

    // Stack trace location: prefer assertion location (at TestContext...) or test definition
    const locMatch = output.match(/at\s+TestContext.*?([a-zA-Z0-9_\-\\/.]+\.test\.[a-z]+):(\d+)/i) ||
                     output.match(/at\s+(?:.*?[\s(])?([a-zA-Z0-9_\-\\/.]+\.test\.[a-z]+):(\d+)/i);
    if (locMatch) {
      let rawPath = locMatch[1];
      const testsIdx = rawPath.search(/[\\/]tests[\\/]/i);
      if (testsIdx !== -1) {
        rawPath = rawPath.substring(testsIdx + 1);
      }
      result.file = rawPath;
      result.line = parseInt(locMatch[2], 10);
    }
  }

  return result;
}

function formatVoiceSummary(parsed) {
  if (!parsed) return 'Terminal execution complete.';

  if (parsed.hasFailure) {
    const filePart = parsed.file ? parsed.file.replace(/.*[\\/]/, '') : 'test suite';
    const linePart = parsed.line ? ` line ${parsed.line}` : '';
    const errPart = parsed.error ? `: ${parsed.error}` : '.';
    return `Sam, tests failed in ${filePart}${linePart}${errPart}`;
  }

  const count = parsed.passedCount || 0;
  return `All ${count} tests passed cleanly, Sam. Ready for next task.`;
}

class DevBridgeServer {
  constructor(options = {}) {
    this.port = options.port || 8765;
    this.host = options.host || '127.0.0.1';
    this.httpServer = null;
    this.wss = null;
    this.clients = new Set();
    this.running = false;
  }

  start() {
    return new Promise((resolve) => {
      try {
        this.httpServer = http.createServer((req, res) => {
          if (req.url === '/api/dev/status') {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ status: 'ok', bridge: 'friday-antigravity-dev-bridge' }));
            return;
          }
          res.writeHead(404);
          res.end();
        });

        this.wss = new WebSocketServer({ server: this.httpServer });

        this.wss.on('connection', (ws) => {
          this.clients.add(ws);
          ws.on('close', () => this.clients.delete(ws));
        });

        this.httpServer.listen(this.port, this.host, () => {
          this.running = true;
          resolve(true);
        });

        this.httpServer.on('error', (err) => {
          console.warn(`[DevBridge] Warning: port ${this.port} unavailable: ${err.message}`);
          this.running = false;
          resolve(false);
        });
      } catch (err) {
        this.running = false;
        resolve(false);
      }
    });
  }

  stop() {
    return new Promise((resolve) => {
      this.running = false;
      if (this.wss) {
        for (const ws of this.clients) {
          try { ws.close(); } catch {}
        }
        this.wss.close();
      }
      if (this.httpServer) {
        this.httpServer.close(() => resolve(true));
      } else {
        resolve(true);
      }
    });
  }

  isRunning() {
    return this.running;
  }

  broadcastDevEvent(event) {
    if (!this.running || !this.wss) return;
    const payload = JSON.stringify(event);
    for (const client of this.clients) {
      if (client.readyState === 1) { // OPEN
        client.send(payload);
      }
    }
  }
}

const defaultDevBridgeServer = new DevBridgeServer();

module.exports = {
  DevBridgeServer,
  defaultDevBridgeServer,
  parseTerminalOutput,
  formatVoiceSummary
};
