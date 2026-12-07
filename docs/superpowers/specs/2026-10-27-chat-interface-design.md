# Design Specification: FRIDAY Desktop Chat Interface Subsystem

**Date:** 2026-10-27  
**Status:** Approved for Implementation  
**Target:** FRIDAY AI Desktop Application  

---

## 1. System Overview

This specification defines the native Chat Interface Subsystem for FRIDAY desktop, introducing a minimal, classic (ChatGPT-style), high-performance text conversation interface with smooth animations, custom sound effects, dual-sided reactions (user reactions + AI vibe reactions), theme customization, and total isolation from the Live Voice engine.

```mermaid
flowchart TD
    Header["App Header: Voice / Chat Mode Switcher"] -->|Switch to Chat| ChatMode["Chat Mode Activated"]
    ChatMode -->|1. Turn Off Voice| MicKill["Stop Mic & Live Voice WS (sleepFriday)"]
    ChatMode -->|2. Mount Interface| ChatUI["Render Chat Stream & PromptBar"]
    ChatUI --> PromptBarInput["PromptBar Component"]
    PromptBarInput -->|Submit Prompt| ServerChat["POST /api/chat (server.cjs)"]
    ServerChat -->|Vibe Analysis| AiReaction["AI Reacts to User Message (e.g. 💡, 🔥, 🎯)"]
    ServerChat -->|Thinking Steps| ThoughtLineComp["ThoughtLine Component (Animated Steps & Timer)"]
    ServerChat -->|Gemini API Streaming| StreamText["Token Stream Output"]
    ChatUI -->|User Reaction Click| UserReact["User Reacts to AI Message"]
    ChatUI -->|Audio Trigger| AudioSynth["Web Audio Sound Effects"]
    Header -->|Theme Select| ThemeEngine["7 Dark Theme Palettes"]
```

---

## 2. Core Functional Requirements

### 2.1 Mode Switching & Voice Isolation
- **Mode Toggle**: A prominent segmented switch in the header (`[ 🎙️ Live Voice | 💬 Chat ]`).
- **Complete Mic & Voice Shutdown**:
  - Activating Chat Mode invokes Friday's native `sleepFriday()` routine.
  - Mic media stream tracks are explicitly stopped and disconnected.
  - Live Voice WebSocket audio transmission is paused/severed, ensuring zero background microphone usage and zero GPU/CPU voice inference during chat.
- **Return to Voice**: Switching back to Live Voice triggers `activateFridayMic()` and wakes the core engine.

### 2.2 ChatGPT-Style Minimalist Chat Interface
- **Message Stream**:
  - Centered max-width container (`820px`), smooth scroll pinned to bottom during streaming.
  - User messages: Minimalist dark pill bubbles, right-aligned, with timestamp and AI vibe reaction badge.
  - AI responses: Left-aligned, ChatGPT-style typography with markdown formatting, syntax highlighted code blocks, copy button, and thought process indicator.
- **ThoughtLine Thinking Indicator**:
  - Integrated directly from the provided specification.
  - Features: Shimmering text animation, sparkle glyph, real-time timer (`0.0s`), collapsible trace list of reasoning steps (`Reading the question`, `Searching your notes`, `Drafting an answer`), settle duration blur transition.
- **PromptBar Input Component**:
  - Integrated directly from the provided specification.
  - Features: Auto-resizing textarea, morphing `SendGlyph` (up-arrow to square stop button), model selector dropdown, effort level slider (Low, Medium, High, Extra, Max), particle spark canvas for Max effort, file attachment chips, and source selector menu.

### 2.3 Dual Message Reaction System
- **User Reactions on AI Messages**:
  - Hover action bar on AI messages revealing reaction emojis (`👍`, `❤️`, `💡`, `🚀`, `😂`, `👏`).
  - Reaction badges pinned to the bottom of the message with bounce pop animation and count toggles.
- **AI Reactions on User Messages**:
  - Backend sentiment & intent analyzer evaluates user input vibe (e.g., curious `💡`, excited `🔥`, thoughtful `🤔`, analytical `🎯`, appreciative `❤️`).
  - Reaction badge automatically pops onto the user's message bubble with a smooth animation and sound effect.

### 2.4 Audio Design (Web Audio API Synthesizer)
- Self-contained, zero-asset Web Audio API sound generator:
  - **Send Message**: Gentle low-friction whoosh click (80ms).
  - **Receive Response**: Warm dual-frequency soft chime (120ms).
  - **Reaction Pop**: High-pitch bubble pop (40ms).
  - **Mode Switch**: Subtle futuristic swoosh (150ms).
  - Header mute toggle button to silence audio effects at any time.

### 2.5 Theme Engine & Customization
7 dark theme palettes stored in `localStorage` (`friday.chat.theme`):
1. **OLED Black (Default)**: Pure `#000000` background, zinc `#27272a` borders, crisp white `#f5f5f5` typography.
2. **Charcoal Slate**: Deep dark slate `#0f1117`, blue-gray `#1e222d` cards, icy `#e2e8f0` text.
3. **Deep Midnight**: Dark navy `#070b19`, `#121a36` containers, cyan `#7dd3fc` accents.
4. **Cyberpunk Neon**: Obsidian `#090714`, magenta `#ff2a85` and electric cyan `#00f3ff` glowing accents.
5. **Emerald Matrix**: Deep forest `#030d06`, vibrant emerald `#10b981` accents.
6. **Royal Purple**: Obsidian purple `#0d0718`, lavender `#c084fc` spark accents.
7. **Monolith (High Contrast)**: Ultra-deep black `#000000` with clean crisp `#ffffff` outlines and stark typography.

---

## 3. Backend Architecture (`resources/app/dist/server.cjs`)

### 3.1 Endpoint: `POST /api/chat`
- **Request Body**:
  ```json
  {
    "message": "User query text",
    "model": "nova-3",
    "effort": "Medium",
    "attachments": [],
    "history": []
  }
  ```
- **Response**: Server-Sent Events (SSE) or chunked stream:
  1. `data: {"type": "vibe", "reaction": "💡"}` (Instant AI reaction for user bubble)
  2. `data: {"type": "thought_step", "step": "Analyzing input..."}`
  3. `data: {"type": "token", "content": "Hello! ..."}`
  4. `data: {"type": "done", "duration": 1.4}`
- **Gemini Engine**: Uses existing keys in `secrets.json` (`geminiApiKey` and `geminiApiKeys` pool) for zero rate-limit fallback.

---

## 4. Testing & Verification Plan

1. **Voice Isolation Verification**:
   - Verify that clicking "Chat" calls `sleepFriday()` and confirms `navigator.mediaDevices` tracks and audio contexts are suspended.
   - Verify mic LED / Windows microphone indicator turns off.
2. **PromptBar & ThoughtLine Interaction**:
   - Verify prompt bar expands, morphs send button, switches models, adjusts effort slider, and emits spark canvas on Max.
   - Verify ThoughtLine displays shimmering animation, timer counts upwards, and settles cleanly when tokens stream.
3. **Reactions**:
   - Verify user can click and toggle reactions on AI messages.
   - Verify AI vibe reaction pops on user messages upon submission.
4. **Audio & Themes**:
   - Verify sound effects play cleanly via Web Audio API without console errors.
   - Verify switching between all 7 themes updates colors instantaneously and persists across refreshes.

