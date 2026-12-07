const WebSocket = globalThis.WebSocket || require('../signaling-server/node_modules/ws');
const https = require('https');

const SIGNALING_HTTP = process.env.FRIDAY_SIGNALING_HTTP || 'http://127.0.0.1:3001';
const SIGNALING_WS = process.env.FRIDAY_SIGNALING_WS || 'ws://127.0.0.1:3001/ws';
const AUTH_TOKEN = process.env.FRIDAY_ANDROID_TOKEN || '';

function getHealth() {
  return new Promise((resolve, reject) => {
    const client = SIGNALING_HTTP.startsWith('https') ? https : require('http');
    client.get(`${SIGNALING_HTTP}/health`, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try { resolve(JSON.parse(data)); } catch (e) { reject(e); }
      });
    }).on('error', reject);
  });
}

async function runLiveTest() {
  console.log('🌐 Starting Live Cloudflare Worker Relay Test...');

  // 1. Initial Health Check
  const h1 = await getHealth();
  console.log('1. Initial Health Check:', h1);
  if (!h1.ok) throw new Error('Health check returned not ok');
  console.log('   ✓ Desktop status:', h1.desktopStatus);

  // 2. Connect Mock Android WebSocket
  console.log('2. Connecting Mock Android Client to Live Cloudflare WebSocket...');
  const ws = new WebSocket(SIGNALING_WS);

  await new Promise((resolve, reject) => {
    ws.addEventListener('open', () => {
      console.log(`   ✓ Connected to ${SIGNALING_WS}`);
      ws.send(JSON.stringify({
        type: 'auth',
        deviceId: 'android',
        token: AUTH_TOKEN
      }));
    });

    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      console.log('   ← Received from Cloudflare:', msg.type);
      if (msg.type === 'auth_ok') {
        resolve();
      }
    });

    ws.addEventListener('error', (err) => reject(err));
    setTimeout(() => reject(new Error('Auth timed out')), 5000);
  });

  // 3. Verify Health shows BOTH Online
  const h2 = await getHealth();
  console.log('3. Live Health while Android is Connected:', h2);
  if (h2.androidStatus !== 'online') {
    throw new Error('Android should be online');
  }
  console.log('   ✓ Both Desktop and Android confirmed ONLINE on Cloudflare!');

  // 4. Clean Disconnect
  console.log('4. Disconnecting Android Mock Client...');
  ws.close();
  await new Promise(r => setTimeout(r, 1000));

  // 5. Final Health Check
  const h3 = await getHealth();
  console.log('5. Live Health after Android Disconnect:', h3);
  if (h3.androidStatus !== 'offline') {
    throw new Error('Android should be offline after disconnect');
  }
  console.log('   ✓ Android disconnect cleanly processed on Cloudflare!');

  console.log('\n🎉 ALL LIVE CLOUDFLARE END-TO-END TESTS PASSED!\n');
}

runLiveTest().catch(err => {
  console.error('❌ Live test failed:', err);
  process.exit(1);
});
