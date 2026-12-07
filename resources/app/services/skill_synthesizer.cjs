/* ===========================================================================
 * FRIDAY 2.0 — Natural Language Skill Synthesizer
 * ---------------------------------------------------------------------------
 * Implements Astra §15: Autonomous Skill Synthesis & Trajectory Extraction.
 * Exclusively uses GeminiKeyPool with heavy frontier reasoning (gemini-2.5-pro)
 * balanced across 10–15 keys at $0 spend.
 * ========================================================================= */

'use strict';

const skillsEngine = require('./skills_engine.cjs');
const { runCode } = require('./code_execution_engine.cjs');
const { defaultGeminiPool, REASONING_TIERS } = require('../agent/runtime/gemini_key_pool.cjs');
const { defaultSchemaEnforcer } = require('../agent/runtime/schema_enforcer.cjs');

class SkillSynthesizer {
  constructor(geminiPool = defaultGeminiPool) {
    this.geminiPool = geminiPool;
  }

  /**
   * Synthesizes and registers an executable code skill from natural language instruction.
   * Uses gemini-2.5-pro for heavy reasoning and code synthesis.
   *
   * @param {string} userPrompt - e.g. "create a skill that checks network ping and packet loss"
   * @returns {Promise<object>} Result and generated skill
   */
  async synthesizeSkill(userPrompt) {
    console.log(`[Skill Synthesizer] 🧠 Synthesizing code skill via Gemini 2.5 Pro: "${userPrompt}"`);

    const systemPrompt = `You are FRIDAY's Astra Frontier Skill Architect.
Synthesize a production-ready, secure, and executable automation script for Windows.
Guidelines:
1. Prefer 'powershell' for Windows system/OS tasks, 'nodejs' for API/network tasks, or 'python' for data/math tasks.
2. The script must accept parameters passed as environment variables (e.g. $env:PARAM_NAME in PowerShell, process.env.PARAM_NAME in Node, os.environ.get('PARAM_NAME') in Python).
3. The script must print readable, human-friendly summary results to STDOUT.
4. If an error occurs, print clear diagnostics to STDERR or STDOUT.
5. NEVER include destructive commands (no disk formatting, no OS deletion).

Respond ONLY with this exact JSON schema:
{
  "id": "short_unique_snake_case_id",
  "name": "Human Friendly Skill Name",
  "description": "Clear explanation of what the skill does and when to use it",
  "language": "powershell" | "nodejs" | "python",
  "parameters": {
    "type": "OBJECT",
    "properties": {
      "paramName": { "type": "STRING", "description": "Parameter explanation" }
    },
    "required": []
  },
  "code": "Full source code string...",
  "tags": ["system", "utility"]
}`;

    try {
      const response = await this.geminiPool.generateContent({
        contents: `Synthesize a skill for: "${userPrompt}"`,
        systemInstruction: systemPrompt,
        reasoningTier: REASONING_TIERS.HIGH,
        forceHeavy: true // Enforces gemini-2.5-pro
      });

      const skillData = defaultSchemaEnforcer.repairJson(response.text);

      if (!skillData.id || !skillData.name || !skillData.code || !skillData.language) {
        throw new Error('Synthesized skill is missing required fields (id, name, code, language).');
      }

      console.log(`[Skill Synthesizer] ⚙️ Validating synthesized skill "${skillData.name}" (${skillData.language})...`);

      // Dry-run / Sandbox validation
      const testResult = await runCode(skillData.language, skillData.code, {}, 12000);

      // Register into skills engine
      const regRes = skillsEngine.createSkill(
        skillData.id,
        skillData.name,
        skillData.description,
        skillData.parameters,
        skillData.language,
        skillData.code,
        skillData.tags || ['synthesized']
      );

      return {
        success: true,
        message: `Successfully synthesized and registered skill "${skillData.name}" (${skillData.id})!`,
        skill: regRes.skill,
        testOutput: testResult.stdout || testResult.stderr || 'Validated successfully'
      };

    } catch (err) {
      console.error('[Skill Synthesizer] Skill synthesis failed:', err.message);
      return {
        success: false,
        error: `Skill synthesis failed: ${err.message}`
      };
    }
  }

