/* ===========================================================================
 * FRIDAY 2.0 — Test Suite: Live Reply Conversational Brain
 * ========================================================================= */

'use strict';

process.env.FRIDAY_RUNTIME = 'v2';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  LiveReplyRouter,
  MODELS
} = require('../agent/index.cjs');

test('LiveReplyRouter: Generates natural acknowledgement with mock pool', async () => {
  let capturedModel = null;
  let capturedPriority = null;

  const mockPool = {
    async generateContent(params) {
      capturedModel = params.model;
      capturedPriority = params.priority;
      return { text: "On it, opening Chrome right now, Sam!" };
    }
  };

  const router = new LiveReplyRouter({ geminiPool: mockPool });
  const ack = await router.generateAcknowledgement('Open Chrome and search for documentation');

  assert.equal(ack, "On it, opening Chrome right now, Sam!");
  assert.equal(capturedModel, MODELS.LIVE); // gemini-2.5-flash
  assert.equal(capturedPriority, 0); // P0 priority
});

test('LiveReplyRouter: If primary live model fails, automatically falls back to 3.8 flash', async () => {
  let attemptCount = 0;
  const attemptedModels = [];

  const mockPool = {
    async generateContent(params) {
      attemptCount++;
      attemptedModels.push(params.model);
      if (params.model === MODELS.LIVE) {
        const err = new Error('Model models/gemini-2.5-flash is not available');
        err.status = 404;
        throw err;
      }
      return { text: "Right away, Sam! Checking that out on 3.8 Flash." };
    }
  };

  const router = new LiveReplyRouter({ geminiPool: mockPool });
  const ack = await router.generateAcknowledgement('Play something on Spotify');

  assert.equal(attemptCount, 2);
  assert.equal(attemptedModels[0], MODELS.LIVE); // First tried 2.5-flash
  assert.equal(attemptedModels[1], MODELS.FALLBACK_UNIVERSAL); // Then fell back to gemini-3.8-flash
  assert.equal(ack, "Right away, Sam! Checking that out on 3.8 Flash.");
});

test('LiveReplyRouter: Synthesizes final response from completed task results', async () => {
  const mockPool = {
    async generateContent() {
      return { text: "I've loaded YouTube and started playback for you, Sam!" };
    }
  };

  const router = new LiveReplyRouter({ geminiPool: mockPool });
  const finalReply = await router.generateFinalResponse(
    'Play Believer on YouTube',
    { browser: 'Opened YouTube and started Believer' }
  );

  assert.equal(finalReply, "I've loaded YouTube and started playback for you, Sam!");
});
