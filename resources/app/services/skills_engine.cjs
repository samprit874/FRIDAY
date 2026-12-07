/* ===========================================================================
 * FRIDAY 2.0 — Dynamic Skills Engine
 * ---------------------------------------------------------------------------
 * Implements Astra §15: Reusable Skills Library & Synthesis.
 * Manages, stores, declares, and executes both:
 *   1. Executable Code Skills (Node.js, Python, PowerShell)
 *   2. Composable Workflow Recipes (Structured multi-step action sequences)
 *
 * Invariants:
 *   - 100% Zero-cost execution.
 *   - Auto-bridges into AsyncToolRegistry and DynamicToolSearch.
 * ========================================================================= */

'use strict';

const fs = require('fs');
const path = require('path');
const { runCode } = require('./code_execution_engine.cjs');
const { RISK_TIERS } = require('../agent/policy/risk_policy.cjs');

const SKILLS_DIR = path.join(__dirname, '..', 'data', 'skills');

if (!fs.existsSync(SKILLS_DIR)) {
  fs.mkdirSync(SKILLS_DIR, { recursive: true });
}

class SkillsEngine {
  constructor() {
    this.skills = new Map();
    this.loadSkills();
  }

  loadSkills() {
    this.skills.clear();
    if (!fs.existsSync(SKILLS_DIR)) return;

    try {
      const files = fs.readdirSync(SKILLS_DIR);
      for (const file of files) {
        if (file.endsWith('.json')) {
          try {
            const content = fs.readFileSync(path.join(SKILLS_DIR, file), 'utf8');
            const skill = JSON.parse(content);
            if (skill.id) {
              this.skills.set(skill.id.toLowerCase(), skill);
            }
          } catch (e) {
            console.error(`[Skills Engine] Failed to load skill ${file}:`, e.message);
          }
        }
      }
      console.log(`[Skills Engine] 🧩 Loaded ${this.skills.size} custom skills from ${SKILLS_DIR}`);
    } catch (err) {
      console.error('[Skills Engine] Error reading skills directory:', err.message);
    }
  }