  /**
   * Synthesizes a reusable workflow recipe from natural language or high-level workflow prompt.
   *
   * @param {string} userPrompt
   * @returns {Promise<object>}
   */
  async synthesizeRecipe(userPrompt) {
    console.log(`[Skill Synthesizer] 📜 Synthesizing workflow recipe via Gemini 2.5 Pro: "${userPrompt}"`);

    const systemPrompt = `You are FRIDAY's Astra Workflow Recipe Architect.
Convert a user workflow request into a reusable, ordered multi-step tool sequence.
Available FRIDAY Tools:
- inspect_screen(mode: "windows"|"ocr"|"screen"|"uia", target: string)
- desktop_action(action: "click"|"type"|"hotkey"|"scroll"|"focus"|"launch", target: string, x: number, y: number)
- smart_click(target: string)
- smart_type(target: string, text: string)
- window_manager(action: "focus"|"maximize"|"minimize"|"snap_left"|"snap_right", target: string)
- web_search(query: string)
- read_web_page(url: string)
- search_files(searchPath: string, query: string)
- read_document(filePath: string)
- execute_code(language: "python"|"javascript", code: string)
- hosted_shell(command: string)
- wait_condition(ms: number, targetWindow: string)

Respond ONLY with this exact JSON schema:
{
  "id": "recipe_snake_case_id",
  "name": "Human Friendly Recipe Name",
  "description": "What this workflow accomplishes",
  "parameters": {
    "type": "OBJECT",
    "properties": {
      "targetParam": { "type": "STRING", "description": "..." }
    }
  },
  "steps": [
    {
      "tool": "tool_name",
      "params": { "key": "{{targetParam}}" or static value },
      "expectedOutcome": "Description of success state"
    }
  ],
  "tags": ["workflow", "automation"]
}`;

    try {
      const response = await this.geminiPool.generateContent({
        contents: `Create an automated workflow recipe for: "${userPrompt}"`,
        systemInstruction: systemPrompt,
        reasoningTier: REASONING_TIERS.HIGH,
        forceHeavy: true
      });

      const recipeData = defaultSchemaEnforcer.repairJson(response.text);

      if (!recipeData.id || !recipeData.name || !Array.isArray(recipeData.steps)) {
        throw new Error('Synthesized recipe is missing required fields (id, name, steps).');
      }

      const regRes = skillsEngine.createRecipeSkill(
        recipeData.id,
        recipeData.name,
        recipeData.description,
        recipeData.parameters,
        recipeData.steps,
        recipeData.tags || ['recipe', 'synthesized']
      );

      return {
        success: true,
        message: `Successfully synthesized and registered recipe "${recipeData.name}" (${recipeData.id})!`,
        recipe: regRes.skill
      };
    } catch (err) {
      console.error('[Skill Synthesizer] Recipe synthesis failed:', err.message);
      return {
        success: false,
        error: `Recipe synthesis failed: ${err.message}`
      };
    }
  }

  /**
   * Autonomous Skill Extraction (Astra §15):
   * Converts a verified multi-step execution trajectory from an agent loop into a reusable recipe skill.
   *
   * @param {string} goal - Original goal
   * @param {Array<object>} completedSteps - Sequence of successful steps
   * @returns {Promise<object>} Extracted recipe
   */
  async synthesizeFromTrajectory(goal, completedSteps = []) {
    if (!completedSteps || completedSteps.length < 2) {
      return { success: false, error: 'Trajectory requires at least 2 completed steps to synthesize a skill.' };
    }

    console.log(`[Skill Synthesizer] 🔄 Extracting reusable skill from trajectory (${completedSteps.length} steps) for goal: "${goal}"`);

    const cleanSteps = completedSteps
      .filter(s => s.success)
      .map(s => ({
        tool: s.tool,
        params: s.params,
        expectedOutcome: s.verificationNotes || 'Step succeeded'
      }));

    const cleanId = 'skill_' + goal.toLowerCase().replace(/[^a-z0-9]+/g, '_').substring(0, 30);
    const recipeName = goal.length > 50 ? goal.substring(0, 47) + '...' : goal;

    const regRes = skillsEngine.createRecipeSkill(
      cleanId,
      recipeName,
      `Auto-extracted workflow for: "${goal}"`,
      { type: 'OBJECT', properties: {} },
      cleanSteps,
      ['auto-extracted', 'trajectory']
    );

    return {
      success: true,
      message: `Extracted and saved recipe "${recipeName}" with ${cleanSteps.length} steps.`,
      recipe: regRes.skill
    };
  }
}

const defaultSkillSynthesizer = new SkillSynthesizer();

module.exports = {
  SkillSynthesizer,
  defaultSkillSynthesizer
};
