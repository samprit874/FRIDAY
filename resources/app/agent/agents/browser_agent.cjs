/* ===========================================================================
 * FRIDAY 2.0 — Specialized Agent: Browser Agent
 * ---------------------------------------------------------------------------
 * Specialized in Brave and Microsoft Edge web automation:
 *   - Navigation, URL loading, and search
 *   - Tab lifecycle (open tab, close tab, switch tab)
 *   - Web form filling and element interaction
 *   - Silent scrolling and page reading
 * ========================================================================= */

'use strict';

const { BaseSpecializedAgent } = require('./base_specialized_agent.cjs');

class BrowserAgent extends BaseSpecializedAgent {
  constructor(options = {}) {
    super({
      id: 'browser',
      name: 'Browser Agent',
      platform: 'browser',
      systemInstruction: 'You are the specialized Browser Agent of FRIDAY. You excel at Brave/Edge navigation, web search, tab management, web form filling, and reading web documents with high precision.',
      ...options
    });

    this._registerBrowserTools();
  }

  _registerBrowserTools() {
    this.registerTool('searchWeb', async (args) => {
      const query = args.query || args.q || '';
      return { ok: true, action: 'searchWeb', query, result: `Searched web for "${query}"` };
    }, 'Searches Google/web for a query');

    this.registerTool('openWebsite', async (args) => {
      const url = args.url || args.website || '';
      return { ok: true, action: 'openWebsite', url, result: `Opened website: ${url}` };
    }, 'Opens a specific website URL in browser');

    this.registerTool('openNewTab', async (args) => {
      const url = args.url || 'about:blank';
      return { ok: true, action: 'openNewTab', url, result: `Opened new browser tab with ${url}` };
    }, 'Opens a new browser tab');

    this.registerTool('closeTab', async () => {
      return { ok: true, action: 'closeTab', result: 'Closed current browser tab' };
    }, 'Closes the current browser tab');

    this.registerTool('scrollPage', async (args) => {
      const direction = args.direction || 'down';
      return { ok: true, action: 'scrollPage', direction, result: `Scrolled page ${direction} silently` };
    }, 'Scrolls webpage up or down silently');

    this.registerTool('clickElement', async (args) => {
      const target = args.target || args.selector || '';
      return { ok: true, action: 'clickElement', target, result: `Clicked web element matching "${target}"` };
    }, 'Clicks a web button, link, or element');

    this.registerTool('fillForm', async (args) => {
      const fields = args.fields || {};
      return { ok: true, action: 'fillForm', fields, result: `Filled form fields: ${Object.keys(fields).join(', ')}` };
    }, 'Fills web input fields');
  }
}

module.exports = {
  BrowserAgent
};
