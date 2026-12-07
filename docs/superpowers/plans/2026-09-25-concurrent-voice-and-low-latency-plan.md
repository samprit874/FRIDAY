# Implementation Plan: Ultra-Low Latency & Concurrent Voice Execution in FRIDAY

## Problem Statement
FRIDAY currently exhibits high latency (1.8s - 4.5s) when processing user commands (such as opening apps, controlling media, or performing web research) and enters complete dead silence while working.
Root causes:
1. **Gemini Live API Halt**: The Gemini Live duplex protocol pauses model turn generation while a tool call is awaiting `session.sendToolResponse`. As long as the backend waits for tool completion before responding, the user hears total silence.
2. **Cold PowerShell & Inline C# Compilation**: Application launching in `services/app_launcher.cjs` and `dist/server.cjs` executes heavy PowerShell scripts with `Add-Type` C# compilation and `Start-Sleep -Milliseconds 450` on every invocation, adding 1.5s to 3.5s of unnecessary lag.
3. **Absence of Immediate Verbal Acknowledgment**: When long-running tools (like web search or computer tasks) execute, Friday does not stream interim speech or acoustic cues to `clientWs`, making Friday appear frozen.

## Proposed Architecture & Solution

### 1. Dual-Track Concurrent Tool Execution
- **Track 1: Instant Action Tools (Optimistic Voice Dispatch)**
  - For tools where Gemini does not require a return payload to formulate an answer (`openApplication`, `closeApplication`, `openWebsite`, `mediaControl`, `browserMediaControl`, `volumeUp`, `volumeDown`, `setVolume`, `muteToggle`, `openFolder`, `closeWindow`, `minimizeWindow`, `maximizeWindow`):
  - Send `session.sendToolResponse` back to Gemini Live **immediately (< 2ms)** with an affirmative execution result (e.g. `Opened Chrome for you, Sam`).
  - Gemini Live receives the response in milliseconds and immediately speaks with its native Aoede voice ("Opening Chrome for you now, Sam!").
  - Concurrently launch the background process using high-speed native methods without blocking Gemini.
  - Result: Zero silence. Friday talks while doing the work at the same time.

- **Track 2: Information & Research Tools (Immediate Voice & Acoustic Cues)**
  - For tools that require output data before Gemini can speak the final answer (`getLatestInformation`, `searchWeb`, `executeComputerTask`, `teachSkill`):
  - Immediately send vocal acknowledgment and transcription (`Looking that up for you right now, Sam...`) to `clientWs` upon tool call detection.
  - Stream an instant synthesized PCM acknowledgment chunk or audio confirmation so the user hears Friday instantly without waiting.
  - When the web research / task completes, send `session.sendToolResponse` so Gemini speaks the complete answer.

### 2. High-Speed Native Launcher Optimization (< 25ms)
- In `services/app_launcher.cjs`:
  - Check if the application window is already running via `bin/FastWindow.exe focus <target>` (15ms).
  - Launch executable directly via `child_process.spawn('cmd.exe', ['/c', 'start', '', targetPath], { detached: true, stdio: 'ignore' }).unref()` or `FastProcess.exe launch`.
  - For UWP / Store apps: Launch directly via `explorer.exe shell:AppsFolder\<AppID>`.
  - Remove `powershell.exe -Command Add-Type ...` and `Start-Sleep -Milliseconds 450`.
  - Cache resolved application paths in memory so repeat lookups take < 1ms.
- In `dist/server.cjs`:
  - Update `openApplication` handlers (lines 8465-8896) to use fast native dispatch and optimistic `session.sendToolResponse`.

### 3. Fast TTS / Audio Cue Dispatcher for Background Work
- Deploy `bin/FastTTS.exe` (native C# compiled with `System.Speech`) and an in-memory PCM tone/acknowledgment engine to provide instant audio playback over `clientWs` whenever a long-running task begins.

## Verification Checklist
- [ ] Measure `app_launcher.cjs` launch time (< 50ms vs previous 1800ms).
- [ ] Verify `openApplication` returns `session.sendToolResponse` immediately to Gemini.
- [ ] Verify Gemini Live speaks concurrently while the app opens.
- [ ] Verify `getLatestInformation` emits immediate voice acknowledgment before web search starts.
- [ ] Run regression suite in `resources/app/tests`.
