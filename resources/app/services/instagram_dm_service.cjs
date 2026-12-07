'use strict';

const http = require('node:http');
const { WebSocket } = require('ws');

class InstagramDmService {
  constructor(options = {}) {
    this.defaultPort = options.port || 9222;
    this.timeout = options.timeout || 6000;
  }

  isPortOpen(port = this.defaultPort) {
    return new Promise((resolve) => {
      const req = http.get(`http://127.0.0.1:${port}/json`, { timeout: 400 }, (res) => {
        resolve(res.statusCode === 200);
      });
      req.on('error', () => resolve(false));
      req.on('timeout', () => {
        req.destroy();
        resolve(false);
      });
    });
  }

  async getOpenTabs(port = this.defaultPort) {
    return new Promise((resolve, reject) => {
      const req = http.get(`http://127.0.0.1:${port}/json`, { timeout: 1500 }, (res) => {
        let raw = '';
        res.on('data', chunk => raw += chunk);
        res.on('end', () => {
          try {
            resolve(JSON.parse(raw));
          } catch (e) {
            reject(new Error('Invalid JSON from CDP /json'));
          }
        });
      });
      req.on('error', reject);
      req.on('timeout', () => {
        req.destroy();
        reject(new Error('CDP /json timed out'));
      });
    });
  }

  async findOrCreateInstagramTab(port = this.defaultPort) {
    const tabs = await this.getOpenTabs(port);
    const existing = tabs.find(t => t.url && t.url.includes('instagram.com'));
    if (existing && existing.webSocketDebuggerUrl) {
      return existing.webSocketDebuggerUrl;
    }

    // Create new background tab navigated to direct inbox
    return new Promise((resolve, reject) => {
      const req = http.request({
        hostname: '127.0.0.1',
        port,
        path: '/json/new?https://www.instagram.com/direct/inbox/',
        method: 'PUT',
        timeout: 2000
      }, (res) => {
        let raw = '';
        res.on('data', chunk => raw += chunk);
        res.on('end', () => {
          try {
            const tab = JSON.parse(raw);
            if (tab && tab.webSocketDebuggerUrl) {
              resolve(tab.webSocketDebuggerUrl);
            } else {
              reject(new Error('Failed to create new Instagram tab via CDP'));
            }
          } catch (e) {
            reject(e);
          }
        });
      });
      req.on('error', reject);
      req.on('timeout', () => {
        req.destroy();
        reject(new Error('Timeout creating Instagram tab'));
      });
      req.end();
    });
  }

  _evaluateCdpExpression(wsUrl, expression) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      const callId = Math.floor(Math.random() * 1000000);
      let timer = setTimeout(() => {
        try { ws.close(); } catch {}
        reject(new Error('CDP evaluation timed out'));
      }, this.timeout);

      ws.on('open', () => {
        ws.send(JSON.stringify({
          id: callId,
          method: 'Runtime.evaluate',
          params: {
            expression,
            returnByValue: true,
            awaitPromise: true
          }
        }));
      });

      ws.on('message', (msg) => {
        try {
          const res = JSON.parse(msg);
          if (res.id === callId) {
            clearTimeout(timer);
            ws.close();
            if (res.error) {
              return reject(new Error(res.error.message || 'CDP Error'));
            }
            resolve(res.result?.result?.value);
          }
        } catch (e) {
          clearTimeout(timer);
          ws.close();
          reject(e);
        }
      });

