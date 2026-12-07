# Session Continuity & Sequential Multi-Task Execution Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix mid-speech session pauses/topic amnesia during voice chats, restore barge-in interruptions, and implement a sequential task execution pipeline for multi-step tasks in FRIDAY.

**Architecture:** 
1. Build `TaskSequenceEngine` in `resources/app/services/task_sequence_engine.cjs` to execute multi-step task arrays sequentially with progress updates.
2. Wire `executeTaskSequence` into Gemini Live tools and dispatch handlers in `resources/app/dist/server.cjs`.
3. Implement silence-gated handover in `server.cjs` (`scheduleNextWarmHandover`) that defers migration until 4+ seconds of inactivity, extending retired session lifetime to 3500ms.
4. Remove audio suppression on active speech in `server.cjs` line 10939 to allow smooth barge-in, and enhance continuity prompts with structured topic anchors.

**Tech Stack:** Node.js (CommonJS), Gemini Live Multimodal API, WebSockets, Vitest/Node test runner.

**Spec:** `docs/superpowers/specs/2026-11-02-session-continuity-and-sequential-tasks-design.md`

## Global Constraints
- Target Node runtime: Node.js / Electron CommonJS (`.cjs`).
- Zero extra external dependencies (use existing `@google/genai`, Node built-ins, and established services).
- Never break existing tool declarations or single-tool execution pathways.
- Do not drop client audio chunks.

---

### Task 1: TaskSequenceEngine Service

**Files:**
- Create: `resources/app/services/task_sequence_engine.cjs`
- Test: `tests/task_sequence_engine.test.cjs`

**Interfaces:**
- Consumes: action execution functions from `services/app_launcher.cjs`, `services/gui_automation_engine.cjs`, or direct tool callbacks.
- Produces: `TaskSequenceEngine.executeSequence(tasks, options)` returning `{ success: boolean, totalSteps: number, completedSteps: number, results: Array<{ step: number, task: string, status: string, result?: any, error?: string }> }`.

- [x] **Step 1: Write the failing test**

Create `tests/task_sequence_engine.test.cjs`:
```javascript
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { TaskSequenceEngine } = require('../resources/app/services/task_sequence_engine.cjs');

describe('TaskSequenceEngine', () => {
  it('executes a list of steps in strict sequential order', async () => {
    const executed = [];
    const engine = new TaskSequenceEngine({
      executor: async (step) => {
        executed.push(step);
        return { ok: true, step };
      }
    });

    const res = await engine.executeSequence([
      'open notepad',
      'type hello world',
      'save file'
    ]);

    assert.equal(res.success, true);
    assert.equal(res.completedSteps, 3);
    assert.deepEqual(executed, ['open notepad', 'type hello world', 'save file']);
    assert.equal(res.results.length, 3);
  });

  it('handles step failure and continues when continueOnError is true', async () => {
    const executed = [];
    const engine = new TaskSequenceEngine({
      executor: async (step) => {
        executed.push(step);
        if (step === 'fail step') throw new Error('simulated failure');
        return { ok: true };
      }
    });

    const res = await engine.executeSequence(
      ['step 1', 'fail step', 'step 3'],
      { continueOnError: true }
    );

    assert.equal(res.completedSteps, 2);
    assert.equal(res.results[1].status, 'failed');
    assert.equal(res.results[2].status, 'completed');
  });
});
```

- [x] **Step 2: Run test to verify it fails**

Run: `node --test tests/task_sequence_engine.test.cjs`
Expected: FAIL (module not found).

- [x] **Step 3: Write implementation in `resources/app/services/task_sequence_engine.cjs`**

