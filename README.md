# FRIDAY — Autonomous Multimodal Desktop Agentic Model

<p align="center">
  <img src="resources/app/assets/Appicon.png" width="140" height="140" alt="FRIDAY App Icon" style="border-radius: 28px;" />
  <br />
  <img src="resources/app/assets/Applogo.png" width="340" height="auto" alt="FRIDAY App Logo" style="border-radius: 12px; margin-top: 10px;" />
</p>

<p align="center">
  <strong>An autonomous, multimodal Windows desktop AI agent powered by Google Gemini Live, multi-agent DAG orchestration, visual/UIA grounding, persistent cognitive memory, and native C# automation.</strong>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-green.svg" alt="License" /></a>
  <img src="https://img.shields.io/badge/Platform-Windows%20x64-blue.svg?logo=windows" alt="Platform Windows" />
  <img src="https://img.shields.io/badge/Runtime-Electron%20%2B%20Node.js%20%2B%20C%23-informational.svg" alt="Runtime" />
  <a href="https://aistudio.google.com/"><img src="https://img.shields.io/badge/Powered%20By-Google%20Gemini%20Live-purple.svg" alt="Gemini" /></a>
  <a href="https://github.com/samprit874"><img src="https://img.shields.io/badge/Created%20By-Samprit%20Sarkar-orange.svg" alt="Creator" /></a>
</p>

---

## Overview

**FRIDAY** is a full-stack Windows desktop agentic system that combines real-time multimodal voice and chat interaction with deterministic OS automation, multi-agent orchestration, crash-safe task execution, and local cognitive memory.

---

## Core Architecture & Capabilities

### 1. Autonomous Multi-Agent Runtime (`resources/app/agent/`)
- **Orchestration & Execution (`orchestrator/`, `runtime/`)**: `ExecutiveOrchestrator`, `TaskGraph` DAG scheduler, `AstraAgentLoop`, `HybridModelRouter`, `GeminiKeyPool`, `AsyncToolRegistry`, `DynamicToolSearch`, `SchemaEnforcer`, `SteeringMailbox`, `ConcurrencyController`, `LiveReplyRouter`, and `McpHub` / `McpClient`.
- **Specialized Agents (`agents/`)**: `BrowserAgent`, `CodingAgent`, `DiscordAgent`, `MediaAgent`, `VisionAgent`, and `WindowsAgent` inheriting from `BaseSpecializedAgent`.
- **Worker Coordination (`workers/`)**: `WorkerPool`, `SubagentCoordinator`, `AgentOrchestrator`, `AgentBlackboard`, `AgentConsensusEngine`, `AgentHandoffProtocol`, and `WorkerThreadRunner`.
- **World Model & Grounding (`world/`)**: `DesktopElementMap`, `VisualGrounder`, `UiaProvider`, `OcrProvider`, `ClickEngine`, `TargetCache`, `InteractionMemory`, `TeachingController`, and `WorldModel`.
- **Verification & Self-Healing (`verification/`)**: `PostActionVerifier`, `CrossModalVerifier`, `VisualVerifier`, `CircuitBreaker`, `SelfHealingEngine`, `SpeculativeRolloutEngine`, `CheckpointBacktracker`, `MetacognitiveMonitor`, and `ErrorTaxonomyEngine`.
- **Write-Ahead Log & Policies (`wal/`, `policy/`)**: SQLite-backed `WALManager`, `crash_recovery`, `ResourceLeaseManager`, `RiskPolicy`, and `RetryPolicy`.
- **Cognitive Memory (`memory/`)**: `EpisodicMemory`, `ProceduralMemory`, `LongRunningMemoryStore`, `ContextCompactor`, `PersistentReasoningState`, `WorkContextJournal`, `MacroFastPath`, and `StatefulRecoveryManager`.

