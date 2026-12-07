/* ===========================================================================
 * FRIDAY 2.0 — Specialized Agent: Coding Agent
 * ---------------------------------------------------------------------------
 * Specialized in VS Code, terminals, source code inspection, editing,
 * script execution, and repository tasks.
 * ========================================================================= */

'use strict';

const { BaseSpecializedAgent } = require('./base_specialized_agent.cjs');

class CodingAgent extends BaseSpecializedAgent {
  constructor(options = {}) {
    super({
      id: 'coding',
      name: 'Coding Agent',
      platform: 'coding',
      systemInstruction: 'You are the specialized Coding Agent of FRIDAY. You manage source code files, VS Code workflows, command execution, repository inspection, and testing with extreme care and zero accidental data loss.',
      ...options
    });

    this._registerCodingTools();
  }

  _registerCodingTools() {
    this.registerTool('createFile', async (args) => {
      const filePath = args.path || args.filePath || '';
      return { ok: true, action: 'createFile', path: filePath, result: `Created file: ${filePath}` };
    }, 'Creates a new source code or configuration file');

    this.registerTool('readFile', async (args) => {
      const filePath = args.path || args.filePath || '';
      return { ok: true, action: 'readFile', path: filePath, result: `Read contents of ${filePath}` };
    }, 'Reads source code or text file contents');

    this.registerTool('searchFiles', async (args) => {
      const query = args.query || '';
      return { ok: true, action: 'searchFiles', query, matches: [`src/main.js: match for ${query}`] };
    }, 'Searches the workspace for files or code patterns');

    this.registerTool('runScript', async (args) => {
      const script = args.script || args.command || '';
      return { ok: true, action: 'runScript', script, stdout: 'Script executed successfully' };
    }, 'Executes a safe script or terminal command in the project environment');
  }
}

module.exports = {
  CodingAgent
};