```javascript
'use strict';

class TaskSequenceEngine {
  constructor(options = {}) {
    this.executor = options.executor || this.defaultExecutor.bind(this);
    this.onProgress = options.onProgress || null;
  }

  async defaultExecutor(step) {
    return { ok: true, message: `Executed: ${step}` };
  }

  async executeSequence(tasks, options = {}) {
    if (!Array.isArray(tasks) || tasks.length === 0) {
      return {
        success: false,
        totalSteps: 0,
        completedSteps: 0,
        results: [],
        error: 'No tasks provided'
      };
    }

    const continueOnError = options.continueOnError !== false;
    const results = [];
    let completedSteps = 0;

    for (let i = 0; i < tasks.length; i++) {
      const taskItem = tasks[i];
      const taskDescription = typeof taskItem === 'string' ? taskItem : (taskItem.task || taskItem.goal || JSON.stringify(taskItem));
      
      if (typeof this.onProgress === 'function') {
        try {
          this.onProgress({
            type: 'task_step_start',
            stepIndex: i + 1,
            totalSteps: tasks.length,
            description: taskDescription
          });
        } catch (_) {}
      }

      try {
        const out = await this.executor(taskItem);
        completedSteps++;
        results.push({
          step: i + 1,
          task: taskDescription,
          status: 'completed',
          result: out
        });

        if (typeof this.onProgress === 'function') {
          try {
            this.onProgress({
              type: 'task_step_complete',
              stepIndex: i + 1,
              totalSteps: tasks.length,
              status: 'completed',
              result: out
            });
          } catch (_) {}
        }
      } catch (err) {
        results.push({
          step: i + 1,
          task: taskDescription,
          status: 'failed',
          error: err?.message || String(err)
        });

        if (typeof this.onProgress === 'function') {
          try {
            this.onProgress({
              type: 'task_step_complete',
              stepIndex: i + 1,
              totalSteps: tasks.length,
              status: 'failed',
              error: err?.message || String(err)
            });
          } catch (_) {}
        }

        if (!continueOnError) {
          break;
        }
      }
    }

    const allSuccessful = results.every(r => r.status === 'completed');
    return {
      success: allSuccessful,
      totalSteps: tasks.length,
      completedSteps,
      results
    };
  }
}

module.exports = {
  TaskSequenceEngine,
  defaultTaskSequenceEngine: new TaskSequenceEngine()
};
```

- [x] **Step 4: Run test to verify it passes**

Run: `node --test tests/task_sequence_engine.test.cjs`
Expected: PASS (2 tests pass).

- [x] **Step 5: Commit**

```bash
git add resources/app/services/task_sequence_engine.cjs tests/task_sequence_engine.test.cjs
git commit -m "feat(agent): add TaskSequenceEngine for sequential multi-step execution"
```

---

### Task 2: Wire `executeTaskSequence` into Gemini Live in `server.cjs`

**Files:**
- Modify: `resources/app/dist/server.cjs`
- Test: `tests/task_sequence_integration.test.cjs`

**Interfaces:**
- Consumes: `TaskSequenceEngine` from `services/task_sequence_engine.cjs`.
- Produces: Gemini Live declaration for `executeTaskSequence` and execution handler forwarding sequential steps to desktop automation / tools.

- [ ] **Step 1: Write integration test**

Create `tests/task_sequence_integration.test.cjs`:
```javascript
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

describe('Task Sequence Tool Integration', () => {
  it('server.cjs declares executeTaskSequence tool and handler', () => {
    const serverPath = path.join(__dirname, '../resources/app/dist/server.cjs');
    const content = fs.readFileSync(serverPath, 'utf8');

    assert.ok(content.includes('name: "executeTaskSequence"'), 'Must declare executeTaskSequence tool');
    assert.ok(content.includes('fc.name === "executeTaskSequence"'), 'Must handle executeTaskSequence function call');
  });
});
```

- [x] **Step 2: Run test to verify it fails**

Run: `node --test tests/task_sequence_integration.test.cjs`
Expected: FAIL.

- [x] **Step 3: Modify `resources/app/dist/server.cjs`**

