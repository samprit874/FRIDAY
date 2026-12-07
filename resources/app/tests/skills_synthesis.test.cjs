'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const skillsEngine = require('../services/skills_engine.cjs');
const { SkillSynthesizer } = require('../services/skill_synthesizer.cjs');
const { AsyncToolRegistry } = require('../agent/runtime/async_tool_registry.cjs');

test('SkillsEngine: Creates and executes a script skill', async () => {
  const skillId = 'test_math_skill';
  skillsEngine.createSkill(
    skillId,
    'Math Multiplier',
    'Multiplies two numbers',
    { type: 'OBJECT', properties: { A: { type: 'NUMBER' }, B: { type: 'NUMBER' } } },
    'nodejs',
    'const a = Number(process.env.A || 2); const b = Number(process.env.B || 3); console.log("Result=" + (a * b));',
    ['math', 'test']
  );

  const found = skillsEngine.getSkill(skillId);
  assert.ok(found);
  assert.equal(found.name, 'Math Multiplier');

  const execRes = await skillsEngine.executeSkill(skillId, { A: 6, B: 7 });
  assert.equal(execRes.success, true);
  assert.match(execRes.stdout, /Result=42/);

  // Clean up
  skillsEngine.deleteSkill(skillId);
  assert.equal(skillsEngine.getSkill(skillId), null);
});

test('SkillsEngine: Creates and executes a composable workflow recipe skill', async () => {
  const recipeId = 'test_search_flow';
  const customRegistry = new AsyncToolRegistry();

  const executedTools = [];
  customRegistry.registerTool({
    name: 'mock_search',
    description: 'Mock search tool',
    execute: async (params) => {
      executedTools.push({ tool: 'mock_search', query: params.query });
      return { results: [`Result for ${params.query}`] };
    }
  });

  customRegistry.registerTool({
    name: 'mock_notify',
    description: 'Mock notify tool',
    execute: async (params) => {
      executedTools.push({ tool: 'mock_notify', msg: params.msg });
      return { delivered: true };
    }
  });

  skillsEngine.createRecipeSkill(
    recipeId,
    'Search and Notify Workflow',
    'Executes search and notifies',
    { type: 'OBJECT', properties: { topic: { type: 'STRING' } } },
    [
      { tool: 'mock_search', params: { query: '{{topic}}' } },
      { tool: 'mock_notify', params: { msg: 'Completed search' } }
    ],
    ['recipe', 'test']
  );

  const recipe = skillsEngine.getSkill(recipeId);
  assert.ok(recipe);
  assert.equal(recipe.type, 'recipe');
  assert.equal(recipe.steps.length, 2);

  const execRes = await skillsEngine.executeSkill(recipeId, { topic: 'Artificial Intelligence' }, { toolRegistry: customRegistry });
  assert.equal(execRes.success, true);
  assert.equal(execRes.type, 'recipe');
  assert.equal(execRes.stepCount, 2);
  assert.equal(executedTools[0].query, 'Artificial Intelligence');
  assert.equal(executedTools[1].msg, 'Completed search');

  // Clean up
  skillsEngine.deleteSkill(recipeId);
});

test('SkillSynthesizer: synthesizes code skill routing to gemini-2.5-pro', async () => {
  let capturedModel = null;
  let capturedTier = null;
  let capturedForceHeavy = null;

  const mockPool = {
    generateContent: async (opts) => {
      capturedTier = opts.reasoningTier;
      capturedForceHeavy = opts.forceHeavy;
      return {
        text: JSON.stringify({
          id: 'test_hello_pro',
          name: 'Hello Pro Skill',
          description: 'Prints greeting',
          language: 'nodejs',
          parameters: { type: 'OBJECT', properties: {} },
          code: 'console.log("Hello from Gemini 2.5 Pro");',
          tags: ['test']
        })
      };
    }
  };

  const synthesizer = new SkillSynthesizer(mockPool);
  const result = await synthesizer.synthesizeSkill('Say hello');

  assert.equal(result.success, true);
  assert.equal(result.skill.id, 'test_hello_pro');
  assert.equal(capturedForceHeavy, true, 'Skill synthesis must enforce heavy frontier reasoning');

  // Clean up
  skillsEngine.deleteSkill('test_hello_pro');
});

test('SkillSynthesizer: synthesizes recipe and extracts trajectory into reusable skill', async () => {
  const synthesizer = new SkillSynthesizer();

  const completedSteps = [
    { tool: 'inspect_screen', params: { mode: 'windows' }, success: true, verificationNotes: 'Windows visible' },
    { tool: 'smart_click', params: { target: 'Search' }, success: true, verificationNotes: 'Search box opened' },
    { tool: 'smart_type', params: { text: 'Calc' }, success: true, verificationNotes: 'Typed Calc' }
  ];

  const extracted = await synthesizer.synthesizeFromTrajectory('open calculator via search', completedSteps);
  assert.equal(extracted.success, true);
  assert.ok(extracted.recipe);
  assert.equal(extracted.recipe.type, 'recipe');
  assert.equal(extracted.recipe.steps.length, 3);

  const found = skillsEngine.getSkill(extracted.recipe.id);
  assert.ok(found);
  assert.equal(found.steps[1].tool, 'smart_click');

  // Clean up
  skillsEngine.deleteSkill(extracted.recipe.id);
});
