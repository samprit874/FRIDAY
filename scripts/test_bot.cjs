const https = require('https');
const fs = require('fs');
const sec = JSON.parse(fs.readFileSync('resources/app/secrets.json', 'utf8'));

function botGet(url) {
  return new Promise((resolve, reject) => {
    https.get(url, {
      headers: {
        'Authorization': `Bot ${sec.discordBotToken}`,
        'User-Agent': 'FridayDesktop (v2.0)'
      }
    }, (res) => {
      let raw = '';
      res.on('data', chunk => { raw += chunk; });
      res.on('end', () => {
        try {
          resolve(JSON.parse(raw));
        } catch (_) {
          resolve(raw);
        }
      });
    }).on('error', reject);
  });
}

async function testBot() {
  const me = await botGet('https://discord.com/api/v10/users/@me');
  console.log('Bot User:', me);
  const guilds = await botGet('https://discord.com/api/v10/users/@me/guilds');
  console.log('Bot Guilds:', guilds);
}

testBot();

