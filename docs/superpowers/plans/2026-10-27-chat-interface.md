# FRIDAY Desktop Chat Interface Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a minimalist, classic (ChatGPT-style), modern Chat Interface inside the FRIDAY desktop application with smooth motions, Web Audio sound effects, dual-sided reactions (user reactions + AI vibe reactions), 7 customizable dark themes, the custom `ThoughtLine` thinking indicator, the custom `PromptBar` component, and total isolation from the Live Voice engine (mic usage completely off in chat mode).

**Architecture:** 
1. `server.cjs` exposes a streaming `POST /api/chat` endpoint using Friday's Gemini API keys with sentiment analysis for AI vibe reactions.
2. Zero-dependency Web Audio API synthesizer (`friday_audio_effects.js`) provides sleek sound effects for sending, receiving, reacting, and mode switching.
3. Modular CSS variable theme engine (`friday_themes.css`) with 7 dark themes persisted in `localStorage`.
4. High-performance UI components (`friday_chat_components.js`) implementing `ThoughtLine` and `PromptBar` with motion dynamics and spark particle canvas.
5. In-app chat interface mounted inside `index.html` and `#friday-desktop`, strictly coordinating with `sleepFriday()` to turn off mic tracks and live voice WebSocket when in Chat mode.

**Tech Stack:** Node.js Express, Gemini API (`@google/genai`), Web Audio API, Vanilla JS / DOM with CSS keyframe transitions and canvas rendering, CSS Custom Properties.