### 2. Native C# & Windows Automation (`resources/app/bin/`)
High-speed native utilities for low-latency desktop perception and control:
- **Input & UI**: `FastClick.exe`, `FastClickIPC.exe`, `FastKeys.exe`, `FastType.exe`, `FastScroll.exe`, `FastCursorPos.exe`, `FastMouseHook.exe`, `FastUIA.exe`, `FastWindow.exe`
- **Perception & Media**: `FastScreenCap.exe`, `FastOCR.exe`, `FastPixel.exe`, `FastAudio.exe`, `FastTTS.exe`, `FastHUD.exe`, `FastProcess.exe`
- **Runtime Engines**: `FridayNativeEngine.exe`, `FRIDAY-DesktopAgent.exe`, `FRIDAY-BackendServer.exe`, `FRIDAY-MemoryBackup.exe`, `friday-cli.cjs`, `friday-agent.cjs`

### 3. Desktop Services & Integrations (`resources/app/services/`)
- **Command & Task Execution**: `TaskSequenceEngine`, `LocalCommandEngine`, `ComputerUseSuite`, `GuiAutomationEngine`, `AppLauncher`, `NotepadService`, `CronScheduler`.
- **Coding, Research & Skills**: `CodeInterpreter`, `CodeExecutionEngine`, `HostedShell`, `ApplyPatch`, `FileIntelligence`, `WebResearcher`, `SkillsEngine`, `SkillSynthesizer`, `McpClient`.
- **Real-Time Intelligence & Assistance**: `StartupBriefingService`, `EmotionToneEngine`, `WorkPaceEngine`, `MemoryIndexer` (SQLite FTS), `NotificationMonitor`, `ScreenRadar`, `TuitionScheduler`, `HealthCheck`, `RecoveryManager`.
- **Chess Coach & Vision**: `ChessCoachService`, `ChessEngine` (Stockfish), `ChessGameTracker`, `chess_vision.py`.
- **Messaging & Cloud Bridges**: `WhatsAppService` (Baileys linked-device support), `InstagramDmService` (CDP), `DiscordBridge`, `MultiplatformGateway`, `TunnelManager`, `SignalingManager`, and Google Workspace integration (Gmail IMAP/SMTP, Google Calendar, Google Messages).

### 4. Local Codebase & Project Indexer (`resources/app/dist/project_index/`)
- SQLite-backed workspace scanner, fuzzy file search, symbol extractor (`extract_symbols.py`), and content search.

### 5. Desktop Shell & Background Sidecars
- **Electron + React 19 UI** (`resources/app/electron/`, `resources/app/dist/`): Streaming chat interface, live voice mode, Dynamic Island overlay, and system tray integration.
- **Python Agent Sidecar** (`resources/agent/`): Standalone Python automation executor.
- **Background Daemons** (`services/`, `data/memory_backup.cjs`): Versioned local memory backup daemon and desktop notification daemon.

---

## System Architecture

```
+-------------------------------------------------------------------+
|                      FRIDAY Desktop Client                        |
|          (Electron Shell + React 19 UI + Dynamic Island)          |
+---------------------------------+---------------------------------+
                                  |
                  HTTP / SSE / WebSocket (localhost:3000)
                                  |
+---------------------------------v---------------------------------+
|                   FRIDAY Node.js Server & Agent                   |
|   (server.cjs + Multi-Agent Core + WAL + Verification + Memory)   |
+----------------+--------------------------------+-----------------+
                 |                                |
       Tool Dispatch & OS Control         Multimodal AI Streams
                 |                                |
+----------------v----------------+  +------------v-----------------+
|  Native C# Binaries &           |  |  Google Gemini Live / GenAI  |
|  Python Sidecar (resources/)    |  |  + Optional Fallback LLMs    |
+---------------------------------+  +------------------------------+
```

---

## Repository Structure

