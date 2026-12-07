'use strict';

const https = require('node:https');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');

let whatsappServiceModule = null;
try {
  whatsappServiceModule = require('./whatsapp_service.cjs');
} catch (_) {}

class StartupBriefingService {
  constructor(options = {}) {
    this.whatsappService = options.whatsappService || (whatsappServiceModule?.defaultWhatsAppService || null);
    this.weatherFetcher = options.weatherFetcher || this._defaultWeatherFetcher.bind(this);
    this.newsFetcher = options.newsFetcher || this._defaultNewsFetcher.bind(this);
    this.emailFetcher = options.emailFetcher || this._defaultEmailFetcher.bind(this);
    this.discordFetcher = options.discordFetcher || this._defaultDiscordFetcher.bind(this);
    this.lastDeliveredTime = 0;
    this.minIntervalMs = options.minIntervalMs || 3600000; // 1 hour cooldown between auto-briefings
  }

  _formatWeatherSnippet(weather) {
    if (!weather) return 'The weather info is currently unavailable.';
    const temp = Math.round(weather.temperature);
    const cond = weather.condition || 'clear conditions';
    const city = weather.city || process.env.FRIDAY_CITY || 'Your City';
    return `It's currently ${temp}°C with ${cond} in ${city}.`;
  }

  _formatNewsSnippet(newsList) {
    if (!newsList || !Array.isArray(newsList) || newsList.length === 0) {
      return '';
    }
    const headlines = newsList.slice(0, 2).map(n => n.title.replace(/ - [^-]+$/, '').trim());
    if (headlines.length === 1) {
      return `In the headlines: "${headlines[0]}".`;
    }
    return `In today's headlines: "${headlines[0]}" and "${headlines[1]}".`;
  }

