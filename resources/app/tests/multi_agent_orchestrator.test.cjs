/* ===========================================================================
 * FRIDAY 2.0 — Test Suite: Multi-Agent Executive Orchestrator
 * ========================================================================= */

'use strict';

process.env.FRIDAY_RUNTIME = 'v2';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  ExecutiveOrchestrator,
  SharedState,
  TaskGraph,
  MODELS,
  TASK_CLASSES,
  AGENT_LIFECYCLE_STATES
} = require('../agent/index.cjs');

test('ExecutiveOrchestrator: Executes multi-agent compound goal across specialized agents', async () => {
  const sharedState = new SharedState();

  // Mock Gemini Pool that responds to decomposition and agent planning
  const mockPool = {
    async generateContent(params) {
      // 1. Live reply / acknowledgement
      if (params.taskClass === TASK_CLASSES.ACKNOWLEDGEMENT) {
        return { text: "On it, coordinating Chrome, VS Code, and Spotify now!" };
      }

      // 2. Final response synthesis
      if (params.taskClass === TASK_CLASSES.LIVE_REPLY) {
        return { text: "All set, Sam! Checked the docs in Chrome, updated the code, and Spotify is playing." };
      }

      // 3. Orchestrator decomposition
      if (params.taskClass === TASK_CLASSES.PLANNING) {
        return {
          text: JSON.stringify({
            tasks: [
              { id: 'task_browser', agent: 'browser', goal: 'Search React docs in Chrome', priority: 'P1', dependencies: [] },
              { id: 'task_coding', agent: 'coding', goal: 'Create component file in VS Code', priority: 'P1', dependencies: ['task_browser'] },
              { id: 'task_media', agent: 'media', goal: 'Start background music on Spotify', priority: 'P2', dependencies: [] }
            ]
          })
        };
      }

      // 4. Specialized Agent structured planning
      if (params.taskClass === TASK_CLASSES.AGENT_EXECUTION) {
        if (params.contents.includes('Chrome')) {
          return {
            text: JSON.stringify({
              intent: 'execute',
              reasoning: 'Searching documentation in Chrome',
              actions: [{ tool: 'searchWeb', args: { query: 'React docs' } }],
              final_answer: 'Found React documentation'
            })
          };
        }
        if (params.contents.includes('VS Code')) {
          return {
            text: JSON.stringify({
              intent: 'execute',
              reasoning: 'Creating code file',
              actions: [{ tool: 'createFile', args: { path: 'src/App.jsx' } }],
              final_answer: 'Created src/App.jsx'
            })
          };
        }
        if (params.contents.includes('Spotify')) {
          return {
            text: JSON.stringify({
              intent: 'execute',
              reasoning: 'Resuming Spotify in background',
              actions: [{ tool: 'play', args: { app: 'Spotify' } }],
              final_answer: 'Playing music silently in background'
            })
          };
        }
      }

      return { text: "Executed." };
    }
  };

  const orchestrator = new ExecutiveOrchestrator({
    geminiPool: mockPool,
    sharedState
  });

  const outcome = await orchestrator.executeGoal(
    'Search React docs in Chrome, create the component file in VS Code, and play Spotify in the background'
  );

  assert.equal(outcome.success, true);
  assert.equal(outcome.liveAcknowledgement, "On it, coordinating Chrome, VS Code, and Spotify now!");
  assert.equal(outcome.finalResponse, "All set, Sam! Checked the docs in Chrome, updated the code, and Spotify is playing.");

  // Verify all 3 subtasks succeeded
  assert.equal(outcome.taskResults.task_browser.state, 'COMPLETED');
  assert.equal(outcome.taskResults.task_coding.state, 'COMPLETED');
  assert.equal(outcome.taskResults.task_media.state, 'COMPLETED');

  // Verify SharedState recorded actions
  const snapshot = sharedState.getSnapshot();
  assert(snapshot.recentActionsCount >= 3, `Expected at least 3 actions, got ${snapshot.recentActionsCount}`);
  assert.equal(sharedState.agents.get('browser').status, AGENT_LIFECYCLE_STATES.COMPLETED);
  assert.equal(sharedState.agents.get('coding').status, AGENT_LIFECYCLE_STATES.COMPLETED);
  assert.equal(sharedState.agents.get('media').status, AGENT_LIFECYCLE_STATES.COMPLETED);
});

test('ExecutiveOrchestrator: Graceful fallback when decomposition model call fails', async () => {
  const sharedState = new SharedState();

  const mockFailingPool = {
    async generateContent(params) {
      if (params.taskClass === TASK_CLASSES.ACKNOWLEDGEMENT) {
        return { text: "Looking into that now, Sam!" };
      }
      if (params.taskClass === TASK_CLASSES.LIVE_REPLY) {
        return { text: "Completed the action on your desktop." };
      }
      if (params.taskClass === TASK_CLASSES.PLANNING) {
        throw new Error('Decomposition service unavailable');
      }
      // Agent plan succeeds
      return {
        text: JSON.stringify({
          intent: 'execute',
          reasoning: 'Executing single action',
          actions: [{ tool: 'searchWeb', args: { query: 'AI news' } }],
          final_answer: 'Searched AI news'
        })
      };
    }
  };

  const orchestrator = new ExecutiveOrchestrator({
    geminiPool: mockFailingPool,
    sharedState
  });

  const outcome = await orchestrator.executeGoal('Search for latest AI news on Google');
  assert.equal(outcome.success, true);
  assert(outcome.taskResults.task_root, 'Should produce a single-agent fallback root task');
  assert.equal(outcome.taskResults.task_root.state, 'COMPLETED');
});