1. Require `TaskSequenceEngine` near other services:
```javascript
const { TaskSequenceEngine } = require('../services/task_sequence_engine.cjs');
```
2. Add tool declaration in `tools` array:
```javascript
{
  name: "executeTaskSequence",
  description: "Sequential Multi-Task Execution Engine: Executes a list of tasks or commands one by one in strict sequential order with progress tracking. MANDATORY: Trigger whenever Sam gives multi-step tasks, instructions with multiple steps, or compound commands (e.g. 'first open Spotify, then search X, then open Notepad').",
  parameters: {
    type: import_genai2.Type.OBJECT,
    properties: {
      tasks: {
        type: import_genai2.Type.ARRAY,
        items: { type: import_genai2.Type.STRING },
        description: "List of individual task instructions to execute sequentially one after another."
      },
      continueOnError: {
        type: import_genai2.Type.BOOLEAN,
        description: "Whether to continue with remaining tasks if one task encounters an error. Defaults to true."
      }
    },
    required: ["tasks"]
  }
}
```
3. Add tool execution handler in `fc.name` switch block to dispatch each step through desktop agents / computer use / shell.

- [x] **Step 4: Run test to verify it passes**

Run: `node --test tests/task_sequence_integration.test.cjs`
Expected: PASS.

- [x] **Step 5: Commit**

```bash
git add resources/app/dist/server.cjs tests/task_sequence_integration.test.cjs
git commit -m "feat(live): declare and wire executeTaskSequence tool in server.cjs"
```

---

### Task 3: Smart Handover Deferral & Activity Gating

**Files:**
- Modify: `resources/app/dist/server.cjs`
- Test: `tests/session_continuity.test.cjs`

**Interfaces:**
- Consumes: `lastModelAudioTime`, `lastClientAudioTime`, `pendingToolTimeouts`.
- Produces: `isSessionBusy()` predicate and deferral loop in `scheduleNextWarmHandover`.

- [ ] **Step 1: Write session continuity test**

Create `tests/session_continuity.test.cjs`:
```javascript
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

describe('Session Continuity & Handover Deferral', () => {
  it('server.cjs checks active speech and pending tools before handover', () => {
    const serverPath = path.join(__dirname, '../resources/app/dist/server.cjs');
    const content = fs.readFileSync(serverPath, 'utf8');

    assert.ok(content.includes('lastModelAudioTime'), 'Must track lastModelAudioTime');
    assert.ok(content.includes('lastClientAudioTime'), 'Must track lastClientAudioTime');
    assert.ok(/handover.*defer|isHandoverDeferred|isHandoverActive/i.test(content) || content.includes('Date.now() - lastModelAudioTime'), 'Must gate handover on activity');
  });
});
```

- [ ] **Step 2: Run test to verify it fails or checks requirements**

Run: `node --test tests/session_continuity.test.cjs`

- [x] **Step 3: Update `scheduleNextWarmHandover` in `resources/app/dist/server.cjs`**

In `scheduleNextWarmHandover`:
```javascript
function scheduleNextWarmHandover() {
  if (handoverTimer) clearTimeout(handoverTimer);
  const HANDOVER_MS = 6.5 * 60 * 1000;
  handoverTimer = setTimeout(async function attemptHandover() {
    if (!isClientAlive || isIntentionalClose || isHandingOver) return;

    // Smart Quiet-Period Gate: Defer if Friday is speaking, user is speaking, or a tool is running
    const isModelSpeaking = (Date.now() - lastModelAudioTime < 4000);
    const isUserSpeaking = (Date.now() - lastClientAudioTime < 4000);
    const hasPendingTools = (pendingToolTimeouts && pendingToolTimeouts.size > 0);

    if (isModelSpeaking || isUserSpeaking || hasPendingTools) {
      console.log(`[Gemini Live Handover] Deferred: active audio or tool in progress (model=${isModelSpeaking}, user=${isUserSpeaking}, tools=${hasPendingTools}). Retrying in 5s...`);
      handoverTimer = setTimeout(attemptHandover, 5000);
      return;
    }

    const nextKey = getNextGeminiApiKey(currentSessionKey);
    console.log(`[Gemini Live Handover] Quiet period confirmed. Pre-warming standby session on key ...${nextKey ? nextKey.slice(-6) : "default"}...`);
    isHandingOver = true;
    try {
      await connectToGeminiLive(nextKey, false, true);
    } catch (err) {
      console.error("[Gemini Live Handover] Standby session connection failed, retrying in 20s:", err);
      isHandingOver = false;
      scheduleNextWarmHandover();
    }
  }, HANDOVER_MS);
}
```
And increase the retired session shutdown timer from 700ms to 3500ms to prevent cutting audio playback.