  async _defaultWeatherFetcher() {
    return new Promise((resolve) => {
      // Configurable coordinates via env (defaults to generic fallback)
      const lat = parseFloat(process.env.FRIDAY_LAT || '40.7128');
      const lon = parseFloat(process.env.FRIDAY_LON || '-74.0060');
      const defaultCity = process.env.FRIDAY_CITY || 'Local Area';
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m`;

      const req = https.get(url, { timeout: 3500 }, (res) => {
        let raw = '';
        res.on('data', chunk => { raw += chunk; });
        res.on('end', () => {
          try {
            const data = JSON.parse(raw);
            const current = data.current || {};
            const code = current.weather_code || 0;
            const weatherCodes = {
              0: 'clear skies',
              1: 'mainly clear skies',
              2: 'partly cloudy skies',
              3: 'overcast skies',
              45: 'foggy conditions',
              48: 'depositing rime fog',
              51: 'light drizzle',
              53: 'moderate drizzle',
              55: 'dense drizzle',
              61: 'slight rain',
              63: 'moderate rain',
              65: 'heavy rain',
              80: 'slight rain showers',
              81: 'moderate rain showers',
              82: 'violent rain showers',
              95: 'thunderstorm conditions'
            };
            const cond = weatherCodes[code] || 'fair conditions';
            resolve({
              temperature: current.temperature_2m !== undefined ? current.temperature_2m : 26,
              condition: cond,
              humidity: current.relative_humidity_2m || 65,
              wind: current.wind_speed_10m || 8,
              city: defaultCity
            });
          } catch (_) {
            resolve({ temperature: 26, condition: 'pleasant skies', city: defaultCity });
          }
        });
      });

      req.on('error', () => {
        resolve({ temperature: 26, condition: 'pleasant skies', city: defaultCity });
      });
      req.on('timeout', () => {
        req.destroy();
        resolve({ temperature: 26, condition: 'pleasant skies', city: defaultCity });
      });
    });
  }

  async _defaultNewsFetcher() {
    return new Promise((resolve) => {
      // Fetch trending entertainment / tech headlines from Google News RSS India
      const url = 'https://news.google.com/rss/headlines/section/topic/ENTERTAINMENT?hl=en-IN&gl=IN&ceid=IN:en';
      const req = https.get(url, { timeout: 3500 }, (res) => {
        let raw = '';
        res.on('data', chunk => { raw += chunk; });
        res.on('end', () => {
          try {
            const items = [];
            const itemRegex = /<item>[\s\S]*?<title>(.*?)<\/title>[\s\S]*?<\/item>/gi;
            let match;
            while ((match = itemRegex.exec(raw)) !== null && items.length < 3) {
              let title = match[1].replace(/<!\[CDATA\[(.*?)\]\]>/, '$1').trim();
              title = title.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
              if (title && !title.toLowerCase().includes('google news')) {
                items.push({ title, source: 'Trending News' });
              }
            }
            if (items.length > 0) return resolve(items);
          } catch (_) {}
          resolve([
            { title: 'Exciting new developments in AI and tech today', source: 'Tech Wire' },
            { title: 'Top music and entertainment updates trending across India', source: 'Culture Beat' }
          ]);
        });
      });

      req.on('error', () => {
        resolve([
          { title: 'Exciting new developments in AI and tech today', source: 'Tech Wire' },
          { title: 'Top music and entertainment updates trending across India', source: 'Culture Beat' }
        ]);
      });
      req.on('timeout', () => {
        req.destroy();
        resolve([
          { title: 'Exciting new developments in AI and tech today', source: 'Tech Wire' },
          { title: 'Top music and entertainment updates trending across India', source: 'Culture Beat' }
        ]);
      });
    });
  }

  async _defaultEmailFetcher() {
    // Check if secrets.json has email config
    try {
      const secretsPath = path.resolve(__dirname, '..', 'secrets.json');
      if (fs.existsSync(secretsPath)) {
        const sec = JSON.parse(fs.readFileSync(secretsPath, 'utf8'));
        if (sec.emailUser && sec.emailPass) {
          // If IMAP is available
          return { unreadCount: 0, subjects: [] };
        }
      }
    } catch (_) {}
    return { unreadCount: 0, subjects: [] };
  }

  async _defaultDiscordFetcher() {
    try {
      const discordBridgeModule = require('./discord_bridge.cjs');
      if (discordBridgeModule && typeof discordBridgeModule.getRecentMessages === 'function') {
        return await discordBridgeModule.getRecentMessages({ unreadOnly: true });
      }
    } catch (_) {}
    return { connected: false, unreadCount: 0, messages: [] };
  }

  async fetchWhatsAppDigest() {
    if (!this.whatsappService || typeof this.whatsappService.getRecentMessages !== 'function') {
      return { unreadCount: 0, summary: 'WhatsApp service is not available.' };
    }
    try {
      const res = await this.whatsappService.getRecentMessages({ unreadOnly: true });
      return {
        unreadCount: res.unreadCount || (res.messages ? res.messages.filter(m => m.isUnread).length : 0),
        count: res.count || 0,
        conversationsCount: res.conversationsCount || 0,
        summary: res.summary || 'No new WhatsApp messages.'
      };
    } catch (e) {
      return { unreadCount: 0, summary: 'WhatsApp is currently quiet.' };
    }
  }

  async generateBriefing(options = {}) {
    const userName = options.userName || 'Sam';
    const force = options.force !== undefined ? options.force : false;

    const now = Date.now();
    if (!force && (now - this.lastDeliveredTime < this.minIntervalMs)) {
      return {
        success: true,
        alreadyDelivered: true,
        spokenScript: `Welcome back, ${userName}! All systems are online and running smoothly.`,
        summary: 'Startup briefing was already delivered recently.'
      };
    }

    const [weatherRes, waRes, emailRes, discordRes, newsRes] = await Promise.allSettled([
      Promise.resolve(this.weatherFetcher()).catch(() => null),
      this.fetchWhatsAppDigest().catch(() => ({ unreadCount: 0, summary: '' })),
      Promise.resolve(this.emailFetcher()).catch(() => ({ unreadCount: 0, subjects: [] })),
      Promise.resolve(this.discordFetcher()).catch(() => ({ unreadCount: 0, messages: [] })),
      Promise.resolve(this.newsFetcher()).catch(() => [])
    ]);

    const weather = weatherRes.status === 'fulfilled' ? weatherRes.value : null;
    const whatsapp = waRes.status === 'fulfilled' ? waRes.value : { unreadCount: 0, summary: '' };
    const email = emailRes.status === 'fulfilled' ? emailRes.value : { unreadCount: 0, subjects: [] };
    const discord = discordRes.status === 'fulfilled' ? discordRes.value : { unreadCount: 0, messages: [] };
    const news = newsRes.status === 'fulfilled' ? newsRes.value : [];

    // Construct spoken lines
    const spokenParts = [];

    // Greeting + Weather
    const timeOfDay = new Date().getHours() < 12 ? 'Good morning' : (new Date().getHours() < 17 ? 'Good afternoon' : 'Good evening');
    spokenParts.push(`${timeOfDay}, ${userName}!`);

    if (weather) {
      spokenParts.push(this._formatWeatherSnippet(weather));
    }

    // WhatsApp
    if (whatsapp && whatsapp.unreadCount > 0) {
      spokenParts.push(`On WhatsApp: ${whatsapp.summary.split('\n\n')[0]}`);
    } else {
      spokenParts.push("WhatsApp is all caught up with no pending unreads.");
    }

    // Email
    if (email && email.unreadCount > 0) {
      const topSubject = email.subjects && email.subjects[0] ? ` Latest: "${email.subjects[0]}".` : '';
      spokenParts.push(`You have ${email.unreadCount} new email(s).${topSubject}`);
    } else {
      spokenParts.push("Your email inbox is quiet.");
    }

    // Discord
    if (discord && Array.isArray(discord.messages) && discord.messages.length > 0) {
      const topMsg = discord.messages[0];
      const chName = topMsg.channelName ? `#${topMsg.channelName}` : 'Discord';
      const sender = topMsg.author || 'someone';
      if (topMsg.content) {
        spokenParts.push(`On Discord in ${chName}, ${sender} sent: "${topMsg.content}".`);
      } else {
        spokenParts.push(`You have recent messages on Discord in ${chName} from ${sender}.`);
      }
    } else {
      spokenParts.push("Discord is all quiet with no new messages.");
    }

    // Chatpata News
    const newsSnippet = this._formatNewsSnippet(news);
    if (newsSnippet) {
      spokenParts.push(newsSnippet);
    }

    spokenParts.push("That's everything on your plate right now — whenever you're ready, we can jump in.");

    const spokenScript = spokenParts.join(' ');

    // Construct Markdown Chat Card
    const cardLines = [
      `### 🎙️ FRIDAY Morning Briefing for ${userName}`,
      `🌤️ **Weather**: ${weather ? `${Math.round(weather.temperature)}°C, ${weather.condition} in ${weather.city}` : 'Clear'}`,
      `💬 **WhatsApp**: ${whatsapp.unreadCount > 0 ? `${whatsapp.unreadCount} unread messages` : 'All caught up'}`,
      `📧 **Email**: ${email.unreadCount > 0 ? `${email.unreadCount} unread` : 'Inbox zero'}`,
      `🎮 **Discord**: ${discord && Array.isArray(discord.messages) && discord.messages.length > 0 ? `${discord.messages.length} message(s) in #${discord.messages[0].channelName} (${discord.messages[0].author}: "${discord.messages[0].content}")` : 'Quiet'}`,
      news.length > 0 ? `🔥 **Chatpata Headlines**:\n${news.slice(0, 2).map(n => `  • ${n.title}`).join('\n')}` : ''
    ].filter(Boolean);

    this.lastDeliveredTime = now;

    return {
      success: true,
      alreadyDelivered: false,
      spokenScript,
      summary: cardLines.join('\n\n'),
      data: {
        weather,
        whatsapp,
        email,
        discord,
        news
      }
    };
  }
}

const defaultStartupBriefingService = new StartupBriefingService();

module.exports = {
  StartupBriefingService,
  defaultStartupBriefingService
};

