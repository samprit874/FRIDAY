'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { WebSocketServer } = require('ws');
const { InstagramDmService } = require('../resources/app/services/instagram_dm_service.cjs');

test('InstagramDmService: isPortOpen returns true when port is listening and false when closed', async () => {
  const service = new InstagramDmService();
  const closed = await service.isPortOpen(19223);
  assert.equal(closed, false);

  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ Browser: 'Brave/1.0' }));
  });
  await new Promise(r => server.listen(19224, '127.0.0.1', r));

  try {
    const open = await service.isPortOpen(19224);
    assert.equal(open, true);
  } finally {
    server.close();
  }
});

test('InstagramDmService: getRecentDms fetches threads over mock CDP WebSocket', async () => {
  const service = new InstagramDmService();

  // Create mock CDP HTTP and WebSocket server
  const server = http.createServer((req, res) => {
    if (req.url === '/json') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify([
        {
          id: 'tab-1',
          type: 'page',
          url: 'https://www.instagram.com/direct/inbox/',
          webSocketDebuggerUrl: 'ws://127.0.0.1:19225/devtools/page/tab-1'
        }
      ]));
    } else {
      res.writeHead(404);
      res.end();
    }
  });

  const wss = new WebSocketServer({ server });
  wss.on('connection', (ws) => {
    ws.on('message', (msg) => {
      const data = JSON.parse(msg);
      if (data.method === 'Runtime.evaluate') {
        ws.send(JSON.stringify({
          id: data.id,
          result: {
            result: {
              type: 'string',
              value: JSON.stringify([
                { username: 'alex', snippet: 'Hey, are you free tomorrow?', isUnread: true, timestamp: '10m' },
                { username: 'sarah', snippet: 'Sent you the photos!', isUnread: false, timestamp: '1h' }
              ])
            }
          }
        }));
      }
    });
  });

  await new Promise(r => server.listen(19225, '127.0.0.1', r));

  try {
    const res = await service.getRecentDms({ port: 19225 });
    assert.equal(res.success, true);
    assert.equal(res.threads.length, 2);
    assert.equal(res.threads[0].username, 'alex');
    assert.equal(res.threads[0].isUnread, true);
    assert.match(res.summary, /alex.*unread/i);
  } finally {
    wss.close();
    server.close();
  }
});

test('InstagramDmService: sendDm executes recipient search and send over mock CDP', async () => {
  const service = new InstagramDmService();

  const server = http.createServer((req, res) => {
    if (req.url === '/json') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify([
        {
          id: 'tab-1',
          type: 'page',
          url: 'https://www.instagram.com/direct/inbox/',
          webSocketDebuggerUrl: 'ws://127.0.0.1:19226/devtools/page/tab-1'
        }
      ]));
    } else {
      res.writeHead(404);
      res.end();
    }
  });

  const wss = new WebSocketServer({ server });
  wss.on('connection', (ws) => {
    ws.on('message', (msg) => {
      const data = JSON.parse(msg);
      if (data.method === 'Runtime.evaluate') {
        ws.send(JSON.stringify({
          id: data.id,
          result: {
            result: {
              type: 'object',
              value: { ok: true, recipient: 'alex', message: 'See you at 5!' }
            }
          }
        }));
      }
    });
  });

  await new Promise(r => server.listen(19226, '127.0.0.1', r));

  try {
    const res = await service.sendDm('alex', 'See you at 5!', { port: 19226 });
    assert.equal(res.success, true);
    assert.equal(res.recipient, 'alex');
    assert.equal(res.message, 'See you at 5!');
  } finally {
    wss.close();
    server.close();
  }
});

test('InstagramDmService: getRecentDms and sendDm return error when port is closed', async () => {
  const service = new InstagramDmService();
  const resDms = await service.getRecentDms({ port: 19227 });
  assert.equal(resDms.success, false);
  assert.equal(resDms.error, 'PORT_CLOSED');

  const resSend = await service.sendDm('alex', 'hello', { port: 19227 });
  assert.equal(resSend.success, false);
  assert.equal(resSend.error, 'PORT_CLOSED');
});