```
FRIDAY/
├── FRIDAY.exe                      # Pre-built Windows Electron application (Git LFS)
├── Uninstall FRIDAY.exe            # Application uninstaller (Git LFS)
├── package.json                    # Root dependencies & metadata
├── assets/                         # Brand icons, logos, and client config template
├── data/                           # Memory backup daemon & documentation (no user data)
├── docs/                           # Architecture specs, implementation plans, and ideas
├── scripts/                        # Utility scripts
├── services/                       # Background daemon & startup registration scripts
├── tests/                          # Root integration & service test suites
└── resources/
    ├── agent/                      # Packaged Python sidecar agent
    └── app/
        ├── agent/                  # Multi-agent runtime, orchestrator, WAL, world, memory
        ├── assets/                 # App icons & notification sounds
        ├── bin/                    # Native C# automation binaries & CLI tools
        ├── data/                   # Clean default skill definitions & empty schedules
        ├── dist/                   # Bundled backend (server.cjs), UI, and project_index
        ├── electron/               # Electron main, preload, splash, and overlay scripts
        ├── services/               # Desktop, messaging, chess, briefing, & tool services
        ├── tests/                  # Agentic subsystem unit & contract tests
        ├── .env.example            # Environment variable template
        ├── secrets.json.example    # API keys & optional bridge config template
        └── settings.json           # Default sanitized application settings
```

---

## Quick Start & Installation

### Option 1: Pre-Built Windows Application
1. Clone the repository (with [Git LFS](https://git-lfs.com/) installed):
   ```bash
   git clone https://github.com/samprit874/FRIDAY.git
   ```
2. Launch **`FRIDAY.exe`** from the repository root.
3. Complete the first-run setup and add your **Google Gemini API Key** (available from [Google AI Studio](https://aistudio.google.com/app/apikey)).

### Option 2: Running & Developing from Source
1. Install **Node.js (v18+)** and **Python (3.10+)**.
2. Install dependencies:
   ```bash
   npm install
   cd resources/app
   npm install
   ```
3. Create your local config files (both are gitignored):
   ```bash
   cp resources/app/secrets.json.example resources/app/secrets.json
   cp resources/app/.env.example resources/app/.env
   ```
   Fill in `geminiApiKey` (and any optional provider or bridge keys) in `resources/app/secrets.json`.
4. Run unit tests:
   ```bash
   node --test tests/*.test.cjs
   node --test resources/app/tests/*.test.cjs
   ```

---

## Configuration

### Application Settings (`settings.json`)
Default settings live in `resources/app/settings.json` and user overrides are stored locally under `%APPDATA%\FRIDAY\settings.json`:

```json
{
  "autoStartMic": true,
  "autoStart": false,
  "wakeWordEnabled": true,
  "wakePhrase": "hey friday",
  "micDeviceId": "",
  "sensitivity": 60,
  "animations": true,
  "mediaControlEnabled": true,
  "mediaAutoDetect": true,
  "mediaPreferredApp": "Spotify",
  "voiceName": "Achernar",
  "chromeProfile": "Default",
  "chromeUserEmail": ""
}
```

### API Keys & Optional Integrations (`secrets.json`)
Use `resources/app/secrets.json.example` as a template:
- **Primary AI**: `geminiApiKey`, `geminiApiKey2`, `geminiApiKey3`, `geminiImageApiKey`, `geminiApiKeys`
- **Fallback LLM Providers**: `groqApiKey`, `xaiApiKey`, `deepseekApiKey`, `openrouterApiKey`, `nvidiaApiKey`, `mistralApiKey`
- **Optional Email & Cloud Bridges**: `emailUser`, `emailAppPassword`, `smtpHost`, `smtpPort`, `discordBotToken`, `discordBotUserId`, `discordOwnerId`, `discordOwnerUsername`, `discordRenderUrl`, `fridayCloudWorkerUrl`, `huggingFaceToken`

---

## Security & Privacy

- **Zero Personal Data in Repository**: `secrets.json`, `.env*`, `memories.json`, WhatsApp session auth/contacts/messages, Google contacts, SQLite runtime databases, logs, and temporary backups are excluded via `.gitignore`.
- **Local-First Persistence**: Memories, conversation histories, task WAL logs, and credentials stay locally on your machine.
- **No Hardcoded Identities**: All personal identifiers, phone numbers, email addresses, and deployment endpoints are externalized to local config or environment variables.

---

## Creator & License

- **Created by:** [Samprit Sarkar](https://github.com/samprit874)
- **Repository:** [https://github.com/samprit874/FRIDAY](https://github.com/samprit874/FRIDAY)
- **License:** [MIT License](LICENSE)
