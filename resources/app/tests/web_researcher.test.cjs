/* ===========================================================================
 * FRIDAY 2.0 — Unit Test: Autonomous Web Researcher (Astra §6)
 * ========================================================================= */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.FRIDAY_RUNTIME = 'v2';

const { WebResearcher } = require('../services/web_researcher.cjs');

test('WebResearcher: htmlToMarkdown sanitizes scripts and converts tags', () => {
  const researcher = new WebResearcher();
  const rawHtml = `
    <html>
      <head><script>alert('malicious')</script><style>body { color: red; }</style></head>
      <body>
        <nav><a href="/home">Home</a></nav>
        <h1>Article Title</h1>
        <p>This is a paragraph with &quot;quotes&quot; and &amp; symbols.</p>
        <ul>
          <li>Point 1</li>
          <li>Point 2</li>
        </ul>
        <footer>Copyright 2026</footer>
      </body>
    </html>
  `;

  const md = researcher.htmlToMarkdown(rawHtml);
  assert.match(md, /# Article Title/);
  assert.match(md, /This is a paragraph with "quotes" and & symbols\./);
  assert.match(md, /- Point 1/);
  assert.doesNotMatch(md, /alert\('malicious'\)/);
  assert.doesNotMatch(md, /color: red/);
});

test('WebResearcher: searchWeb parses search result snippets cleanly', async () => {
  const mockHtml = `
    <div class="result__body">
      <a class="result__a" href="https://example.com/ai-report">AI Frontier Overview</a>
      <a class="result__snippet" href="#">Comprehensive study on autonomous AI systems in 2026.</a>
    </div>
    <div class="result__body">
      <a class="result__a" href="https://example.com/astra-docs">Astra Architecture</a>
      <a class="result__snippet" href="#">Technical breakdown of end-to-end multi-agent capabilities.</a>
    </div>
  `;

  const mockFetch = async () => ({
    ok: true,
    text: async () => mockHtml
  });

  const researcher = new WebResearcher({
    fetchFn: mockFetch,
    logger: { log: () => {}, warn: () => {} }
  });

  const results = await researcher.searchWeb('Astra capabilities', 5);
  assert.equal(results.length, 2);
  assert.equal(results[0].title, 'AI Frontier Overview');
  assert.equal(results[0].url, 'https://example.com/ai-report');
  assert.match(results[0].snippet, /Comprehensive study/);
  assert.equal(results[1].title, 'Astra Architecture');
});

test('WebResearcher: conductResearch coordinates multi-source synthesis', async () => {
  const mockFetch = async (url) => {
    if (url.includes('duckduckgo.com')) {
      return {
        ok: true,
        text: async () => `
          <div class="result__body">
            <a class="result__a" href="https://test.org/source1">Source 1</a>
            <a class="result__snippet">Evidence snippet 1</a>
          </div>
        `
      };
    }
    return {
      ok: true,
      text: async () => '<html><body><h1>Source 1 Title</h1><p>Detailed evidence content for research.</p></body></html>'
    };
  };

  const mockGeminiPool = {
    generateContent: async (params) => ({
      text: '# Research Report: Astra\n\n## Executive Summary\nAstra represents a major shift toward tool-using agents.',
      model: 'gemini-2.5-pro',
      keyId: 'AIzaSy...0001'
    })
  };

  const researcher = new WebResearcher({
    fetchFn: mockFetch,
    geminiPool: mockGeminiPool,
    logger: { log: () => {}, warn: () => {} }
  });

  const result = await researcher.conductResearch('OpenAI Astra');
  assert.equal(result.success, true);
  assert.equal(result.topic, 'OpenAI Astra');
  assert.equal(result.sourcesCount, 1);
  assert.match(result.report, /Executive Summary/);
});

test('WebResearcher: getLatestInformation returns instant answer and web snippets cleanly', async () => {
  const mockFetch = async (url) => {
    if (url.includes('api.duckduckgo.com')) {
      return {
        ok: true,
        json: async () => ({
          Heading: 'N8n',
          AbstractText: 'n8n is an open-source workflow automation tool.',
          RelatedTopics: [{ Text: 'Workflow automation software' }]
        })
      };
    }
    if (url.includes('html.duckduckgo.com')) {
      return {
        ok: true,
        text: async () => `
          <div class="result__body">
            <a class="result__a" href="https://n8n.io">n8n Workflow Automation</a>
            <a class="result__snippet">Fair-code workflow automation platform with AI capabilities.</a>
          </div>
        `
      };
    }
    return { ok: false, status: 404 };
  };

  const researcher = new WebResearcher({
    fetchFn: mockFetch,
    logger: { log: () => {}, warn: () => {} }
  });

  const res = await researcher.getLatestInformation('what is n8n');
  assert.equal(res.success, true);
  assert.equal(res.query, 'what is n8n');
  assert.match(res.coreDefinition, /open-source workflow automation/i);
  assert.ok(res.facts.length >= 2);
  assert.match(res.summary, /n8n/i);
});

test('WebResearcher: getLatestInformation handles empty or invalid query safely', async () => {
  const researcher = new WebResearcher({
    logger: { log: () => {}, warn: () => {} }
  });

  const res = await researcher.getLatestInformation('');
  assert.equal(res.success, false);
  assert.equal(res.error, 'Query string is required.');
});

