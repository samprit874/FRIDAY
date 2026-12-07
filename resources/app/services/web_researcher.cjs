/* ===========================================================================
 * FRIDAY 2.0 — Services: Autonomous Web Research Engine (Astra §6)
 * ---------------------------------------------------------------------------
 * Implements the complete autonomous web research loop at 100% zero cost:
 * Search -> Open Sources -> Extract Markdown -> Reason & Compare -> Synthesize.
 *
 * Invariants:
 *   - 100% Zero Financial Cost ($0 spend): Uses free web search & native fetch.
 *   - Heavy Model Routing: Uses gemini-2.5-pro for deep multi-source synthesis.
 *   - Content Sanitization: Strips scripts, ads, and styles into clean markdown.
 * ========================================================================= */

'use strict';

const { defaultGeminiPool, REASONING_TIERS } = require('../agent/runtime/gemini_key_pool.cjs');

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';

class WebResearcher {
  constructor(options = {}) {
    this.geminiPool = options.geminiPool || defaultGeminiPool;
    this.logger = options.logger || console;
    this.fetchFn = options.fetchFn || globalThis.fetch;
    this.maxPageChars = options.maxPageChars || 15_000;
  }

  /**
   * Searches the web using free search endpoints and extracts title, URL, snippet.
   */
  async searchWeb(query, maxResults = 5) {
    if (!query || typeof query !== 'string') {
      throw new TypeError('query string is required for searchWeb.');
    }

    const cleanQuery = query.trim();
    const encoded = encodeURIComponent(cleanQuery);
    const searchUrl = `https://html.duckduckgo.com/html/?q=${encoded}`;

    try {
      const res = await this.fetchFn(searchUrl, {
        headers: { 'User-Agent': USER_AGENT }
      });

      if (!res.ok) {
        throw new Error(`Search request returned status ${res.status}`);
      }

      const html = await res.text();
      const results = this._parseSearchResults(html, maxResults);

      this.logger.log(`[WebResearcher] 🌐 Searched for "${cleanQuery}" -> Found ${results.length} sources`);
      return results;

    } catch (err) {
      this.logger.warn(`[WebResearcher] Search failed for "${cleanQuery}": ${err.message}`);
      return [];
    }
  }

  _parseSearchResults(html, maxResults) {
    const results = [];
    const linkRegex = /<a[^>]+class="[^"]*result__snippet[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
    const titleRegex = /<a[^>]+class="[^"]*result__url[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;

    // Alternative robust pattern matching blocks
    const blockRegex = /<div class="result__body">([\s\S]*?)<\/div>/gi;
    let blockMatch;

    while ((blockMatch = blockRegex.exec(html)) !== null && results.length < maxResults) {
      const block = blockMatch[1];

      // Extract title and url
      const titleMatch = /<a[^>]+class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i.exec(block);
      const snippetMatch = /<a[^>]+class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>/i.exec(block);

      if (titleMatch) {
        let rawUrl = titleMatch[1];
        // DuckDuckGo redirects through /l/?uddg=...
        const uddgMatch = rawUrl.match(/[?&]uddg=([^&]+)/);
        if (uddgMatch) {
          try {
            rawUrl = decodeURIComponent(uddgMatch[1]);
          } catch {}
        }

        const title = this._cleanText(titleMatch[2]);
        const snippet = snippetMatch ? this._cleanText(snippetMatch[1]) : '';

        if (rawUrl && title) {
          results.push({
            title,
            url: rawUrl,
            snippet
          });
        }
      }
    }

    // Fallback if structure differed
    if (results.length === 0) {
      let m;
      while ((m = linkRegex.exec(html)) !== null && results.length < maxResults) {
        results.push({
          title: this._cleanText(m[2]),
          url: m[1],
          snippet: this._cleanText(m[2])
        });
      }
    }

    return results;
  }

  /**
   * Fetches a web page and converts the core content to clean Markdown.
   */
  async readWebPage(url, options = {}) {
    if (!url || typeof url !== 'string') {
      throw new TypeError('url string is required for readWebPage.');
    }

    try {
      const res = await this.fetchFn(url, {
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(options.timeoutMs || 10_000)
      });

      if (!res.ok) {
        throw new Error(`Failed to fetch ${url} (HTTP ${res.status})`);
      }

      const html = await res.text();
      const markdown = this.htmlToMarkdown(html);

      const capped = markdown.length > this.maxPageChars
        ? markdown.slice(0, this.maxPageChars) + '\n\n...[content truncated]'
        : markdown;

      this.logger.log(`[WebResearcher] 📄 Read web page "${url}" (${capped.length} chars)`);

      return {
        success: true,
        url,
        length: capped.length,
        content: capped
      };

    } catch (err) {
      this.logger.warn(`[WebResearcher] Failed to read "${url}": ${err.message}`);
      return {
        success: false,
        url,
        error: err.message,
        content: ''
      };
    }
  }