**Spec:** [docs/superpowers/specs/2026-10-27-chat-interface-design.md](file:///d:/testing/FRIDAY/docs/superpowers/specs/2026-10-27-chat-interface-design.md)

## Global Constraints
- Default theme is OLED Pure Black (`#000000`).
- Switching to Chat mode MUST call `sleepFriday()` and guarantee mic media stream and voice WebSocket are suspended.
- Sound effects must be synthesized via Web Audio API with zero external audio file dependencies.
- Dual reactions: User can react to AI replies, and AI automatically attaches a vibe/emotion reaction to user messages.

---

### Task 1: Backend Chat & Emotion Reaction Streaming Endpoint

**Files:**
- Modify: `resources/app/dist/server.cjs`
- Test: `tests/chat_endpoint.test.cjs`

**Interfaces:**
- Produces: `POST /api/chat` accepting `{ message, model, effort, history }` and streaming newline-delimited JSON chunks:
  - `{"type": "vibe", "reaction": "💡"}`
  - `{"type": "thought_step", "step": "Reading the question"}`
  - `{"type": "token", "content": "..."}`
  - `{"type": "done", "duration": 1.2}`

- [ ] **Step 1: Write the failing test for `/api/chat`**

Create `tests/chat_endpoint.test.cjs`:
```javascript
const http = require('http');
const assert = require('assert');

async function testChatEndpoint() {
  const postData = JSON.stringify({
    message: "What is quantum computing?",
    model: "nova-3",
    effort: "Medium"
  });

  const req = http.request({
    hostname: 'localhost',
    port: 3000,
    path: '/api/chat',
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(postData)
    }
  }, (res) => {
    assert.strictEqual(res.statusCode, 200, `Expected status 200, got ${res.statusCode}`);
    let data = '';
    res.on('data', chunk => { data += chunk; });
    res.on('end', () => {
      assert.ok(data.includes('"type":"vibe"'), 'Should stream vibe reaction');
      console.log('✓ /api/chat streaming test passed');
      process.exit(0);
    });
  });

  req.on('error', (err) => {
    console.error('Test failed to connect:', err.message);
    process.exit(1);
  });

  req.write(postData);
  req.end();
}

testChatEndpoint();
```

- [ ] **Step 2: Run test to verify it fails before implementation**

Run: `node tests/chat_endpoint.test.cjs`  
Expected: Connection error or 404 Not Found.

- [ ] **Step 3: Implement `/api/chat` in `resources/app/dist/server.cjs`**

Add endpoint in `resources/app/dist/server.cjs`:
```javascript
app.post('/api/chat', async (req, res) => {
  const { message, model = 'nova-3', effort = 'Medium', history = [] } = req.body || {};
  if (!message || typeof message !== 'string') {
    return res.status(400).json({ error: 'Message is required' });
  }

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  // 1. Analyze vibe/emotion for instant user message reaction
  const vibes = [
    { pattern: /\b(how|why|what|when|where|explain|understand|curious)\b/i, emoji: '💡' },
    { pattern: /\b(awesome|great|cool|love|fire|amazing|fast|insane)\b/i, emoji: '🔥' },
    { pattern: /\b(error|bug|issue|broken|help|fix|crash)\b/i, emoji: '🎯' },
    { pattern: /\b(think|analyze|compare|strategy|plan|deep)\b/i, emoji: '🧠' },
    { pattern: /\b(thanks|thank you|appreciate|good job)\b/i, emoji: '❤️' }
  ];
  let matchedVibe = '✨';
  for (const v of vibes) {
    if (v.pattern.test(message)) {
      matchedVibe = v.emoji;
      break;
    }
  }

  res.write(`data: ${JSON.stringify({ type: 'vibe', reaction: matchedVibe })}\n\n`);

  // 2. Stream thinking steps based on effort
  const steps = effort === 'Max' || effort === 'Extra' 
    ? ['Reading the question', 'Searching your notes & memory', 'Synthesizing reasoning paths', 'Drafting an answer']
    : ['Reading the question', 'Synthesizing response', 'Drafting an answer'];

  for (const step of steps) {
    res.write(`data: ${JSON.stringify({ type: 'thought_step', step })}\n\n`);
    await new Promise(r => setTimeout(r, 120));
  }

  // 3. Generate response using Gemini
  const startTime = Date.now();
  try {
    const apiKey = getGeminiApiKey();
    if (!apiKey) {
      res.write(`data: ${JSON.stringify({ type: 'token', content: "FRIDAY AI is offline: Gemini API key is missing in secrets.json." })}\n\n`);
    } else {
      const ai = new import_genai.GoogleGenAI({ apiKey });
      const targetModel = 'gemini-2.5-flash';
      const prompt = `${message}`;
      const responseStream = await ai.models.generateContentStream({
        model: targetModel,
        contents: prompt
      });

      for await (const chunk of responseStream) {
        const text = chunk.text();
        if (text) {
          res.write(`data: ${JSON.stringify({ type: 'token', content: text })}\n\n`);
        }
      }
    }
  } catch (err) {
    res.write(`data: ${JSON.stringify({ type: 'token', content: `[Error: ${err.message}]` })}\n\n`);
  }

  const duration = ((Date.now() - startTime) / 1000).toFixed(1);
  res.write(`data: ${JSON.stringify({ type: 'done', duration })}\n\n`);
  res.end();
});
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node tests/chat_endpoint.test.cjs`  
Expected: `✓ /api/chat streaming test passed`

---

### Task 2: Audio Synthesizer Engine & Theme System

**Files:**
- Create: `resources/app/dist/assets/friday_audio_effects.js`
- Create: `resources/app/dist/assets/friday_themes.css`
- Test: `tests/audio_and_themes.test.cjs`

**Interfaces:**
- Produces: `window.FridayAudioEffects` providing `playSend()`, `playReceive()`, `playReaction()`, `playModeSwitch()`, `setMuted(bool)`.
- Produces: `friday_themes.css` with 7 themes (`theme-oled`, `theme-slate`, `theme-midnight`, `theme-neon`, `theme-emerald`, `theme-purple`, `theme-monolith`).

- [ ] **Step 1: Write test verifying audio synth & theme classes**

Create `tests/audio_and_themes.test.cjs`:
```javascript
const fs = require('fs');
const assert = require('assert');

const audioCode = fs.readFileSync('resources/app/dist/assets/friday_audio_effects.js', 'utf8');
const themeCss = fs.readFileSync('resources/app/dist/assets/friday_themes.css', 'utf8');

assert.ok(audioCode.includes('playSend'), 'Audio effects must include playSend');
assert.ok(audioCode.includes('playReceive'), 'Audio effects must include playReceive');
assert.ok(audioCode.includes('playReaction'), 'Audio effects must include playReaction');
assert.ok(themeCss.includes('.theme-oled'), 'Themes must include .theme-oled');
assert.ok(themeCss.includes('.theme-neon'), 'Themes must include .theme-neon');

console.log('✓ Audio and theme asset verification passed');
```

- [ ] **Step 2: Run test to verify failure**

Run: `node tests/audio_and_themes.test.cjs`  
Expected: File not found error.

- [ ] **Step 3: Implement `resources/app/dist/assets/friday_audio_effects.js` and `friday_themes.css`**

Create `resources/app/dist/assets/friday_audio_effects.js`:
Synthesize crisp Web Audio API oscillators for send, receive, pop, and swoosh.
Create `resources/app/dist/assets/friday_themes.css`:
Define CSS custom properties (`--chat-bg`, `--chat-surface`, `--chat-border`, `--chat-text`, `--chat-accent`, `--pb-bg`, `--pb-ink`, `--pb-menu`, `--pb-spark`) across all 7 themes.

- [ ] **Step 4: Run test to verify it passes**

Run: `node tests/audio_and_themes.test.cjs`  
Expected: `✓ Audio and theme asset verification passed`

---

### Task 3: ThoughtLine & PromptBar Components Implementation

**Files:**
- Create: `resources/app/dist/assets/friday_chat_components.js`
- Test: `tests/chat_components.test.cjs`

**Interfaces:**
- Produces: `window.createThoughtLineElement({ steps, label, doneLabel, onSettle })`
- Produces: `window.createPromptBarElement({ placeholder, models, efforts, onSend, onStop, onAttach, onDictate })`

- [ ] **Step 1: Write component validation test**

Create `tests/chat_components.test.cjs`:
```javascript
const fs = require('fs');
const assert = require('assert');

const compCode = fs.readFileSync('resources/app/dist/assets/friday_chat_components.js', 'utf8');
assert.ok(compCode.includes('createThoughtLineElement'), 'Must export createThoughtLineElement');
assert.ok(compCode.includes('createPromptBarElement'), 'Must export createPromptBarElement');
assert.ok(compCode.includes('sparkRef') || compCode.includes('spawn'), 'Must include spark canvas logic for Max effort');
console.log('✓ Chat components verification passed');
```

- [ ] **Step 2: Run test to verify failure**

Run: `node tests/chat_components.test.cjs`  
Expected: File not found error.

- [ ] **Step 3: Implement `friday_chat_components.js`**

Implement `createThoughtLineElement` and `createPromptBarElement` using clean, performant DOM and Motion APIs matching the exact user specifications (sparkle glyph, breath pulse, shimmer text, timer, collapsible step trace, morphing SVG Send button, effort slider, and particle spark canvas).

- [ ] **Step 4: Run test to verify it passes**

Run: `node tests/chat_components.test.cjs`  
Expected: `✓ Chat components verification passed`

---

### Task 4: In-App Chat Interface, Reactions & Mode Switching Integration

**Files:**
- Modify: `resources/app/dist/index.html`
- Modify: `resources/app/dist/assets/friday-minimal.css`
- Test: `tests/chat_integration.test.cjs`

**Interfaces:**
- Mounts `#friday-header-mode-toggle` in header (`🎙️ Live Voice | 💬 Chat`).
- Mounts `#friday-chat-subsystem` inside `#friday-desktop`.
- Integrates voice isolation:
  - Entering chat calls `window.friday?.goOffline?.()` / `sleepFriday()` and freezes live voice.
  - Exiting chat re-activates live voice.
- Integrates dual reactions:
  - User can hover and click reaction badges on AI replies.
  - AI instantly attaches vibe reaction emoji on user messages.
- Integrates theme selector in chat header.

- [ ] **Step 1: Write integration test**

Create `tests/chat_integration.test.cjs`:
```javascript
const fs = require('fs');
const assert = require('assert');

const html = fs.readFileSync('resources/app/dist/index.html', 'utf8');
assert.ok(html.includes('friday_chat_components.js'), 'index.html must load chat components');
assert.ok(html.includes('friday_audio_effects.js'), 'index.html must load audio effects');
assert.ok(html.includes('friday_themes.css'), 'index.html must load themes css');
assert.ok(html.includes('friday-chat-subsystem'), 'index.html must contain chat subsystem');
console.log('✓ Chat integration verification passed');
```

- [ ] **Step 2: Run test to verify failure**

Run: `node tests/chat_integration.test.cjs`  
Expected: Assertion failed.

- [ ] **Step 3: Update `index.html` and `friday-minimal.css`**

Link the new assets, mount the header mode switcher, implement the chat stream, reaction actions, thought line rendering, and prompt bar wiring.

- [ ] **Step 4: Run test to verify it passes**

Run: `node tests/chat_integration.test.cjs`  
Expected: `✓ Chat integration verification passed`

---

### Task 5: End-to-End Verification

**Files:**
- Test: `tests/chat_e2e.test.cjs`

- [ ] **Step 1: Write and run end-to-end verification script testing:**
  1. Voice mode sleep triggered upon switching to chat.
  2. Chat message submission & streaming SSE response.
  3. AI vibe reaction attachment to user bubble.
  4. User reaction click handler.
  5. Audio effects trigger without errors.
  6. Theme switching persistence in `localStorage`.
- [ ] **Step 2: Run verification script**
- [ ] **Step 3: Commit all changes**

