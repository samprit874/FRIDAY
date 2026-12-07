# FRIDAY Upgrade: Session Continuity & Sequential Multi-Task Execution

## Overview
This design addresses two critical operational deficiencies in FRIDAY:
1. **Mid-conversation pauses and memory loss**: Abrupt session handovers and dropped barge-in audio causing FRIDAY to pause mid-sentence, lose conversation context, and re-greet the user like a new conversation.
2. **Inability to execute tasks one by one**: Lack of a sequential multi-step execution pipeline when users provide multi-action commands.

---

## 1. Problem Analysis & Root Causes

### 1.1 Session Cutoffs & Context Amnesia
- **Fixed Handover Timer (`scheduleNextWarmHandover`)**: In `resources/app/dist/server.cjs`, a hardcoded 6.5-minute timer connects a standby session and shuts down the retired session after 700ms, regardless of whether FRIDAY is outputting speech, the user is talking, or a tool is running.
- **System Instruction Only (Missing Active Turns)**: When a handover or auto-reconnect occurs, past context is injected solely as an appended string at the end of a ~50KB system instruction. The model receives no prior `turns` in its active context, causing it to trigger default greeting behaviors ("Hi Sam!").
- **Speech Barge-in Drop**: In `server.cjs` (line 10939), incoming microphone audio is dropped whenever `Date.now() - lastModelAudioTime < 350`. This prevents natural interruptions and causes FRIDAY to ignore the user while speaking.

### 1.2 Missing Sequential Task Execution
- Gemini Live executes single tool calls per conversational turn. When given compound commands (e.g. *"First open Spotify and play X, then open Notepad and write Y"*), it selects only one tool and marks `turnComplete`, dropping subsequent steps.

---

## 2. Architecture & Detailed Design

### 2.1 Smart Handover Deferral & Smooth Audio Migration
- **Quiet Period Gate**: In `scheduleNextWarmHandover`:
  - Check whether speech or tool actions are active:
    - Model speaking: `Date.now() - lastModelAudioTime < 4000`
    - User speaking: `Date.now() - lastClientAudioTime < 4000`
    - Pending tools: `pendingToolTimeouts.size > 0`
  - If any condition is true, defer handover by 5,000ms until a continuous silence window is reached.
- **Graceful Stream Transition**:
  - Increase retired session close delay to 3,000ms (or until the first audio packet from the new session arrives) so playback is never cut mid-word.
- **Barge-in Audio Delivery**:
  - Remove the artificial `< 350ms` client audio drop. Forward all client audio to the session.
  - Rely on Gemini Live's native server-side VAD and `interrupted` event to stop playback cleanly.

### 2.2 Deep Conversation Continuity
- Store the last 20 conversation turns (user, assistant, and tool executions) in a persistent ring buffer.
- When establishing a standby or reconnect session:
  - Format the recent turns into a structured resumption prompt:
    `[PRIOR ONGOING CONVERSATION - DO NOT RE-GREET, CONTINUE IMMEDIATELY FROM LAST CONTEXT]`
  - Prime the model with the active topic anchor.
  - If a handover occurs mid-turn, pass the unfinished turn transcript to the new session so it continues without repeating or resetting.

### 2.3 Sequential Task Execution Engine (`executeTaskSequence`)
- **New Tool Declaration**: `executeTaskSequence`
  - Parameters:
    - `tasks`: Array of step descriptions (strings or structured action objects), e.g. `["open Spotify and play Believer", "open Notepad", "type meeting notes"]`.
    - `continueOnError`: Boolean (default `true`).
- **Engine Implementation (`services/task_sequence_engine.cjs`)**:
  - Receives the list of tasks.
  - For each step:
    1. Emits progress event to client WebSocket (`{ type: "task_step_start", stepIndex, totalSteps, description }`).
    2. Resolves and executes the corresponding action/tool (app launch, media control, browser automation, GUI typing, etc.).
    3. Emits completion event (`{ type: "task_step_complete", stepIndex, success, output }`).
    4. Optionally delivers brief spoken voice feedback if configured.
  - Compiles a final execution report of all executed steps.

---

## 3. Files Touched

1. `resources/app/dist/server.cjs`:
   - Update `scheduleNextWarmHandover` with activity-checking quiet period gate.
   - Fix audio barge-in forwarding in `clientWs.on("message")`.
   - Update `buildContinuityInstruction` and session priming on reconnect.
   - Register `executeTaskSequence` in Gemini Live tool declarations and add its handler.
2. `resources/app/services/task_sequence_engine.cjs`:
   - Implement the sequential task queue engine that runs subtasks step-by-step.
3. `tests/task_sequence_engine.test.cjs`:
   - Unit and integration tests for step-by-step queue execution.

---

## 4. Verification & Testing

1. **Session Continuity Test**:
   - Simulate a handover while audio playback is active.
   - Verify handover is deferred until silence.
   - Verify context retention (no "Hi Sam" greeting post-migration).
2. **Task Sequence Test**:
   - Send multi-step command: Step 1 (open app), Step 2 (type text), Step 3 (verify).
   - Verify all 3 steps execute in order without dropping subsequent tasks.
3. **Barge-in Test**:
   - Send client audio while model is speaking.
   - Verify client audio is not dropped and model receives interruption.