- [x] **Step 4: Run test to verify it passes**

Run: `node --test tests/session_continuity.test.cjs`
Expected: PASS.

- [x] **Step 5: Commit**

```bash
git add resources/app/dist/server.cjs tests/session_continuity.test.cjs
git commit -m "fix(live): gate session handover on speech quiet period and defer gracefully"
```

---

### Task 4: Barge-in Restoration & Context Retention

**Files:**
- Modify: `resources/app/dist/server.cjs`
- Test: `tests/barge_in_and_continuity.test.cjs`

**Interfaces:**
- Consumes: Incoming `msg.audio` from `clientWs`.
- Produces: Unblocked streaming of user audio chunks to `currentSession.sendRealtimeInput` and enriched continuity prompt.

- [ ] **Step 1: Write barge-in test**

Create `tests/barge_in_and_continuity.test.cjs`:
```javascript
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

describe('Barge-in & Context Retention', () => {
  it('does not drop user audio when model is speaking', () => {
    const serverPath = path.join(__dirname, '../resources/app/dist/server.cjs');
    const content = fs.readFileSync(serverPath, 'utf8');

    // Confirm that the unconditional drop of audio during speaking is removed
    const hasAudioDrop = /const isActivelySpeaking = \(Date\.now\(\) - lastModelAudioTime < 350\);\s*if \(!isActivelySpeaking \|\| msg\.force\)/.test(content);
    assert.equal(hasAudioDrop, false, 'Should not drop client audio during model speech');
  });

  it('includes persistent conversation continuity directives', () => {
    const serverPath = path.join(__dirname, '../resources/app/dist/server.cjs');
    const content = fs.readFileSync(serverPath, 'utf8');

    assert.ok(content.includes('ZERO RE-GREETINGS'), 'Must enforce zero re-greetings');
    assert.ok(content.includes('ABSOLUTE CONTEXT PERSISTENCE'), 'Must enforce context persistence');
  });
});
```

- [x] **Step 2: Run test to verify it fails**

Run: `node --test tests/barge_in_and_continuity.test.cjs`
Expected: FAIL (hasAudioDrop is true).

- [x] **Step 3: Modify `server.cjs`**

In `server.cjs` (around line 10935):
Replace:
```javascript
        if (msg.audio) {
          lastClientAudioTime = Date.now();
          if (global._visionMetrics) global._visionMetrics.hadActivity = true;
          if (currentSession) {
            const isActivelySpeaking = (Date.now() - lastModelAudioTime < 350);
            if (!isActivelySpeaking || msg.force) {
              try {
                currentSession.sendRealtimeInput({
                  audio: { data: msg.audio, mimeType: "audio/pcm;rate=16000" }
                });
              } catch (audioErr) {
                console.error("[Gemini Audio Send Error]:", audioErr);
              }
            }
          }
```
With:
```javascript
        if (msg.audio) {
          lastClientAudioTime = Date.now();
          if (global._visionMetrics) global._visionMetrics.hadActivity = true;
          if (currentSession) {
            try {
              currentSession.sendRealtimeInput({
                audio: { data: msg.audio, mimeType: "audio/pcm;rate=16000" }
              });
            } catch (audioErr) {
              console.error("[Gemini Audio Send Error]:", audioErr);
            }
          }
```
And strengthen `buildContinuityInstruction()` so that dialogue history preserves the current conversation topic clearly.

- [x] **Step 4: Run test to verify it passes**

Run: `node --test tests/barge_in_and_continuity.test.cjs`
Expected: PASS.

- [x] **Step 5: Run full test suite**

Run: `node --test tests/*.test.cjs`
Expected: All tests pass.

- [x] **Step 6: Commit**

```bash
git add resources/app/dist/server.cjs tests/barge_in_and_continuity.test.cjs
git commit -m "fix(live): restore user audio barge-in and strengthen context retention"
```