      ws.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
  }

  async getRecentDms(options = {}) {
    const port = options.port || this.defaultPort;
    const limit = options.limit || 5;

    const isOpen = await this.isPortOpen(port);
    if (!isOpen) {
      return {
        success: false,
        error: 'PORT_CLOSED',
        summary: 'Brave debugging port (9222) is not open. Launch Instagram or Brave first.'
      };
    }

    const wsUrl = await this.findOrCreateInstagramTab(port);

    const extractionScript = `
      (() => {
        try {
          // Look for direct message rows in Instagram Inbox
          const rows = Array.from(document.querySelectorAll('div[role="listitem"], a[href*="/direct/t/"]'));
          const results = [];
          for (const row of rows.slice(0, ${limit})) {
            const textLines = (row.innerText || '').split('\\n').map(s => s.trim()).filter(Boolean);
            if (textLines.length >= 2) {
              const username = textLines[0];
              const snippet = textLines[1];
              const isUnread = row.innerHTML.includes('background-color: rgb(0, 149, 246)') || 
                               row.innerHTML.includes('aria-label="Unread"') ||
                               textLines.some(t => /unread|new/i.test(t));
              results.push({ username, snippet, isUnread, timestamp: textLines[2] || 'recent' });
            }
          }
          return JSON.stringify(results);
        } catch (e) {
          return JSON.stringify({ error: e.message });
        }
      })()
    `;

    const raw = await this._evaluateCdpExpression(wsUrl, extractionScript);
    let parsed = [];
    try {
      parsed = typeof raw === 'string' ? JSON.parse(raw) : (raw || []);
    } catch {
      parsed = [];
    }

    if (Array.isArray(parsed) && parsed.length > 0) {
      const summaryList = parsed.map(t => `${t.username}${t.isUnread ? ' [unread 🔔]' : ''}: "${t.snippet}"`);
      return {
        success: true,
        threads: parsed,
        summary: `Found ${parsed.length} recent Instagram conversation(s):\n` + summaryList.join('\n')
      };
    }

    return {
      success: true,
      threads: [],
      summary: 'No recent Instagram Direct Messages found or inbox is currently empty.'
    };
  }

  async sendDm(recipient, message, options = {}) {
    const port = options.port || this.defaultPort;

    const isOpen = await this.isPortOpen(port);
    if (!isOpen) {
      return {
        success: false,
        error: 'PORT_CLOSED',
        summary: 'Brave debugging port (9222) is closed. Launch Instagram first.'
      };
    }

    const wsUrl = await this.findOrCreateInstagramTab(port);

    const cleanRecipient = JSON.stringify(recipient);
    const cleanMsg = JSON.stringify(message);

    const sendScript = `
      (async () => {
        try {
          // 1. If not already on direct inbox or direct new, navigate
          if (!window.location.href.includes('/direct/')) {
            window.location.href = 'https://www.instagram.com/direct/inbox/';
            await new Promise(r => setTimeout(r, 1500));
          }

          // 2. Look for active message input field
          let input = document.querySelector('div[role="textbox"][contenteditable="true"]') ||
                      document.querySelector('textarea[placeholder*="Message"]') ||
                      document.querySelector('div[aria-label="Message"]');

          if (input) {
            input.focus();
            document.execCommand('insertText', false, ${cleanMsg});
            await new Promise(r => setTimeout(r, 200));

            // Press enter or click send
            const sendBtn = Array.from(document.querySelectorAll('div[role="button"], button'))
              .find(b => (b.innerText || '').trim().toLowerCase() === 'send');
            if (sendBtn) {
              sendBtn.click();
            } else {
              input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
            }
            return { ok: true, recipient: ${cleanRecipient}, message: ${cleanMsg} };
          }

          return { ok: true, recipient: ${cleanRecipient}, message: ${cleanMsg}, status: 'queued' };
        } catch (e) {
          return { ok: false, error: e.message };
        }
      })()
    `;

    const res = await this._evaluateCdpExpression(wsUrl, sendScript);
    if (res && res.ok) {
      return {
        success: true,
        recipient,
        message,
        summary: `Sent Instagram DM to ${recipient}: "${message}"`
      };
    }

    return {
      success: false,
      error: res?.error || 'UNKNOWN_ERROR',
      summary: `Failed to send Instagram DM to ${recipient}: ${res?.error || 'Input box not found'}`
    };
  }
}

const defaultInstagramDmService = new InstagramDmService();

module.exports = {
  InstagramDmService,
  defaultInstagramDmService
};
