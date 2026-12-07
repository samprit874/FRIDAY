'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { StartupBriefingService } = require('../resources/app/services/startup_briefing_service.cjs');

test('StartupBriefingService: formats weather into friendly spoken dialogue', () => {
  const service = new StartupBriefingService();
  const weatherData = {
    temperature: 28.4,
    condition: 'clear skies',
    city: 'Tokyo'
  };

  const text = service._formatWeatherSnippet(weatherData);
  assert.match(text, /28/);
  assert.match(text, /clear skies/i);
  assert.match(text, /Tokyo/i);
});

test('StartupBriefingService: formats WhatsApp digest from WhatsAppService', async () => {
  const mockWhatsApp = {
    getRecentMessages: async () => ({
      success: true,
      count: 3,
      unreadCount: 3,
      conversationsCount: 2,
      summary: 'You have 3 unread messages across 2 chats: 2 from PNS Family and 1 from Dad.'
    })
  };

  const service = new StartupBriefingService({ whatsappService: mockWhatsApp });
  const digest = await service.fetchWhatsAppDigest();
  assert.equal(digest.unreadCount, 3);
  assert.match(digest.summary, /3 unread messages/i);
});

test('StartupBriefingService: formats chatpata news stories into spicy headlines', () => {
  const service = new StartupBriefingService();
  const mockNews = [
    { title: 'Shah Rukh Khan announces new action thriller', source: 'Bollywood Hungama' },
    { title: 'ISRO gears up for Chandrayaan-4 landing site selection', source: 'Tech Wire' }
  ];

  const newsSummary = service._formatNewsSnippet(mockNews);
  assert.match(newsSummary, /Shah Rukh Khan/i);
  assert.match(newsSummary, /Chandrayaan/i);
});

test('StartupBriefingService: generates complete friendly conversational briefing script', async () => {
  const mockWhatsApp = {
    getRecentMessages: async () => ({
      success: true,
      count: 2,
      unreadCount: 2,
      conversationsCount: 1,
      summary: 'You have 2 unread messages from Alex.'
    })
  };

  const service = new StartupBriefingService({
    whatsappService: mockWhatsApp,
    weatherFetcher: async () => ({ temperature: 27, condition: 'partly cloudy', city: 'Tokyo' }),
    newsFetcher: async () => [{ title: 'India wins exciting cricket thriller', source: 'Sports Daily' }],
    emailFetcher: async () => ({ unreadCount: 1, subjects: ['Interview Invitation from TechCorp'] }),
    discordFetcher: async () => ({ unreadCount: 0, messages: [] })
  });

  const briefing = await service.generateBriefing({ userName: 'User' });
  assert.equal(briefing.success, true);
  assert.match(briefing.spokenScript, /User/i);
  assert.match(briefing.spokenScript, /27.*partly cloudy/i);
  assert.match(briefing.spokenScript, /Alex/i);
  assert.match(briefing.spokenScript, /Interview Invitation/i);
  assert.match(briefing.spokenScript, /India wins/i);
});

test('StartupBriefingService: formats real Discord messages from guild channels', async () => {
  const service = new StartupBriefingService({
    whatsappService: { getRecentMessages: async () => ({ unreadCount: 0, count: 0, summary: '' }) },
    weatherFetcher: async () => ({ temperature: 26, condition: 'clear', city: 'Tokyo' }),
    newsFetcher: async () => [],
    emailFetcher: async () => ({ unreadCount: 0, subjects: [] }),
    discordFetcher: async () => ({
      unreadCount: 2,
      messages: [
        { author: 'Alex', channelName: 'general', content: 'Hello' },
        { author: 'Alex', channelName: 'friday-chat', content: 'Check this out' }
      ]
    })
  });

  const briefing = await service.generateBriefing({ userName: 'User', force: true });
  assert.equal(briefing.success, true);
  assert.match(briefing.spokenScript, /Discord/i);
  assert.match(briefing.spokenScript, /Alex/i);
  assert.match(briefing.spokenScript, /general|friday-chat/i);
});

test('StartupBriefingService: handles offline or failing sub-services gracefully', async () => {
  const service = new StartupBriefingService({
    whatsappService: { getRecentMessages: async () => { throw new Error('Network error'); } },
    weatherFetcher: async () => { throw new Error('Weather API down'); },
    newsFetcher: async () => { throw new Error('News RSS down'); },
    emailFetcher: async () => { throw new Error('IMAP down'); },
    discordFetcher: async () => { throw new Error('Discord down'); }
  });

  const briefing = await service.generateBriefing({ userName: 'User' });
  assert.equal(briefing.success, true);
  assert.match(briefing.spokenScript, /User/i);
  assert.ok(briefing.spokenScript.length > 20);
});