  /**
   * Creates and persists an executable code skill.
   */
  createSkill(id, name, description, parameters, language, code, tags = []) {
    if (!id || !name || !language || !code) {
      throw new Error('Missing required fields: id, name, language, code');
    }

    const cleanId = String(id).toLowerCase().replace(/[^a-z0-9_-]/g, '_');

    const skill = {
      id: cleanId,
      name,
      description: description || '',
      type: 'script',
      parameters: parameters || { type: 'OBJECT', properties: {} },
      language: language.toLowerCase(), // powershell, nodejs, python
      code,
      tags: Array.isArray(tags) ? tags : [tags],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    const filePath = path.join(SKILLS_DIR, `${cleanId}.json`);
    fs.writeFileSync(filePath, JSON.stringify(skill, null, 2), 'utf8');
    this.skills.set(cleanId, skill);

    console.log(`[Skills Engine] ✨ Code skill "${name}" [${cleanId}] successfully registered!`);
    return { success: true, message: `Skill '${name}' (${cleanId}) saved and ready to use.`, skill };
  }

  /**
   * Creates and persists a composable workflow recipe skill (Astra §15).
   *
   * @param {string} id
   * @param {string} name
   * @param {string} description
   * @param {object} parameters
   * @param {Array<object>} steps - List of { tool, params, expectedOutcome }
   * @param {Array<string>} tags
   */
  createRecipeSkill(id, name, description, parameters, steps = [], tags = []) {
    if (!id || !name || !Array.isArray(steps) || steps.length === 0) {
      throw new Error('Recipe skill requires id, name, and non-empty steps array.');
    }

    const cleanId = String(id).toLowerCase().replace(/[^a-z0-9_-]/g, '_');

    const skill = {
      id: cleanId,
      name,
      description: description || '',
      type: 'recipe',
      parameters: parameters || { type: 'OBJECT', properties: {} },
      steps,
      tags: Array.isArray(tags) ? tags : [tags],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    const filePath = path.join(SKILLS_DIR, `${cleanId}.json`);
    fs.writeFileSync(filePath, JSON.stringify(skill, null, 2), 'utf8');
    this.skills.set(cleanId, skill);

    console.log(`[Skills Engine] 📜 Recipe skill "${name}" [${cleanId}] (${steps.length} steps) registered!`);
    return { success: true, message: `Recipe '${name}' (${cleanId}) saved.`, skill };
  }

  getSkill(skillNameOrId) {
    if (!skillNameOrId) return null;
    const query = String(skillNameOrId).toLowerCase().trim();

    // Exact ID match
    if (this.skills.has(query)) {
      return this.skills.get(query);
    }

    // Match by name or partial
    for (const s of this.skills.values()) {
      if (s.name.toLowerCase() === query || s.id.toLowerCase() === query) {
        return s;
      }
    }

    return null;
  }

  listSkills(filter = {}) {
    let result = Array.from(this.skills.values());

    if (filter.tag) {
      result = result.filter(s => s.tags && s.tags.includes(filter.tag));
    }
    if (filter.language) {
      result = result.filter(s => s.language === filter.language.toLowerCase());
    }
    if (filter.type) {
      result = result.filter(s => s.type === filter.type.toLowerCase());
    }

    return result.map(s => ({
      id: s.id,
      name: s.name,
      description: s.description,
      type: s.type || 'script',
      parameters: s.parameters,
      language: s.language,
      steps: s.steps,
      tags: s.tags,
      createdAt: s.createdAt
    }));
  }

  deleteSkill(skillNameOrId) {
    const skill = this.getSkill(skillNameOrId);
    if (!skill) {
      return { success: false, error: `Skill "${skillNameOrId}" not found.` };
    }

    const filePath = path.join(SKILLS_DIR, `${skill.id}.json`);
    if (fs.existsSync(filePath)) {
      try { fs.unlinkSync(filePath); } catch (e) {}
    }
    this.skills.delete(skill.id);
    console.log(`[Skills Engine] 🗑️ Deleted skill "${skill.name}" [${skill.id}]`);
    return { success: true, message: `Skill "${skill.name}" deleted successfully.` };
  }

  /**
   * Executes a registered skill (either script or composite recipe).
   */
  async executeSkill(skillNameOrId, args = {}, context = {}) {
    const skill = this.getSkill(skillNameOrId);
    if (!skill) {
      return { success: false, error: `Skill "${skillNameOrId}" not found.` };
    }

    console.log(`[Skills Engine] ⚡ Executing skill "${skill.name}" (${skill.type || 'script'}) with arguments:`, args);
    const startTime = Date.now();

    // 1. Workflow Recipe Execution
    if (skill.type === 'recipe') {
      const toolRegistry = context.toolRegistry || require('../agent/runtime/async_tool_registry.cjs').defaultToolRegistry;
      const stepOutcomes = [];

      try {
        for (let i = 0; i < skill.steps.length; i++) {
          const step = skill.steps[i];
          const toolName = step.tool || step.action;
          let params = { ...step.params };

          // Interpolate parameters from args (e.g. {{paramName}})
          params = this._interpolateParams(params, args);

          const stepRes = await toolRegistry.executeTool(toolName, params, context);
          stepOutcomes.push({ step: i + 1, tool: toolName, result: stepRes });

          if (!stepRes.success) {
            return {
              success: false,
              skillName: skill.name,
              skillId: skill.id,
              type: 'recipe',
              failedStep: i + 1,
              error: `Step ${i + 1} (${toolName}) failed: ${stepRes.error}`,
              stepOutcomes,
              durationMs: Date.now() - startTime
            };
          }
        }

        return {
          success: true,
          skillName: skill.name,
          skillId: skill.id,
          type: 'recipe',
          stepCount: skill.steps.length,
          stepOutcomes,
          durationMs: Date.now() - startTime
        };
      } catch (recipeErr) {
        return {
          success: false,
          skillName: skill.name,
          skillId: skill.id,
          error: recipeErr.message,
          durationMs: Date.now() - startTime
        };
      }
    }

    // 2. Standard Code Execution
    try {
      const execRes = await runCode(skill.language, skill.code, args || {}, 45000);
      const durationMs = Date.now() - startTime;

      return {
        success: execRes.success,
        skillName: skill.name,
        skillId: skill.id,
        type: 'script',
        language: skill.language,
        stdout: execRes.stdout?.trim() || '',
        stderr: execRes.stderr?.trim() || '',
        error: execRes.error,
        durationMs
      };
    } catch (err) {
      return {
        success: false,
        skillName: skill.name,
        skillId: skill.id,
        error: err.message,
        durationMs: Date.now() - startTime
      };
    }
  }

  _interpolateParams(params, args) {
    if (!params || typeof params !== 'object') return params;
    const result = { ...params };
    for (const [k, v] of Object.entries(result)) {
      if (typeof v === 'string' && v.startsWith('{{') && v.endsWith('}}')) {
        const argKey = v.slice(2, -2).trim();
        if (args[argKey] !== undefined) {
          result[k] = args[argKey];
        }
      }
    }
    return result;
  }

  /**
   * Automatically bridges all registered skills into AsyncToolRegistry.
   */
  bridgeToToolRegistry(toolRegistry) {
    if (!toolRegistry || typeof toolRegistry.registerTool !== 'function') return 0;
    let count = 0;

    for (const skill of this.skills.values()) {
      const toolName = `custom_skill_${skill.id}`;
      toolRegistry.registerTool({
        name: toolName,
        description: `[Custom User Skill] ${skill.name}: ${skill.description || 'Custom workflow'}`,
        parameters: skill.parameters || { type: 'object', properties: {} },
        riskTier: RISK_TIERS.TIER_2_MEDIUM,
        requiredLeases: [],
        timeoutMs: 45_000,
        execute: async (params, context) => {
          return await this.executeSkill(skill.id, params, context);
        }
      });
      count++;
    }

    return count;
  }

  /**
   * Generate Gemini Tool Function Declarations for all registered skills
   */
  getFunctionDeclarations() {
    const declarations = [];
    for (const s of this.skills.values()) {
      declarations.push({
        name: `custom_skill_${s.id}`,
        description: `[Custom User Skill] ${s.name}: ${s.description}`,
        parameters: s.parameters || { type: 'OBJECT', properties: {} }
      });
    }
    return declarations;
  }
}

const defaultSkillsEngine = new SkillsEngine();

module.exports = defaultSkillsEngine;