  /**
   * Strips HTML markup, scripts, and navigation to produce clean readable markdown text.
   */
  htmlToMarkdown(html) {
    if (!html || typeof html !== 'string') return '';

    let text = html;

    // 1. Remove scripts, styles, iframes, SVGs, and header/footer/nav tags
    text = text.replace(/<script[\s\S]*?<\/script>/gi, '');
    text = text.replace(/<style[\s\S]*?<\/style>/gi, '');
    text = text.replace(/<svg[\s\S]*?<\/svg>/gi, '');
    text = text.replace(/<nav[\s\S]*?<\/nav>/gi, '');
    text = text.replace(/<footer[\s\S]*?<\/footer>/gi, '');
    text = text.replace(/<!--[\s\S]*?-->/g, '');

    // 2. Convert headers to Markdown
    text = text.replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, '\n# $1\n');
    text = text.replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, '\n## $1\n');
    text = text.replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, '\n### $1\n');
    text = text.replace(/<h[4-6][^>]*>([\s\S]*?)<\/h[4-6]>/gi, '\n#### $1\n');

    // 3. Convert paragraphs, breaks, and list items
    text = text.replace(/<p[^>]*>([\s\S]*?)<\/p>/gi, '\n$1\n');
    text = text.replace(/<br\s*\/?>/gi, '\n');
    text = text.replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, '\n- $1');

    // 4. Strip remaining HTML tags
    text = text.replace(/<[^>]+>/g, ' ');

    // 5. Decode basic HTML entities
    text = text
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&nbsp;/g, ' ');

    // 6. Clean up excessive whitespace
    text = text.replace(/[ \t]+/g, ' ');
    text = text.replace(/\n{3,}/g, '\n\n');

    return text.trim();
  }

  _cleanText(html) {
    return html.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  }

  /**
   * Complete autonomous research loop (Astra §6).
   * Search -> Open Sources -> Extract -> Compare -> Synthesize with Gemini Pro.
   */
  async conductResearch(topic, options = {}) {
    if (!topic || typeof topic !== 'string') {
      throw new TypeError('topic string is required for conductResearch.');
    }

    const cleanTopic = topic.trim();
    this.logger.log(`[WebResearcher] 🔬 Starting autonomous research loop on: "${cleanTopic}"`);

    // Step 1: Search
    const searchResults = await this.searchWeb(cleanTopic, options.maxSources || 4);
    if (searchResults.length === 0) {
      return {
        success: false,
        topic: cleanTopic,
        error: 'No search results found.'
      };
    }

    // Step 2 & 3: Open sources and extract content
    const sourceData = [];
    for (const src of searchResults.slice(0, 3)) {
      const page = await this.readWebPage(src.url, { timeoutMs: 6000 });
      if (page.success && page.content.length > 30) {
        sourceData.push({
          title: src.title,
          url: src.url,
          excerpt: page.content.slice(0, 4000)
        });
      }
    }

    // Step 4 & 5: Reason, compare evidence, and synthesize with Heavy Model (gemini-2.5-pro)
    const prompt = `You are FRIDAY's Astra Autonomous Research Synthesizer.
Objective: Conduct a thorough, objective, multi-source investigation on the topic.

Topic: "${cleanTopic}"

Evidence gathered from sources:
${JSON.stringify(sourceData, null, 2)}

Instructions:
1. Cross-reference facts and claims across the sources.
2. Formulate a cohesive, structured synthesis report:
   - Executive Summary
   - Key Facts & Analysis
   - Nuances, Disagreements, or Caveats
   - Sources Cited
3. Maintain high scientific rigor and avoid speculation.

Provide a comprehensive, polished markdown report.`;

    const res = await this.geminiPool.generateContent({
      contents: prompt,
      reasoningTier: REASONING_TIERS.HIGH,
      forceHeavy: true // Use gemini-2.5-pro for deep research synthesis
    });

    this.logger.log(`[WebResearcher] ✅ Synthesized research report for "${cleanTopic}"`);

    return {
      success: true,
      topic: cleanTopic,
      sourcesCount: sourceData.length,
      sources: sourceData.map(s => ({ title: s.title, url: s.url })),
      report: res.text
    };
  }

  /**
   * Fast, voice-optimized live information retriever.
   * Fetches real-time facts, definitions, release information, and news in seconds
   * without launching any browser or UI window.
   */
  async getLatestInformation(query, options = {}) {
    if (!query || typeof query !== 'string') {
      return {
        success: false,
        query: '',
        error: 'Query string is required.'
      };
    }

    const cleanQuery = query.trim();
    this.logger.log(`[WebResearcher] ⚡ Getting latest live information for: "${cleanQuery}"`);

    // Run Instant Answer API and DuckDuckGo search in parallel with timeout
    const timeoutMs = options.timeoutMs || 4500;
    const signal = AbortSignal.timeout(timeoutMs);

    const instantPromise = (async () => {
      try {
        const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(cleanQuery)}&format=json&no_html=1&skip_disambig=1`;
        const res = await this.fetchFn(url, {
          headers: { 'User-Agent': USER_AGENT },
          signal
        });
        if (res.ok) {
          const data = await res.json();
          return data;
        }
      } catch {
        /* best-effort */
      }
      return null;
    })();

    const searchPromise = (async () => {
      try {
        return await this.searchWeb(cleanQuery, options.maxSources || 4);
      } catch {
        return [];
      }
    })();

    const [instantData, searchResults] = await Promise.all([instantPromise, searchPromise]);

    const facts = [];
    let coreDefinition = '';

    if (instantData) {
      if (instantData.AbstractText && instantData.AbstractText.trim()) {
        coreDefinition = instantData.AbstractText.trim();
        facts.push(`Definition / Overview (${instantData.Heading || cleanQuery}): ${coreDefinition}`);
      }
      if (Array.isArray(instantData.RelatedTopics)) {
        for (const topic of instantData.RelatedTopics.slice(0, 2)) {
          if (topic && topic.Text && !facts.includes(topic.Text)) {
            facts.push(topic.Text);
          }
        }
      }
    }

    if (Array.isArray(searchResults) && searchResults.length > 0) {
      for (const res of searchResults) {
        if (res.snippet && res.snippet.trim()) {
          const snippetClean = res.snippet
            .replace(/&amp;/g, '&')
            .replace(/&#x27;/g, "'")
            .replace(/&quot;/g, '"')
            .replace(/<[^>]+>/g, '')
            .trim();
          facts.push(`${res.title}: ${snippetClean}`);
        }
      }
    }

    // Fallback: If still no facts, try a clean Wikipedia REST summary if it looks like an entity or concept
    if (facts.length === 0) {
      try {
        const entityGuess = cleanQuery
          .replace(/^(?:what\s+is|what\s+are|who\s+is|who\s+are|tell\s+me\s+about|explain)\s+/i, '')
          .replace(/[?!.]+$/, '')
          .trim();
        if (entityGuess.length > 0 && entityGuess.length < 50) {
          const wikiUrl = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(entityGuess)}`;
          const wikiRes = await this.fetchFn(wikiUrl, {
            headers: { 'User-Agent': USER_AGENT },
            signal: AbortSignal.timeout(2500)
          });
          if (wikiRes.ok) {
            const wikiData = await wikiRes.json();
            if (wikiData.extract) {
              coreDefinition = wikiData.extract;
              facts.push(`Wikipedia summary for ${wikiData.title}: ${wikiData.extract}`);
            }
          }
        }
      } catch {
        /* best effort */
      }
    }

    if (facts.length === 0) {
      return {
        success: false,
        query: cleanQuery,
        summary: `No live search data was found for "${cleanQuery}".`,
        facts: []
      };
    }

    const uniqueFacts = Array.from(new Set(facts)).slice(0, 5);
    const summaryText = uniqueFacts.join('\n\n');

    return {
      success: true,
      query: cleanQuery,
      coreDefinition,
      facts: uniqueFacts,
      summary: summaryText,
      sources: (searchResults || []).map(s => ({ title: s.title, url: s.url }))
    };
  }
}

const defaultWebResearcher = new WebResearcher();

module.exports = {
  WebResearcher,
  defaultWebResearcher
};

